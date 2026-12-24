import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { getVoiceConnection, VoiceConnectionStatus, type VoiceConnection } from '@discordjs/voice';
import type { SendableChannels, VoiceBasedChannel, VoiceState } from 'discord.js';
import { MusicManager } from './manager.js';
import type { VoiceSession } from './session.js';
import { isInSessionChannel } from './voice.js';

/**
 * Botの移動への追従（I-22）。Discordには接続せず、@discordjs/voice の本物の VoiceConnection に
 * 状態の変化とパケットを与えて、通知の順序ごとの動作を確かめる
 */

const GUILD = 'guild-1';
const BOT = 'bot';
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

interface Adapter {
  onVoiceStateUpdate(data: unknown): void;
}

/** VCの参加状況だけを持つ偽のサーバー */
class FakeGuild {
  readonly id = GUILD;
  readonly client = { user: { id: BOT } };
  readonly sent: { d: { channel_id: string | null } }[] = [];
  readonly channels = new Map<string, unknown>();
  readonly places = new Map<string, string>();
  adapter: Adapter | undefined;

  readonly voiceAdapterCreator = (methods: Adapter) => {
    this.adapter = methods;
    return {
      sendPayload: (payload: { d: { channel_id: string | null } }) => {
        this.sent.push(payload);
        return true;
      },
      destroy: () => {},
    };
  };

  readonly voiceStates = {
    cache: {
      get: (userId: string) => {
        const channelId = this.places.get(userId);
        return channelId ? { channel: this.channels.get(channelId) } : undefined;
      },
    },
  };

  channel(id: string): VoiceBasedChannel {
    const { places } = this;
    const channel = {
      id,
      name: id,
      guild: this,
      client: this.client,
      get members() {
        const inside = [...places].filter(([, place]) => place === id);
        return new Map(inside.map(([user]) => [user, { user: { bot: user.startsWith('bot') } }]));
      },
    };
    this.channels.set(id, channel);
    return channel as unknown as VoiceBasedChannel;
  }
}

describe('Botの移動への追従', () => {
  let guild: FakeGuild;
  let manager: MusicManager;
  let session: VoiceSession;
  let connection: VoiceConnection;
  let a: VoiceBasedChannel;

  const text = { send: async () => ({}) } as unknown as SendableChannels;

  const setConnection = (state: Record<string, unknown>) => {
    connection.state = { ...connection.state, ...state } as unknown as VoiceConnection['state'];
  };
  const ready = () => {
    const networking = Object.assign(new EventEmitter(), {
      state: { code: 4 },
      destroy: () => {},
      setSpeaking: () => {},
    });
    setConnection({ status: VoiceConnectionStatus.Ready, networking });
  };
  const connecting = () => setConnection({ status: VoiceConnectionStatus.Connecting });
  const closed4014 = () =>
    setConnection({ status: VoiceConnectionStatus.Disconnected, reason: 0, closeCode: 4014 });

  /** discord.js と同じ順（キャッシュ → 音声ライブラリ → イベント）で出入りを伝える */
  const place = (userId: string, to: string | null, notify = true) => {
    const from = guild.places.get(userId) ?? null;
    if (to) guild.places.set(userId, to);
    else guild.places.delete(userId);
    if (userId === BOT) guild.adapter?.onVoiceStateUpdate({ channel_id: to, session_id: 's', user_id: BOT });
    if (!notify) return;
    const state = (channelId: string | null) =>
      ({ id: userId, channelId, guild, client: guild.client }) as unknown as VoiceState;
    manager.handleVoiceStateUpdate(state(from), state(to));
  };
  const canOperate = (userId: string) => isInSessionChannel(session, guild as never, userId);

  /** 接続を始め、Ready になる前の状態まで進める */
  const begin = () => {
    const creating = manager.getOrCreate(a, text);
    connection = getVoiceConnection(GUILD)!;
    place(BOT, 'A');
    return creating;
  };

  beforeEach(async () => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    mock.method(console, 'log', () => {});
    guild = new FakeGuild();
    a = guild.channel('A');
    guild.channel('B');
    guild.places.set('alice', 'A');
    guild.places.set('bob', 'B');
    manager = new MusicManager();
    manager.config.emptyLeaveGraceMs = 0;
    const creating = begin();
    ready();
    session = await creating;
  });

  afterEach(async () => {
    await manager.getSession()?.destroy();
    mock.timers.reset();
    mock.restoreAll();
  });

  it('移動先のVCへ切り替わり、移動先の人だけが操作できる', () => {
    assert.equal(canOperate('alice'), true);
    place(BOT, 'B');
    assert.equal(session.channel.id, 'B');
    assert.equal(session.isDestroyed, false);
    assert.equal(canOperate('bob'), true);
    assert.equal(canOperate('alice'), false);
  });

  it('移動後の /play は移動先の人なら同じセッションを使う', async () => {
    place(BOT, 'B');
    const b = guild.channels.get('B') as VoiceBasedChannel;
    assert.equal(await manager.getOrCreate(b, text), session);
  });

  it('移動後は元のVCの出入りに影響されず、移動先が無人になれば終了する', () => {
    place(BOT, 'B');
    place('alice', null);
    assert.equal(session.isDestroyed, false);
    place('bob', null);
    assert.equal(session.isDestroyed, true);
  });

  it('移動先に人間がいなければ、猶予0ではすぐ終了する（他のBotは数えない）', () => {
    place('bob', null);
    place('bot-other', 'B');
    place(BOT, 'B');
    assert.equal(session.isDestroyed, true);
  });

  it('移動先に人がいれば、元のVCで始まった無人タイマーを取り消す', () => {
    manager.config.emptyLeaveGraceMs = 10_000;
    place('alice', null);
    mock.timers.tick(9_000);
    place(BOT, 'B');
    mock.timers.tick(60_000);
    assert.equal(session.isDestroyed, false);
  });

  it('移動先も無人なら、猶予を移動の時点から数え直す', () => {
    manager.config.emptyLeaveGraceMs = 10_000;
    place('bob', null);
    place('alice', null);
    mock.timers.tick(9_000);
    place(BOT, 'B');
    mock.timers.tick(9_000);
    assert.equal(session.isDestroyed, false);
    mock.timers.tick(1_000);
    assert.equal(session.isDestroyed, true);
  });

  for (const order of ['移動の通知が先', '切断の通知が先', '接続のやり直しが先'] as const) {
    it(`${order}でも追従し、プレイヤーの接続を保つ`, async () => {
      const subscription = Reflect.get(connection.state, 'subscription');
      assert.ok(subscription);
      if (order === '移動の通知が先') place(BOT, 'B');
      closed4014();
      if (order === '切断の通知が先') place(BOT, 'B');
      await flush();
      mock.timers.tick(1_000);
      connecting();
      await flush();
      ready();
      if (order === '接続のやり直しが先') place(BOT, 'B');
      mock.timers.tick(10_000);
      await flush();
      assert.equal(session.isDestroyed, false);
      assert.equal(session.channel.id, 'B');
      assert.equal(Reflect.get(connection.state, 'subscription'), subscription);
    });
  }

  for (const stateFirst of [true, false]) {
    it(`VCから切断されたら終了する（${stateFirst ? '退出' : '切断'}の通知が先）`, async () => {
      if (stateFirst) place(BOT, null);
      closed4014();
      if (!stateFirst) place(BOT, null);
      await flush();
      assert.equal(session.isDestroyed, false);
      mock.timers.tick(5_000);
      await flush();
      assert.equal(session.isDestroyed, true);
      assert.equal(manager.getSession(), undefined);
    });
  }

  it('移動後の再接続は移動先のVCへ行う', async () => {
    place(BOT, 'B');
    setConnection({ status: VoiceConnectionStatus.Disconnected, reason: 2 });
    mock.timers.tick(5_000);
    await flush();
    assert.equal(guild.sent.at(-1)?.d.channel_id, 'B');
    assert.equal(connection.state.status, VoiceConnectionStatus.Signalling);
  });

  it('待つ間に接続が進んでいれば、再接続で邪魔しない', async () => {
    const sent = guild.sent.length;
    setConnection({ status: VoiceConnectionStatus.Disconnected, reason: 2 });
    place(BOT, 'B');
    connecting();
    mock.timers.tick(5_000);
    await flush();
    assert.equal(guild.sent.length, sent);
    assert.equal(connection.state.status, VoiceConnectionStatus.Connecting);
  });

  describe('接続が終わる前の移動', () => {
    beforeEach(async () => {
      await session.destroy();
      guild.places.delete(BOT);
    });

    it('接続後に移動先へ追従する', async () => {
      const creating = begin();
      place(BOT, 'B');
      ready();
      session = await creating;
      assert.equal(session.channel.id, 'B');
      assert.equal(manager.getSession(), session);
    });

    it('移動先が無人なら終了し、呼び出し元へエラーを返す', async () => {
      place('bob', null);
      const creating = begin();
      place(BOT, 'B');
      ready();
      await assert.rejects(creating, /誰もいない/);
      assert.equal(manager.getSession(), undefined);
    });
  });
});
