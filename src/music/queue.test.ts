import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CONSECUTIVE_FAILURES,
  MusicQueue,
  RESTART_THRESHOLD_SEC,
  shuffleInPlace,
  type AdvanceReason,
  type LoopMode,
  type Track,
} from './queue.js';

function track(id: string, status: Track['status'] = 'ready'): Track {
  return { id, status, query: id, videoId: id.padEnd(11, 'x'), title: id, duration: 100, requestedBy: 'u1' };
}

function tracks(...ids: string[]): Track[] {
  return ids.map((id) => track(id));
}

function createQueue(ids: string[], options: { max?: number; history?: number; random?: () => number } = {}) {
  const queue = new MusicQueue({
    maxTracks: options.max ?? 200,
    historyLimit: options.history,
    random: options.random,
  });
  queue.insert(tracks(...ids), 'end');
  return queue;
}

const ids = (queue: MusicQueue) => queue.tracks.map((t) => t.id);

describe('shuffleInPlace', () => {
  it('start より前は変えず、要素は保存される', () => {
    const items = [1, 2, 3, 4, 5, 6];
    shuffleInPlace(items, 2, () => 0.3);
    assert.deepEqual(items.slice(0, 2), [1, 2]);
    assert.deepEqual([...items].sort(), [1, 2, 3, 4, 5, 6]);
  });

  it('乱数を固定すると結果が決まる', () => {
    const items = ['a', 'b', 'c', 'd'];
    shuffleInPlace(items, 0, () => 0);
    // 乱数が常に0なら、末尾から順に先頭と入れ替わる: abcd → dbca → cbda → bcda
    assert.deepEqual(items, ['b', 'c', 'd', 'a']);
  });

  it('start がキューの長さ以上なら何もしない', () => {
    const items = [1, 2, 3];
    shuffleInPlace(items, 3, () => 0);
    assert.deepEqual(items, [1, 2, 3]);
  });
});

describe('MusicQueue 追加', () => {
  it('末尾に追加し、未再生のカーソルは -1', () => {
    const queue = createQueue(['a', 'b']);
    assert.deepEqual(ids(queue), ['a', 'b']);
    assert.equal(queue.cursor, -1);
    assert.equal(queue.current, undefined);
  });

  it('next は再生中の曲の次へ挿入し、順序を保つ', () => {
    const queue = createQueue(['a', 'b', 'c']);
    queue.beginAt(0);
    const result = queue.insert(tracks('x', 'y'), 'next');
    assert.deepEqual(ids(queue), ['a', 'x', 'y', 'b', 'c']);
    assert.equal(result.index, 1);
    assert.equal(result.inserted, 2);
  });

  it('未再生なら next は先頭へ入る', () => {
    const queue = createQueue(['a']);
    queue.insert(tracks('x'), 'next');
    assert.deepEqual(ids(queue), ['x', 'a']);
  });

  it('終了状態で next は末尾（＝カーソルの位置）へ入る', () => {
    const queue = createQueue(['a']);
    queue.beginAt(0);
    queue.advance('finished');
    assert.equal(queue.cursor, 1);
    const result = queue.insert(tracks('x'), 'next');
    assert.equal(result.index, 1);
    assert.equal(queue.tracks[queue.cursor].id, 'x');
  });

  it('最大長を超える分は追加しない', () => {
    const queue = createQueue(['a', 'b'], { max: 3 });
    const result = queue.insert(tracks('c', 'd', 'e'), 'end');
    assert.equal(result.inserted, 1);
    assert.deepEqual(ids(queue), ['a', 'b', 'c']);
  });
});

describe('MusicQueue.advance（理由 × ループ）', () => {
  const cases: Array<{ reason: AdvanceReason; loop: LoopMode; from: number; expect: number | 'end' }> = [
    // finished
    { reason: 'finished', loop: 'off', from: 0, expect: 1 },
    { reason: 'finished', loop: 'off', from: 2, expect: 'end' },
    { reason: 'finished', loop: 'queue', from: 2, expect: 0 },
    { reason: 'finished', loop: 'track', from: 1, expect: 1 },
    // skipped は 1曲ループでも進む
    { reason: 'skipped', loop: 'off', from: 0, expect: 1 },
    { reason: 'skipped', loop: 'off', from: 2, expect: 'end' },
    { reason: 'skipped', loop: 'queue', from: 2, expect: 0 },
    { reason: 'skipped', loop: 'track', from: 1, expect: 2 },
    // failed も 1曲ループで同じ曲を繰り返さない
    { reason: 'failed', loop: 'off', from: 0, expect: 1 },
    { reason: 'failed', loop: 'queue', from: 2, expect: 0 },
    { reason: 'failed', loop: 'track', from: 0, expect: 1 },
    // jumped / removed は「次へ」（位置合わせは jump / remove 側で済んでいる）
    { reason: 'jumped', loop: 'track', from: 0, expect: 1 },
    { reason: 'removed', loop: 'track', from: 0, expect: 1 },
    { reason: 'removed', loop: 'off', from: 2, expect: 'end' },
    { reason: 'removed', loop: 'queue', from: 2, expect: 0 },
  ];

  for (const { reason, loop, from, expect } of cases) {
    it(`${reason} / loop=${loop} / 位置${from} → ${expect}`, () => {
      const queue = createQueue(['a', 'b', 'c']);
      queue.setLoop(loop);
      queue.beginAt(from);
      const result = queue.advance(reason);
      if (expect === 'end') {
        assert.equal(result.ended, true);
        assert.equal(queue.cursor, 3);
        assert.equal(result.track, undefined);
      } else {
        assert.equal(result.ended, false);
        assert.equal(queue.cursor, expect);
        assert.equal(result.track?.id, ids(queue)[expect]);
      }
    });
  }

  it('stopped はキューを全消去する', () => {
    const queue = createQueue(['a', 'b']);
    queue.beginAt(0);
    const result = queue.advance('stopped');
    assert.equal(result.ended, true);
    assert.equal(queue.size, 0);
    assert.equal(queue.cursor, -1);
  });
});

describe('MusicQueue 連続失敗', () => {
  it('上限に達すると halted になり、終了状態へ移る', () => {
    const queue = createQueue(['a', 'b', 'c', 'd', 'e']);
    queue.beginAt(0);
    assert.equal(queue.advance('failed').halted, false);
    assert.equal(queue.advance('failed').halted, false);
    const third = queue.advance('failed');
    assert.equal(third.halted, true);
    assert.equal(third.ended, true);
    assert.equal(queue.cursor, queue.size);
    assert.equal(MAX_CONSECUTIVE_FAILURES, 3);
  });

  it('markStarted で回数が戻る', () => {
    const queue = createQueue(['a', 'b', 'c', 'd', 'e']);
    queue.beginAt(0);
    queue.advance('failed');
    queue.advance('failed');
    queue.markStarted();
    assert.equal(queue.advance('failed').halted, false);
  });

  it('loop=queue で全曲が失敗し続けてもキューの曲数で止まる', () => {
    const queue = createQueue(['a', 'b']);
    queue.setLoop('queue');
    queue.beginAt(0);
    assert.equal(queue.advance('failed').halted, false);
    assert.equal(queue.advance('failed').halted, true);
  });

  it('1曲だけのキューは1回の失敗で止まる', () => {
    const queue = createQueue(['a']);
    queue.setLoop('track');
    queue.beginAt(0);
    assert.equal(queue.advance('failed').halted, true);
  });
});

describe('MusicQueue.remove / jump / clear', () => {
  it('再生中より前の曲を消すとカーソルが1つ減る', () => {
    const queue = createQueue(['a', 'b', 'c']);
    queue.beginAt(2);
    const removed = queue.remove(1);
    assert.equal(removed?.wasCurrent, false);
    assert.equal(queue.cursor, 1);
    assert.equal(queue.current?.id, 'c');
  });

  it('再生中より後ろの曲を消してもカーソルは変わらない', () => {
    const queue = createQueue(['a', 'b', 'c']);
    queue.beginAt(0);
    queue.remove(3);
    assert.equal(queue.cursor, 0);
    assert.deepEqual(ids(queue), ['a', 'b']);
  });

  it('再生中の曲を消すと、次の曲が同じ位置に来る', () => {
    const queue = createQueue(['a', 'b', 'c']);
    queue.beginAt(1);
    const removed = queue.remove(2);
    assert.equal(removed?.wasCurrent, true);
    const result = queue.advance('removed');
    assert.equal(result.track?.id, 'c');
    assert.equal(queue.cursor, 1);
  });

  it('先頭の再生中の曲を消しても次へ進める', () => {
    const queue = createQueue(['a', 'b']);
    queue.beginAt(0);
    queue.remove(1);
    assert.equal(queue.cursor, -1);
    assert.equal(queue.advance('removed').track?.id, 'b');
  });

  it('範囲外の番号は null', () => {
    const queue = createQueue(['a']);
    assert.equal(queue.remove(0), null);
    assert.equal(queue.remove(2), null);
    assert.equal(queue.jump(5), null);
  });

  it('jump は指定位置の曲へ進む（1曲ループでも）', () => {
    const queue = createQueue(['a', 'b', 'c']);
    queue.setLoop('track');
    queue.beginAt(0);
    const target = queue.jump(3);
    assert.equal(target?.id, 'c');
    assert.equal(queue.advance('jumped').track?.id, 'c');
  });

  it('jump(1) で先頭へ戻れる', () => {
    const queue = createQueue(['a', 'b', 'c']);
    queue.beginAt(2);
    queue.jump(1);
    assert.equal(queue.advance('jumped').track?.id, 'a');
  });

  it('clear は再生中の曲だけを残す', () => {
    const queue = createQueue(['a', 'b', 'c']);
    queue.beginAt(1);
    queue.clear();
    assert.deepEqual(ids(queue), ['b']);
    assert.equal(queue.cursor, 0);
  });

  it('終了状態で clear すると空になる', () => {
    const queue = createQueue(['a']);
    queue.beginAt(0);
    queue.advance('finished');
    queue.clear();
    assert.equal(queue.size, 0);
    assert.equal(queue.cursor, -1);
  });
});

describe('MusicQueue.shuffle', () => {
  it('loop=off: 再生中より前と再生中の曲は変わらない', () => {
    const queue = createQueue(['a', 'b', 'c', 'd', 'e'], { random: () => 0 });
    queue.beginAt(1);
    queue.shuffle();
    assert.deepEqual(ids(queue).slice(0, 2), ['a', 'b']);
    assert.deepEqual([...ids(queue)].sort(), ['a', 'b', 'c', 'd', 'e']);
    assert.equal(queue.cursor, 1);
    assert.equal(queue.current?.id, 'b');
  });

  it('loop=queue: 再生中の曲が先頭になり、残り全体が並べ替わる', () => {
    const queue = createQueue(['a', 'b', 'c', 'd'], { random: () => 0 });
    queue.setLoop('queue');
    queue.beginAt(2);
    queue.shuffle();
    assert.equal(queue.tracks[0].id, 'c');
    assert.equal(queue.cursor, 0);
    assert.deepEqual([...ids(queue)].sort(), ['a', 'b', 'c', 'd']);
  });

  it('未再生なら全体を並べ替える', () => {
    const queue = createQueue(['a', 'b', 'c'], { random: () => 0 });
    queue.shuffle();
    assert.deepEqual([...ids(queue)].sort(), ['a', 'b', 'c']);
    assert.notDeepEqual(ids(queue), ['a', 'b', 'c']);
  });
});

describe('MusicQueue 再生済みの切り捨て', () => {
  it('loop=off: 上限を超えた分だけ古いものを捨て、カーソルを補正する', () => {
    const queue = createQueue(['a', 'b', 'c', 'd', 'e', 'f'], { history: 2 });
    queue.beginAt(0);
    for (let i = 0; i < 4; i++) queue.advance('finished');
    assert.equal(queue.current?.id, 'e');
    assert.equal(queue.cursor, 2);
    assert.deepEqual(ids(queue), ['c', 'd', 'e', 'f']);
  });

  it('loop=queue: 切り捨てない', () => {
    const queue = createQueue(['a', 'b', 'c', 'd'], { history: 1 });
    queue.setLoop('queue');
    queue.beginAt(0);
    for (let i = 0; i < 3; i++) queue.advance('finished');
    assert.equal(queue.size, 4);
  });
});

describe('MusicQueue.replace（予約枠の確定）', () => {
  it('枠を複数のトラックに置き換える', () => {
    const queue = new MusicQueue({ maxTracks: 10 });
    queue.insert([track('p', 'resolving')], 'end');
    const result = queue.replace('p', tracks('x', 'y', 'z'));
    assert.deepEqual(ids(queue), ['x', 'y', 'z']);
    assert.equal(result?.inserted, 3);
    assert.equal(result?.index, 0);
  });

  it('0件なら枠を外す', () => {
    const queue = createQueue(['a']);
    queue.insert([track('p', 'resolving')], 'end');
    queue.replace('p', []);
    assert.deepEqual(ids(queue), ['a']);
  });

  it('再生中より前の枠なら、カーソルを補正する', () => {
    const queue = new MusicQueue({ maxTracks: 10 });
    queue.insert([track('p', 'resolving'), track('b')], 'end');
    queue.beginAt(1);
    queue.replace('p', tracks('x', 'y'));
    assert.equal(queue.current?.id, 'b');
    queue.replace('x', []);
    assert.equal(queue.current?.id, 'b');
  });

  it('存在しない枠は null', () => {
    const queue = createQueue(['a']);
    assert.equal(queue.replace('none', []), null);
  });

  it('現在位置の枠かどうかを返す', () => {
    const queue = new MusicQueue({ maxTracks: 10 });
    queue.insert([track('p', 'resolving')], 'end');
    queue.beginAt(0);
    assert.equal(queue.replace('p', tracks('x'))?.wasCurrent, true);
  });
});

describe('MusicQueue.peekNext', () => {
  it('次の曲を返す', () => {
    const queue = createQueue(['a', 'b']);
    queue.beginAt(0);
    assert.equal(queue.peekNext()?.id, 'b');
  });

  it('最後の曲は loop=queue のとき先頭を返す', () => {
    const queue = createQueue(['a', 'b']);
    queue.beginAt(1);
    assert.equal(queue.peekNext(), undefined);
    queue.setLoop('queue');
    assert.equal(queue.peekNext()?.id, 'a');
  });
});

describe('MusicQueue.previousIndex（⏮ 前へ。D-08）', () => {
  it('再生位置が5秒以上なら今の曲を最初から', () => {
    const queue = createQueue(['a', 'b', 'c']);
    queue.cursor = 1;
    assert.equal(queue.previousIndex(RESTART_THRESHOLD_SEC), 1);
    assert.equal(queue.previousIndex(120), 1);
  });

  it('5秒未満なら前の曲', () => {
    const queue = createQueue(['a', 'b', 'c']);
    queue.cursor = 2;
    assert.equal(queue.previousIndex(RESTART_THRESHOLD_SEC - 1), 1);
  });

  it('先頭の曲では、loop=queue なら末尾の曲、それ以外は最初から', () => {
    const queue = createQueue(['a', 'b', 'c']);
    queue.cursor = 0;
    assert.equal(queue.previousIndex(0), 0);
    queue.setLoop('queue');
    assert.equal(queue.previousIndex(0), 2);
  });

  it('最後まで再生して終了した後は最後の曲、未再生なら先頭', () => {
    const queue = createQueue(['a', 'b']);
    queue.cursor = 2;
    assert.equal(queue.previousIndex(0), 1);
    queue.cursor = -1;
    assert.equal(queue.previousIndex(0), 0);
  });

  it('キューが空なら null', () => {
    assert.equal(createQueue([]).previousIndex(0), null);
  });
});
