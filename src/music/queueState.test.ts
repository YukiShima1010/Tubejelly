import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Client } from 'discord.js';
import { getMusicConfig } from './config.js';
import { MusicManager } from './manager.js';
import { QUEUE_STATE_FILE, QueueStateStore, parseQueueState, type QueueState } from './queueState.js';
import type { VoiceSession } from './session.js';

const state = (overrides: Partial<QueueState> = {}): QueueState => ({
  savedAt: Date.now(),
  guildId: 'g',
  voiceChannelId: 'v',
  textChannelId: 't',
  loop: 'queue',
  autoplay: true,
  paused: false,
  cursor: 0,
  positionSec: 12,
  tracks: [{ id: '1', status: 'ready', query: 'q', videoId: 'dQw4w9WgXcQ', title: '曲', duration: 100, requestedBy: 'u' }],
  ...overrides,
});

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'tj-state-'));
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('キューの保存', () => {
  it('保存した内容を1回だけ取り出せる', async () => {
    const store = new QueueStateStore(join(dir, 'new'));
    const saved = state();
    await store.save(saved);
    assert.equal(JSON.stringify(await store.take()), JSON.stringify(saved));
    assert.equal(await store.take(), null);
  });

  it('保存と削除を続けて呼んでも、後から呼んだほうが残る', async () => {
    const store = new QueueStateStore(dir);
    void store.save(state());
    await store.clear();
    assert.deepEqual(await fs.readdir(dir), []);
  });

  it('壊れた内容・不正な動画ID・範囲外の位置は使わない', () => {
    assert.equal(parseQueueState('{'), null);
    assert.equal(parseQueueState('null'), null);
    assert.equal(parseQueueState(JSON.stringify(state({ cursor: 1 }))), null);
    assert.equal(parseQueueState(JSON.stringify(state({ loop: 'x' as never }))), null);
    const [track] = state().tracks;
    assert.equal(parseQueueState(JSON.stringify(state({ tracks: [{ ...track, videoId: '../evil' }] }))), null);
  });
});

describe('再起動後の復元', () => {
  let manager: MusicManager;
  let humans: number;
  let restored: QueueState[];

  const client = () =>
    ({
      guilds: {
        cache: new Map([
          [
            'g',
            {
              channels: {
                cache: new Map([
                  [
                    'v',
                    {
                      isVoiceBased: () => true,
                      joinable: true,
                      members: new Map(Array.from({ length: humans }, (_, i) => [i, { user: { bot: false } }])),
                    },
                  ],
                ]),
              },
            },
          ],
        ]),
      },
      channels: { fetch: async () => ({ isSendable: () => true }) },
    }) as unknown as Client;

  beforeEach(() => {
    mock.method(console, 'log', () => {});
    getMusicConfig().cacheDir = dir;
    manager = new MusicManager();
    humans = 1;
    restored = [];
    mock.method(manager, 'getOrCreate', async () => ({
      restore: async (value: QueueState) => {
        restored.push(value);
        return true;
      },
    }) as unknown as VoiceSession);
  });
  afterEach(() => mock.restoreAll());

  it('VCに人が残っていれば復元し、保存内容は消す', async () => {
    await new QueueStateStore(dir).save(state());
    await manager.restoreSession(client());
    assert.equal(restored.length, 1);
    assert.equal(restored[0].positionSec, 12);
    await assert.rejects(fs.access(join(dir, QUEUE_STATE_FILE)));
  });

  it('終了の途中で起きた変化だけを反映する（起動の途中で止めても保存内容を消さない）', async () => {
    const store = new QueueStateStore(dir);
    await store.save(state());
    await manager.shutdown();
    assert.ok(await store.take());

    // /leave の直後に止めた場合は、復元しないように消す
    await store.save(state());
    const leaving = new MusicManager();
    Reflect.get(leaving, 'scheduleStateSave').call(leaving);
    await leaving.shutdown();
    assert.equal(await store.take(), null);
  });

  it('期限切れ・VCが無人なら復元しない', async () => {
    await new QueueStateStore(dir).save(state({ savedAt: Date.now() - manager.config.restoreMs - 1000 }));
    await manager.restoreSession(client());
    humans = 0;
    await new QueueStateStore(dir).save(state());
    await manager.restoreSession(client());
    assert.equal(restored.length, 0);
  });
});
