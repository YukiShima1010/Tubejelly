import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'stream';
import { PlaybackEngine, type EngineHooks } from './engine.js';
import { MusicQueue, type Track } from './queue.js';
import type { ActiveSource } from './source.js';

function track(id: string, status: Track['status'] = 'ready'): Track {
  return { id, status, query: id, videoId: id.padEnd(11, 'x'), title: id, duration: 100, requestedBy: 'u1' };
}

interface FakeSource extends ActiveSource {
  disposed: boolean;
  error: Error | null;
  isRewound: boolean;
}

function fakeSource(): FakeSource {
  const source: FakeSource = {
    stream: new PassThrough(),
    fromCache: true,
    startSec: 0,
    completion: Promise.resolve(),
    disposed: false,
    error: null,
    isRewound: false,
    failure: () => source.error,
    rewound: () => source.isRewound,
    dispose: () => {
      source.disposed = true;
    },
  };
  return source;
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

interface Harness {
  engine: PlaybackEngine;
  queue: MusicQueue;
  opened: Array<{ id: string; forceWait: boolean }>;
  played: string[];
  /** openSource に渡した開始位置 */
  starts: number[];
  /** 曲の開始として知らせた曲 */
  announced: string[];
  skipped: Array<{ id: string; reason: string }>;
  ended: Array<{ halted: boolean; stopped: boolean }>;
  sources: Map<string, FakeSource[]>;
  /** 曲の自然終了を再現する */
  finishTrack(): Promise<void>;
  isPlaying(): boolean;
  failOpen: Set<string>;
  /** 指定したトラックの読み込みを、解除するまで保留する */
  holdOpen: Map<string, () => void>;
  hold(id: string): void;
  queueChanges: number;
}

function createHarness(ids: string[] = [], options: { loop?: 'off' | 'queue' | 'track' } = {}): Harness {
  const queue = new MusicQueue({ maxTracks: 100 });
  if (options.loop) queue.setLoop(options.loop);
  const h = {} as Harness;
  h.opened = [];
  h.played = [];
  h.starts = [];
  h.announced = [];
  h.skipped = [];
  h.ended = [];
  h.sources = new Map();
  h.failOpen = new Set();
  h.holdOpen = new Map();
  h.queueChanges = 0;
  let playing = false;

  const hooks: EngineHooks = {
    async openSource(t, opts) {
      h.opened.push({ id: t.id, forceWait: opts.forceWait });
      h.starts.push(opts.startSec);
      const gate = pending.get(t.id);
      if (gate) await gate;
      if (h.failOpen.has(t.id)) throw new Error(`${t.id}を開けません`);
      const source = fakeSource();
      h.sources.set(t.id, [...(h.sources.get(t.id) ?? []), source]);
      return source;
    },
    startPlayback(_source, t) {
      assert.equal(playing, false, '再生中にさらに再生を始めた');
      playing = true;
      h.played.push(t.id);
    },
    stopPlayback() {
      if (!playing) return false;
      playing = false;
      void h.engine.handleIdle();
      return true;
    },
    isPlayerIdle: () => !playing,
    onTrackStarted(t) {
      h.announced.push(t.id);
    },
    onSkipped(t, reason) {
      h.skipped.push({ id: t.id, reason });
    },
    onEnded(info) {
      h.ended.push(info);
    },
    onQueueChanged() {
      h.queueChanges++;
    },
  };

  const pending = new Map<string, Promise<void>>();
  h.hold = (id) => {
    pending.set(
      id,
      new Promise<void>((resolve) => {
        h.holdOpen.set(id, () => {
          pending.delete(id);
          resolve();
        });
      })
    );
  };

  h.engine = new PlaybackEngine(queue, hooks);
  h.queue = queue;
  h.finishTrack = async () => {
    playing = false;
    void h.engine.handleIdle();
    await tick();
    await tick();
  };
  h.isPlaying = () => playing;

  if (ids.length > 0) queue.insert(ids.map((id) => track(id)), 'end');
  return h;
}

/** キューにあるトラックを実体として確定させて再生を始める */
async function startFresh(h: Harness, ids: string[]): Promise<void> {
  for (const id of ids) {
    const placeholder = track(`p-${id}`, 'resolving');
    await h.engine.reserve(placeholder, 'end');
    await h.engine.resolveTrack(placeholder.id, [track(id)]);
  }
  await tick();
  await tick();
}

describe('PlaybackEngine 基本の進行', () => {
  it('追加すると先頭から再生し、曲が終わるたびに次へ進み、最後に終了する', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'b', 'c']);
    assert.deepEqual(h.played, ['a']);

    await h.finishTrack();
    assert.deepEqual(h.played, ['a', 'b']);
    await h.finishTrack();
    assert.deepEqual(h.played, ['a', 'b', 'c']);
    await h.finishTrack();
    assert.deepEqual(h.ended, [{ halted: false, stopped: false }]);
    assert.equal(h.engine.isActive, false);
  });

  it('終了後にもう一度追加すると、また再生が始まる', async () => {
    const h = createHarness();
    await startFresh(h, ['a']);
    await h.finishTrack();
    assert.equal(h.engine.isActive, false);

    await startFresh(h, ['b']);
    assert.deepEqual(h.played, ['a', 'b']);
  });

  it('loop=track は自然終了で同じ曲を繰り返す', async () => {
    const h = createHarness([], { loop: 'track' });
    await startFresh(h, ['a', 'b']);
    await h.finishTrack();
    await h.finishTrack();
    assert.deepEqual(h.played, ['a', 'a', 'a']);
  });

  it('loop=queue は最後の曲の後で先頭に戻る', async () => {
    const h = createHarness([], { loop: 'queue' });
    await startFresh(h, ['a', 'b']);
    await h.finishTrack();
    await h.finishTrack();
    assert.deepEqual(h.played, ['a', 'b', 'a']);
  });
});

describe('PlaybackEngine 手動操作（2曲飛ばない）', () => {
  it('skip で次の1曲だけ進む（Idleで二重に進まない）', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'b', 'c']);
    await h.engine.skip();
    await tick();
    await tick();
    assert.deepEqual(h.played, ['a', 'b']);
    assert.deepEqual(
      h.opened.map((o) => o.id),
      ['a', 'b']
    );
    assert.equal(h.sources.get('a')?.[0].disposed, true);
  });

  it('skipを続けて2回呼ぶと、ちょうど2曲進む', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'b', 'c', 'd']);
    await Promise.all([h.engine.skip(), h.engine.skip()]);
    await tick();
    await tick();
    assert.equal(h.queue.current?.id, 'c');
    assert.equal(h.played.at(-1), 'c');
  });

  it('loop=track でも skip は次の曲へ進む', async () => {
    const h = createHarness([], { loop: 'track' });
    await startFresh(h, ['a', 'b']);
    await h.engine.skip();
    await tick();
    await tick();
    assert.deepEqual(h.played, ['a', 'b']);
  });

  it('jump で指定した曲だけを再生する', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'b', 'c', 'd']);
    const target = await h.engine.jump(3);
    await tick();
    await tick();
    assert.equal(target?.id, 'c');
    assert.deepEqual(h.played, ['a', 'c']);
    assert.equal(h.opened.some((o) => o.id === 'b'), false);
  });

  it('previous は5秒未満なら前の曲を、5秒以上なら今の曲を最初から1回だけ再生する', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'b', 'c']);
    await h.engine.skip();
    await tick();
    await tick();
    assert.deepEqual(h.played, ['a', 'b']);

    const back = await h.engine.previous(1);
    await tick();
    await tick();
    assert.equal(back?.id, 'a');
    assert.deepEqual(h.played, ['a', 'b', 'a']);

    const restart = await h.engine.previous(30);
    await tick();
    await tick();
    assert.equal(restart?.id, 'a');
    assert.deepEqual(h.played, ['a', 'b', 'a', 'a']);
    assert.equal(h.queue.current?.id, 'a');
  });

  it('previous はキューの終了後なら最後の曲を再生し直す', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'b']);
    await h.finishTrack();
    await h.finishTrack();
    assert.equal(h.engine.isActive, false);

    const target = await h.engine.previous(0);
    await tick();
    await tick();
    assert.equal(target?.id, 'b');
    assert.equal(h.engine.isActive, true);
    assert.deepEqual(h.played, ['a', 'b', 'b']);
  });

  it('previous はキューが空なら何もしない', async () => {
    const h = createHarness();
    assert.equal(await h.engine.previous(0), null);
    assert.deepEqual(h.played, []);
  });

  it('jump の範囲外は何もしない', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'b']);
    assert.equal(await h.engine.jump(9), null);
    assert.deepEqual(h.played, ['a']);
  });

  it('再生中の曲を remove すると次の曲へ進み、前の曲の remove は再生に影響しない', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'b', 'c', 'd']);
    await h.engine.skip();
    await tick();
    await tick();
    assert.equal(h.queue.current?.id, 'b');

    await h.engine.remove(1); // 再生済み（a）
    assert.equal(h.queue.current?.id, 'b');
    assert.equal(h.played.length, 2);

    await h.engine.remove(1); // 再生中（b）
    await tick();
    await tick();
    assert.deepEqual(h.played, ['a', 'b', 'c']);
  });

  it('stop でキューが空になり、終了が通知され、その後のIdleで進まない', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'b']);
    await h.engine.stop();
    await tick();
    await tick();
    assert.equal(h.queue.size, 0);
    assert.deepEqual(h.ended, [{ halted: false, stopped: true }]);
    assert.deepEqual(h.played, ['a']);
    assert.equal(h.engine.isActive, false);
  });

  it('何も再生していないときの stop は終了を通知しない', async () => {
    const h = createHarness();
    await h.engine.stop();
    assert.deepEqual(h.ended, []);
  });
});

describe('PlaybackEngine 読み込み中の取り消し', () => {
  it('読み込み中に skip すると、遅れて届いたソースは破棄され再生されない', async () => {
    const h = createHarness();
    h.hold('b');
    await startFresh(h, ['a', 'b', 'c']);
    await h.finishTrack(); // b の読み込みが始まる（保留）
    assert.deepEqual(
      h.opened.map((o) => o.id),
      ['a', 'b']
    );

    await h.engine.skip(); // 読み込み中の b を取り消し、c へ
    await tick();
    await tick();
    assert.deepEqual(h.played, ['a', 'c']);

    h.holdOpen.get('b')?.();
    await tick();
    await tick();
    assert.deepEqual(h.played, ['a', 'c']);
    assert.equal(h.sources.get('b')?.[0].disposed, true);
  });
});

describe('PlaybackEngine 失敗', () => {
  it('開けない曲は通知してスキップし、次の曲を再生する', async () => {
    const h = createHarness();
    h.failOpen.add('b');
    await startFresh(h, ['a', 'b', 'c']);
    await h.finishTrack();
    await tick();
    assert.deepEqual(h.skipped, [{ id: 'b', reason: 'bを開けません' }]);
    assert.deepEqual(h.played, ['a', 'c']);
  });

  it('loop=track でも、失敗した曲を繰り返さない', async () => {
    const h = createHarness([], { loop: 'track' });
    h.failOpen.add('a');
    await startFresh(h, ['a', 'b', 'c', 'd']);
    await tick();
    assert.deepEqual(h.played, ['b']);
    assert.equal(h.opened.filter((o) => o.id === 'a').length, 1);
  });

  it('連続で失敗すると停止する（halted）', async () => {
    const h = createHarness([], { loop: 'queue' });
    h.failOpen.add('a');
    h.failOpen.add('b');
    // 2曲が同時にキューへ入る（プレイリストの追加）。1曲ずつ確定すると、1曲だけの状態で停止判定される
    await h.engine.reserve(track('p', 'resolving'), 'end');
    await h.engine.resolveTrack('p', [track('a'), track('b')]);
    await tick();
    await tick();
    assert.deepEqual(h.played, []);
    assert.deepEqual(h.ended, [{ halted: true, stopped: false }]);
    assert.equal(h.skipped.length, 2);
  });

  it('再生中のエラーは、失敗として扱って次へ進む', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'b']);
    h.engine.recordPlaybackError(new Error('デコードに失敗'));
    await h.finishTrack();
    assert.deepEqual(h.skipped, [{ id: 'a', reason: 'デコードに失敗' }]);
    assert.deepEqual(h.played, ['a', 'b']);
  });

  it('入力の失敗（ソースの failure）も失敗として扱う', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'b']);
    const source = h.sources.get('a')?.[0];
    assert.ok(source);
    source.error = new Error('ffmpegが異常終了しました');
    await h.finishTrack();
    assert.equal(h.skipped[0]?.id, 'a');
    assert.deepEqual(h.played, ['a', 'b']);
  });

  it('追いかけ読みの巻き戻りは、完了待ちで同じ曲を1回だけやり直す', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'b']);
    const first = h.sources.get('a')?.[0];
    assert.ok(first);
    first.error = new Error('巻き戻り');
    first.isRewound = true;
    await h.finishTrack();
    assert.deepEqual(h.opened, [
      { id: 'a', forceWait: false },
      { id: 'a', forceWait: true },
    ]);
    assert.deepEqual(h.played, ['a', 'a']);
    assert.deepEqual(h.skipped, []);

    // 2回目も巻き戻りなら、スキップする
    const second = h.sources.get('a')?.[1];
    assert.ok(second);
    second.error = new Error('また巻き戻り');
    second.isRewound = true;
    await h.finishTrack();
    assert.equal((h.skipped as Harness["skipped"])[0]?.id, "a");
    assert.deepEqual(h.played, ['a', 'a', 'b']);
  });
});

describe('PlaybackEngine 予約枠（追加の順序）', () => {
  it('後から解決した枠が先に再生されない（コマンドの実行順を保つ）', async () => {
    const h = createHarness();
    const first = track('p1', 'resolving');
    const second = track('p2', 'resolving');
    await h.engine.reserve(first, 'end');
    await h.engine.reserve(second, 'end');

    // 2つ目が先に解決しても、1つ目が未解決の間は始めない
    await h.engine.resolveTrack('p2', [track('b')]);
    await tick();
    assert.deepEqual(h.played, []);

    await h.engine.resolveTrack('p1', [track('a')]);
    await tick();
    await tick();
    assert.deepEqual(h.played, ['a']);
    await h.finishTrack();
    assert.deepEqual(h.played, ['a', 'b']);
  });

  it('プレイリストの枠は、順序を保って複数の曲になる', async () => {
    const h = createHarness();
    const placeholder = track('p', 'resolving');
    await h.engine.reserve(placeholder, 'end');
    const result = await h.engine.resolveTrack('p', [track('x'), track('y'), track('z')]);
    await tick();
    await tick();
    assert.equal(result?.inserted, 3);
    assert.deepEqual(
      h.queue.tracks.map((t) => t.id),
      ['x', 'y', 'z']
    );
    assert.deepEqual(h.played, ['x']);
  });

  it('再生が先頭の枠に追いついたら、解決を待ってから再生する', async () => {
    const h = createHarness();
    await startFresh(h, ['a']);
    await h.engine.reserve(track('p', 'resolving'), 'end');
    await h.finishTrack(); // 次は未解決の枠
    assert.equal(h.engine.isActive, true);
    assert.deepEqual(h.played, ['a']);

    await h.engine.resolveTrack('p', [track('b')]);
    await tick();
    await tick();
    assert.deepEqual(h.played, ['a', 'b']);
  });

  it('待っている枠が0件で解決したら、次の曲へ進む', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'c']);
    await h.engine.reserve(track('p', 'resolving'), 'next'); // a の次に挿入
    await h.finishTrack(); // 枠で待つ
    assert.deepEqual(h.played, ['a']);

    await h.engine.resolveTrack('p', []); // 取得に失敗
    await tick();
    await tick();
    assert.deepEqual(h.played, ['a', 'c']);
  });

  it('next で予約した枠は、再生中の曲の次になる', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'b']);
    const placeholder = track('p', 'resolving');
    await h.engine.reserve(placeholder, 'next');
    await h.engine.resolveTrack('p', [track('x')]);
    assert.deepEqual(
      h.queue.tracks.map((t) => t.id),
      ['a', 'x', 'b']
    );
  });
});

describe('PlaybackEngine 後始末', () => {
  let h: Harness;
  beforeEach(() => {
    h = createHarness();
  });

  it('dispose 後は、遅れて届いたソースを破棄し、再生を始めない', async () => {
    h.hold('a');
    const placeholder = track('p', 'resolving');
    await h.engine.reserve(placeholder, 'end');
    await h.engine.resolveTrack('p', [track('a')]);
    h.engine.dispose();
    h.holdOpen.get('a')?.();
    await tick();
    await tick();
    assert.deepEqual(h.played, []);
    assert.equal(h.sources.get('a')?.[0].disposed, true);
  });

  it('dispose は再生中のソースを破棄する', async () => {
    await startFresh(h, ['a']);
    h.engine.dispose();
    assert.equal(h.sources.get('a')?.[0].disposed, true);
  });
});

describe('PlaybackEngine 途中への移動・復元・追加', () => {
  it('seek は同じ曲を指定位置から再生し直し、曲を進めず、開始も知らせない', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'b']);
    assert.equal(await h.engine.seek(42), true);
    await tick();
    await tick();
    assert.deepEqual(h.played, ['a', 'a']);
    assert.deepEqual(h.starts, [0, 42]);
    assert.deepEqual(h.announced, ['a']);
    assert.equal(h.sources.get('a')?.[0].disposed, true);

    await h.finishTrack();
    assert.deepEqual(h.played, ['a', 'a', 'b']);
    assert.deepEqual(h.starts, [0, 42, 0]);
  });

  it('seek の直後の skip は1曲だけ進む', async () => {
    const h = createHarness();
    await startFresh(h, ['a', 'b', 'c']);
    await Promise.all([h.engine.seek(10), h.engine.skip()]);
    await tick();
    await tick();
    assert.equal(h.queue.current?.id, 'b');
    assert.equal(h.played.at(-1), 'b');
    assert.equal(h.starts.at(-1), 0);
  });

  it('曲の読み込み中・停止中は seek できない', async () => {
    const h = createHarness();
    assert.equal(await h.engine.seek(1), false);
    h.hold('a');
    await startFresh(h, ['a']);
    assert.equal(await h.engine.seek(1), false);
  });

  it('restore は指定した曲の途中から始め、次の曲は先頭から再生する', async () => {
    const h = createHarness();
    assert.equal(await h.engine.restore([track('a'), track('b'), track('c')], 1, 30), true);
    await tick();
    await tick();
    assert.deepEqual(h.played, ['b']);
    assert.deepEqual(h.announced, ['b']);
    await h.finishTrack();
    assert.deepEqual(h.played, ['b', 'c']);
    assert.deepEqual(h.starts, [30, 0]);
  });

  it('restore はすでに曲があれば何もせず、位置が不正なら空に戻す', async () => {
    const h = createHarness(['x']);
    assert.equal(await h.engine.restore([track('a')], 0, 0), false);
    assert.equal(h.queue.size, 1);
    const empty = createHarness();
    assert.equal(await empty.engine.restore([track('a')], 5, 0), false);
    assert.equal(empty.queue.size, 0);
  });

  it('append は終了後なら追加した曲から再生を始める', async () => {
    const h = createHarness();
    await startFresh(h, ['a']);
    await h.finishTrack();
    assert.equal(await h.engine.append(track('b')), true);
    await tick();
    await tick();
    assert.deepEqual(h.played, ['a', 'b']);
  });
});
