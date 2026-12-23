import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatQueue } from './queueView.js';
import { MusicQueue, type Track } from './queue.js';

function track(n: number, duration = 120): Track {
  return { id: `t${n}`, status: 'ready', query: `q${n}`, videoId: `v${n}`.padEnd(11, 'x'), title: `曲${n}`, duration, requestedBy: 'u' };
}

function queueOf(count: number, cursor = -1): MusicQueue {
  const queue = new MusicQueue({ maxTracks: 500 });
  queue.insert(Array.from({ length: count }, (_, i) => track(i + 1)), 'end');
  queue.cursor = cursor;
  return queue;
}

describe('formatQueue', () => {
  it('空のキュー', () => {
    assert.match(formatQueue(queueOf(0)), /空/);
  });

  it('再生中の曲に印を付け、通し番号・長さ・ループ・合計を出す', () => {
    const text = formatQueue(queueOf(3, 1));
    assert.match(text, /✔ \*\*1\.\*\* 曲1 `2:00`/);
    assert.match(text, /▶ \*\*2\.\*\* 曲2/);
    assert.match(text, /\u3000 \*\*3\.\*\* 曲3/);
    assert.match(text, /ループ: なし/);
    assert.match(text, /全 3 曲/);
    assert.match(text, /残り約 4:00/);
  });

  it('長いキューは再生中の付近だけ表示し、前後の件数を示す', () => {
    const text = formatQueue(queueOf(100, 50));
    assert.match(text, /前に 49 曲/);
    assert.match(text, /残り 40 曲/);
    assert.match(text, /▶ \*\*51\./);
    assert.equal(text.includes('**1.**'), false);
  });

  it('未解決の枠は「取得中」と表示する', () => {
    const queue = queueOf(1);
    queue.tracks[0] = { ...queue.tracks[0], status: 'resolving', title: undefined, duration: 0 };
    assert.match(formatQueue(queue), /取得中/);
  });

  it('メッセージ上限に収まる', () => {
    const queue = queueOf(30, 0);
    for (const t of queue.tracks) t.title = 'あ'.repeat(200);
    assert.ok(formatQueue(queue).length <= 1900);
  });

  it('再生終了後（cursor が末尾）でも表示できる', () => {
    const text = formatQueue(queueOf(3, 3));
    assert.match(text, /全 3 曲/);
  });

  it('続きがあるときは /queue page の案内を出す', () => {
    // cursor=50 → 50〜60番目（0始まり49〜59）を表示。続きは61番目＝7ページ目
    assert.match(formatQueue(queueOf(100, 50)), /`\/queue page:7`/);
  });
});

describe('formatQueue（ページ指定）', () => {
  it('通し番号で10件ずつ表示し、ページ数と次の案内を出す', () => {
    const text = formatQueue(queueOf(25, 0), 2);
    assert.match(text, /ページ 2\/3/);
    assert.match(text, /\*\*11\.\*\* 曲11/);
    assert.match(text, /\*\*20\.\*\* 曲20/);
    assert.equal(text.includes('**21.**'), false);
    assert.match(text, /`\/queue page:3`/);
  });

  it('範囲外のページは最後のページに収める', () => {
    const text = formatQueue(queueOf(25, 0), 99);
    assert.match(text, /ページ 3\/3/);
    assert.match(text, /\*\*25\.\*\*/);
    assert.equal(text.includes('次のページ'), false);
  });

  it('0以下のページは1ページ目', () => {
    assert.match(formatQueue(queueOf(5, 0), 0), /ページ 1\/1/);
  });
});
