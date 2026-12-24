import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { VoiceConnectionStatus, type AudioPlayer, type VoiceConnection } from '@discordjs/voice';
import type { SendableChannels, VoiceBasedChannel } from 'discord.js';
import { MusicCache } from './cache.js';
import { loadMusicConfig } from './config.js';
import type { YtInfo } from './fetcher.js';
import type { Track } from './queue.js';
import { VoiceSession, pickRelated } from './session.js';
import { SourceOpener } from './source.js';

const id = (n: number) => String(n).padStart(11, '0');
const track = (n: number): Track => ({
  id: String(n),
  status: 'ready',
  query: `q${n}`,
  videoId: id(n),
  title: `曲${n}`,
  duration: 100,
  requestedBy: 'u',
});
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

it('pickRelated: 再生済み・ライブ・長さ超過を飛ばす', () => {
  const entries: YtInfo[] = [{ id: id(1) }, { id: id(2), is_live: true }, { id: id(3), duration: 999 }, { id: id(4) }];
  assert.equal(pickRelated(entries, [track(1)], 600)?.id, id(4));
  assert.equal(pickRelated(entries.slice(0, 3), [track(1)], 600), undefined);
});

describe('VoiceSession 自動再生と復元（VCには接続しない）', () => {
  let session: VoiceSession;
  let related: (entries: YtInfo[]) => void;
  let relatedFor: string[];
  let opened: string[];
  let sent: string[];

  const end = (info = { halted: false, stopped: false }) => Reflect.get(session, 'onEnded').call(session, info);
  /** 1曲を最後まで再生し終えた状態にする */
  const finished = () => {
    session.queue.insert([track(1)], 'end');
    session.queue.cursor = 1;
  };

  beforeEach(() => {
    relatedFor = [];
    opened = [];
    sent = [];
    const opener = {
      related: (videoId: string) => {
        relatedFor.push(videoId);
        return new Promise<YtInfo[]>((resolve) => (related = resolve));
      },
      open: (videoId: string) => {
        opened.push(videoId);
        return new Promise(() => {});
      },
    } as unknown as SourceOpener;
    session = new VoiceSession(
      { id: 'v', guild: { id: 'g' } } as unknown as VoiceBasedChannel,
      {
        id: 't',
        send: async (message: { content: string }) => {
          sent.push(message.content);
          return {};
        },
      } as unknown as SendableChannels,
      { config: loadMusicConfig({}), opener, runHeavy: (task) => task(), onDestroyed: () => {}, onStateChanged: () => {} }
    );
  });
  afterEach(() => session.destroy(undefined, { silent: true }));

  it('オンなら、最後の曲の関連動画を1曲追加して再生を続ける', async () => {
    finished();
    session.setAutoplay(true);
    end();
    related([{ id: id(1) }, { id: id(2), title: '次' }, { id: id(3) }]);
    await flush();
    assert.deepEqual(relatedFor, [id(1)]);
    assert.deepEqual(opened, [id(2)]);
    assert.equal(session.queue.size, 2);
    assert.equal(session.queue.current?.auto, true);
  });

  it('オフ・停止・連続失敗では続けない', () => {
    finished();
    end();
    session.setAutoplay(true);
    end({ halted: false, stopped: true });
    end({ halted: true, stopped: false });
    assert.deepEqual(relatedFor, []);
  });

  for (const [name, act] of [
    ['停止', () => session.stop()],
    ['退出', () => session.destroy()],
    ['オフ', async () => session.setAutoplay(false)],
    ['曲の追加', () => session.engine.append(track(9))],
  ] as const) {
    it(`関連動画の取得中に${name}があれば追加しない`, async () => {
      finished();
      session.setAutoplay(true);
      end();
      await act();
      related([{ id: id(2) }]);
      await flush();
      assert.equal(opened.includes(id(2)), false);
    });
  }

  it('保存した状態から復元できる', async () => {
    const saved = {
      savedAt: 0,
      guildId: 'g',
      voiceChannelId: 'v',
      textChannelId: 't',
      loop: 'queue' as const,
      autoplay: true,
      paused: true,
      cursor: 1,
      positionSec: 30,
      tracks: [track(1), track(2)],
    };
    assert.equal(await session.restore(saved), true);
    await flush();
    assert.deepEqual(opened, [id(2)]);
    const state = session.toState();
    assert.equal(state?.cursor, 1);
    assert.equal(state.loop, 'queue');
    assert.equal(state.autoplay, true);
    assert.equal(state.tracks.length, 2);
    assert.match(sent[0], /再起動前/);
  });

  it('再生していなければ保存する状態は無く、シークもできない', async () => {
    assert.equal(session.toState(), null);
    assert.match((await session.seek(1)) ?? '', /ありません/);
  });
});

function hasFfmpeg(): boolean {
  try {
    return /libopus/.test(execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf-8' }));
  } catch {
    return false;
  }
}

describe('VoiceSession 本物のプレイヤーとffmpegでの再生（ffmpegがある環境のみ）', { skip: !hasFfmpeg() }, () => {
  let dir: string;
  let session: VoiceSession;
  let packets: number;

  const until = async (condition: () => boolean, label: string) => {
    const limit = Date.now() + 10_000;
    while (!condition()) {
      assert.ok(Date.now() < limit, `時間切れ: ${label}`);
      await flush();
    }
  };

  beforeEach(async () => {
    dir = await fs.mkdtemp(join(tmpdir(), 'tj-session-'));
    const cache = new MusicCache(dir, { ttlMs: 1e9, maxBytes: 1e9 });
    for (const n of [1, 2]) {
      const { dl } = cache.paths(id(n));
      const source = ['-f', 'lavfi', '-i', 'sine=duration=60', '-c:a', 'libopus', '-f', 'webm', dl];
      execFileSync('ffmpeg', ['-loglevel', 'error', ...source]);
      await cache.commit(id(n), 'webm', { title: `曲${n}`, uploader: 'u', duration: 60 });
    }
    const config = loadMusicConfig({});
    session = new VoiceSession(
      { id: 'v', guild: { id: 'g' } } as unknown as VoiceBasedChannel,
      { id: 't', send: async () => ({ delete: async () => {}, edit: async () => {} }) } as unknown as SendableChannels,
      {
        config,
        opener: new SourceOpener(cache, config),
        runHeavy: (task) => task(),
        onDestroyed: () => {},
        onStateChanged: () => {},
      }
    );
    packets = 0;
    // 音声の送信先だけを偽物にする
    const player = Reflect.get(session, 'player') as AudioPlayer;
    Reflect.get(player, 'subscribe').call(player, {
      state: { status: VoiceConnectionStatus.Ready },
      prepareAudioPacket: () => packets++,
      dispatchAudio: () => true,
      setSpeaking: () => {},
      onSubscriptionRemoved: () => {},
    } as unknown as VoiceConnection);
  });
  afterEach(async () => {
    await session.destroy(undefined, { silent: true });
    // ffmpegがファイルを離すまで待つ（Windows）
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('seek で位置が移り、一時停止中でも再開し、曲の長さ以上は断る', async () => {
    await session.engine.append({ ...track(1), duration: 60 });
    await until(() => packets > 5, '再生開始');
    assert.ok(session.positionSec < 5);

    assert.equal(session.pause(), true);
    assert.equal(await session.seek(40), null);
    await until(() => session.positionSec >= 40, 'シーク');
    const before = packets;
    await until(() => packets > before + 5, 'シーク後の再生');
    assert.equal(session.isPaused, false);
    assert.equal(session.queue.size, 1);
    assert.match((await session.seek(60)) ?? '', /1:00/);
  });

  it('一時停止中に保存した状態は、同じ位置で一時停止したまま復元する', async () => {
    const saved = {
      savedAt: 0,
      guildId: 'g',
      voiceChannelId: 'v',
      textChannelId: 't',
      loop: 'off' as const,
      autoplay: false,
      paused: true,
      cursor: 0,
      positionSec: 30,
      tracks: [{ ...track(1), duration: 60 }, { ...track(2), duration: 60 }],
    };
    await session.restore(saved);
    await until(() => session.isPaused, '一時停止');
    assert.equal(session.positionSec, 30);
    assert.equal(session.toState()?.paused, true);

    // スキップした次の曲は、一時停止せずに先頭から再生する
    await session.engine.skip();
    await until(() => session.queue.current?.videoId === id(2) && session.engine.source !== undefined, '次の曲');
    const before = packets;
    await until(() => packets > before + 20, '次の曲の再生');
    assert.equal(session.isPaused, false);
    assert.ok(session.positionSec < 5);
  });
});
