import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUTTON_ACTIONS,
  SAME_GUILD_ACTIONS,
  buildCustomId,
  buildNowPlaying,
  formatClock,
  nextLoopMode,
  parseCustomId,
  progressBar,
  type NowPlayingState,
} from './nowPlaying.js';
import type { Track } from './queue.js';

const track: Track = {
  id: 't1',
  status: 'ready',
  query: 'q',
  videoId: 'dQw4w9WgXcQ',
  title: '曲名',
  author: 'アーティスト',
  duration: 243,
  thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  requestedBy: '123456789',
};

function state(overrides: Partial<NowPlayingState> = {}): NowPlayingState {
  return {
    sessionId: 'a1b2c3',
    track,
    status: 'playing',
    positionSec: 42,
    loop: 'track',
    queueIndex: 3,
    queueSize: 12,
    nextTitle: '次の曲名',
    fromCache: true,
    ...overrides,
  };
}

describe('customId', () => {
  it('生成したIDを解釈できる', () => {
    const id = buildCustomId('a1b2c3', 'skip');
    assert.equal(id, 'vc:a1b2c3:skip');
    assert.deepEqual(parseCustomId(id), { sessionId: 'a1b2c3', action: 'skip' });
  });

  it('追加した操作（前へ・キュー）も解釈できる', () => {
    assert.deepEqual(parseCustomId('vc:a1b2c3:previous'), { sessionId: 'a1b2c3', action: 'previous' });
    assert.deepEqual(parseCustomId('vc:a1b2c3:queue'), { sessionId: 'a1b2c3', action: 'queue' });
  });

  it('同じサーバーにいれば使えるのは表示と保存だけ（再生を変える操作は含めない）', () => {
    assert.deepEqual([...SAME_GUILD_ACTIONS].sort(), ['queue', 'save']);
  });

  it('形式が違うもの・未知の操作・不正なセッションIDは拒否する', () => {
    assert.equal(parseCustomId('artists_all:123'), null);
    assert.equal(parseCustomId('vc:skip'), null);
    assert.equal(parseCustomId('vc:a1b2c3:hack'), null);
    assert.equal(parseCustomId('vc:a1b2c3:skip:extra'), null);
    assert.equal(parseCustomId('vc:ZZZZZZ:skip'), null);
    assert.equal(parseCustomId('vc:a1b2c:skip'), null);
    assert.equal(parseCustomId(''), null);
  });
});

describe('表示用の関数', () => {
  it('formatClock', () => {
    assert.equal(formatClock(0), '0:00');
    assert.equal(formatClock(42), '0:42');
    assert.equal(formatClock(243), '4:03');
    assert.equal(formatClock(3725), '1:02:05');
    assert.equal(formatClock(-5), '0:00');
  });

  it('progressBar', () => {
    assert.equal(progressBar(0, 100), '▱▱▱▱▱▱▱▱▱▱');
    assert.equal(progressBar(50, 100), '▰▰▰▰▰▱▱▱▱▱');
    assert.equal(progressBar(100, 100), '▰▰▰▰▰▰▰▰▰▰');
    assert.equal(progressBar(500, 100), '▰▰▰▰▰▰▰▰▰▰');
    assert.equal(progressBar(10, 0), '');
  });

  it('nextLoopMode は off → queue → track → off', () => {
    assert.equal(nextLoopMode('off'), 'queue');
    assert.equal(nextLoopMode('queue'), 'track');
    assert.equal(nextLoopMode('track'), 'off');
  });
});

describe('buildNowPlaying', () => {
  it('再生中のEmbed', () => {
    const message = buildNowPlaying(state());
    const embed = message.embeds[0].toJSON();
    assert.equal(embed.title, '曲名');
    assert.equal(embed.url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.equal(embed.author?.name, '▶ 再生中');
    assert.equal(embed.description, 'アーティスト');
    assert.equal(embed.thumbnail?.url, track.thumbnail);
    assert.equal(embed.footer?.text, 'キュー 3 / 12');
    const values = embed.fields?.map((f) => f.value) ?? [];
    assert.ok(values.some((v) => v.includes('0:42 / 4:03')));
    assert.ok(values.includes('1曲'));
    assert.ok(values.includes('💾 キャッシュ'));
    assert.ok(values.includes('次の曲名'));
    assert.ok(values.includes('<@123456789>'));
  });

  it('メンションで通知を飛ばさない', () => {
    assert.deepEqual(buildNowPlaying(state()).allowedMentions, { parse: [] });
  });

  it('ストリーム再生・次の曲なし・長さ不明', () => {
    const message = buildNowPlaying(
      state({ fromCache: false, nextTitle: undefined, track: { ...track, duration: 0, thumbnail: undefined } })
    );
    const embed = message.embeds[0].toJSON();
    const values = embed.fields?.map((f) => f.value) ?? [];
    assert.ok(values.includes('🌐 ストリーム'));
    assert.ok(values.includes('なし'));
    assert.ok(values.includes('0:42'));
    assert.equal(embed.thumbnail, undefined);
  });

  it('一時停止中は表示とボタンの文言が変わる', () => {
    const message = buildNowPlaying(state({ status: 'paused' }));
    assert.equal(message.embeds[0].toJSON().author?.name, '⏸ 一時停止中');
    const toggle = message.components[0].toJSON().components[1] as { label?: string; custom_id: string };
    assert.equal(toggle.custom_id, 'vc:a1b2c3:toggle');
    assert.equal(toggle.label, '再開');
  });

  it('ボタンは4個ずつ2行（再生の操作／キューの操作）で、すべてのcustomIdにセッションIDが入る', () => {
    const message = buildNowPlaying(state());
    assert.equal(message.components.length, 2);
    const ids = message.components.flatMap((row) =>
      row.toJSON().components.map((c) => (c as { custom_id: string }).custom_id)
    );
    assert.deepEqual(ids, [
      'vc:a1b2c3:previous',
      'vc:a1b2c3:toggle',
      'vc:a1b2c3:skip',
      'vc:a1b2c3:stop',
      'vc:a1b2c3:loop',
      'vc:a1b2c3:shuffle',
      'vc:a1b2c3:queue',
      'vc:a1b2c3:save',
    ]);
    for (const row of message.components) {
      assert.equal(row.toJSON().components.length, 4);
    }
    // すべての操作にボタンがあり、どれも解釈できる
    assert.deepEqual(new Set(ids.map((id) => parseCustomId(id)?.action)), new Set(BUTTON_ACTIONS));
  });

  it('終了時は理由を表示し、ボタンを外す', () => {
    const message = buildNowPlaying(state({ status: 'ended', endedReason: '全員退出のため終了' }));
    assert.equal(message.embeds[0].toJSON().author?.name, '⏹ 全員退出のため終了');
    assert.deepEqual(message.components, []);
  });

  it('曲名が無ければ入力を表示し、長いタイトルは切り詰める', () => {
    const noTitle = buildNowPlaying(state({ track: { ...track, title: undefined, query: '検索語' } }));
    assert.equal(noTitle.embeds[0].toJSON().title, '検索語');
    const long = buildNowPlaying(state({ track: { ...track, title: 'あ'.repeat(400) } }));
    assert.equal(long.embeds[0].toJSON().title?.length, 256);
  });
});
