import { MessageFlags } from 'discord.js';
import type {
  ButtonInteraction,
  SendableChannels,
  VoiceBasedChannel,
  VoiceState,
} from 'discord.js';
import chalk from 'chalk';
import { isRegisteredUser } from '../utils/userConfig.js';
import { countHumans, decideEmptyLeave, decideVoiceUpdate } from './autoLeave.js';
import { MusicCache } from './cache.js';
import { getMusicConfig } from './config.js';
import { abortActiveDownloads } from './fetcher.js';
import { nextLoopMode, parseCustomId, SAME_GUILD_ACTIONS } from './nowPlaying.js';
import { formatQueue } from './queueView.js';
import { saveTrack } from './save.js';
import { VoiceSession } from './session.js';
import { SourceOpener } from './source.js';
import { isInSessionChannel, voiceChannelOf } from './voice.js';

/**
 * VC音楽再生の全体管理（セッションは1つだけ。設計書 5章）
 */

export class MusicManager {
  readonly config = getMusicConfig();
  readonly cache = new MusicCache(this.config.cacheDir, {
    ttlMs: this.config.cacheTtlMs,
    maxBytes: this.config.cacheMaxBytes,
  });
  readonly opener = new SourceOpener(this.cache, this.config);

  private session: VoiceSession | undefined;
  private creating: Promise<VoiceSession> | undefined;
  private heavy: Promise<unknown> = Promise.resolve();
  private cleanupTimer: NodeJS.Timeout | undefined;

  constructor() {
    this.cache.setProtectedProvider(() => this.session?.protectedIds() ?? []);
  }

  getSession(): VoiceSession | undefined {
    return this.session && !this.session.isDestroyed ? this.session : undefined;
  }

  /**
   * キャッシュを準備し、起動時の清掃と定期清掃を始める
   */
  async start(): Promise<void> {
    await this.cache.ensureDir();
    await this.runCleanup('起動時');
    this.cleanupTimer = setInterval(() => void this.runCleanup('定期'), this.config.cleanupIntervalMs);
    this.cleanupTimer.unref();
  }

  private async runCleanup(label: string): Promise<void> {
    try {
      const result = await this.cache.cleanup();
      if (result.deletedFiles > 0) {
        console.log(
          chalk.gray(
            `🧹 キャッシュ清掃（${label}）: ${result.deletedFiles}件 / ${(result.deletedBytes / 1024 / 1024).toFixed(1)} MB を削除`
          )
        );
      }
      if (result.overLimit) {
        console.warn(chalk.yellow('⚠️ 再生中の曲だけでキャッシュの容量上限を超えています'));
      }
    } catch (error) {
      console.warn(chalk.yellow(`⚠️ キャッシュ清掃に失敗（${label}）:`), error);
    }
  }

  /**
   * 重い処理（先読み・/save）を1つずつ実行する
   */
  runHeavy<T>(task: () => Promise<T>): Promise<T> {
    const next = this.heavy.then(task, task);
    this.heavy = next.catch(() => undefined);
    return next;
  }

  /**
   * VCに接続したセッションを返す。すでに別のVCで使用中ならエラー
   */
  async getOrCreate(channel: VoiceBasedChannel, textChannel: SendableChannels): Promise<VoiceSession> {
    if (this.creating) {
      const pending = await this.creating;
      return this.checkChannel(pending, channel);
    }

    const existing = this.getSession();
    if (existing) {
      if (existing.channel.id !== channel.id && existing.isIdle) {
        // 別のVCで待機しているだけなら、実行者のVCへ移る（設計書9章）
        await existing.destroy(undefined, { silent: true });
      } else {
        existing.setTextChannel(textChannel);
        return this.checkChannel(existing, channel);
      }
    }

    const session = new VoiceSession(channel, textChannel, {
      config: this.config,
      opener: this.opener,
      runHeavy: (task) => this.runHeavy(task),
      onDestroyed: (destroyed) => {
        if (this.session === destroyed) this.session = undefined;
      },
    });
    this.creating = session.connect().then(() => {
      this.session = session;
      // 接続が終わる前に移動されていた場合は、通知を受け取れていないのでここで追従する
      this.followBot(session);
      if (session.isDestroyed) throw new Error('移動先のVCに誰もいないため、終了しました');
      return session;
    });
    try {
      await this.creating;
    } finally {
      this.creating = undefined;
    }
    return session;
  }

  private checkChannel(session: VoiceSession, channel: VoiceBasedChannel): VoiceSession {
    if (session.channel.id !== channel.id) {
      throw new Error(`Botはすでに別のVC（${session.channel.name}）で再生中です`);
    }
    return session;
  }

  /**
   * VCの出入りがあったときの、Botの移動への追従と自動退出（設計書 6.9）
   */
  handleVoiceStateUpdate(oldState: VoiceState, newState: VoiceState): void {
    const session = this.getSession();
    if (!session) return;

    const action = decideVoiceUpdate(
      {
        guildId: newState.guild.id,
        userId: newState.id,
        oldChannelId: oldState.channelId,
        newChannelId: newState.channelId,
      },
      {
        guildId: session.channel.guild.id,
        channelId: session.channel.id,
        botId: newState.client.user.id,
      }
    );
    if (action === 'ignore') return;
    if (action === 'follow') this.followBot(session);
    else this.applyEmptyLeave(session);
  }

  /**
   * Botが今いるVCがセッションのVCと違えば、そちらへ切り替えて人数を数え直す
   */
  private followBot(session: VoiceSession): void {
    const { guild, client } = session.channel;
    const channel = voiceChannelOf(guild, client.user.id);
    if (!channel || channel.id === session.channel.id) return;
    console.log(chalk.gray(`🔀 BotのVC移動に追従: ${session.channel.name} → ${channel.name}`));
    session.moveTo(channel);
    this.applyEmptyLeave(session);
  }

  private applyEmptyLeave(session: VoiceSession): void {
    const graceMs = this.config.emptyLeaveGraceMs;
    const decision = decideEmptyLeave(countHumans(session.channel.members.values()), graceMs);
    if (decision === 'stay') {
      session.cancelEmptyTimer();
    } else if (decision === 'leave-now') {
      void session.destroy('全員がVCから退出したため、終了しました');
    } else {
      session.startEmptyTimer(graceMs);
    }
  }

  /**
   * Now Playing のボタン
   */
  async handleButton(interaction: ButtonInteraction): Promise<void> {
    const parsed = parseCustomId(interaction.customId);
    if (!parsed) return;

    const deny = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral });
    const session = this.getSession();
    if (!session || session.id !== parsed.sessionId) {
      await deny('❌ この操作は終了しました。');
      return;
    }
    if (!(await isRegisteredUser(interaction.user.id))) {
      await deny('❌ このBotを使用する権限がありません。');
      return;
    }
    // 表示と保存は同じサーバーにいればよい。再生を変える操作は同じVCにいる人だけ
    const sameVoiceRequired = !SAME_GUILD_ACTIONS.includes(parsed.action);
    if (
      sameVoiceRequired &&
      !isInSessionChannel(session, interaction.guild, interaction.user.id)
    ) {
      await deny('❌ Botと同じVCに参加している必要があります。');
      return;
    }

    switch (parsed.action) {
      case 'previous':
        await interaction.deferUpdate();
        await session.previous();
        return;
      case 'queue':
        await interaction.reply({
          content: formatQueue(session.queue),
          flags: MessageFlags.Ephemeral,
          allowedMentions: { parse: [] },
        });
        return;
      case 'toggle':
        if (session.isPaused) session.resume();
        else session.pause();
        await interaction.deferUpdate();
        return;
      case 'skip':
        await interaction.deferUpdate();
        await session.engine.skip();
        return;
      case 'stop':
        await interaction.deferUpdate();
        await session.stop();
        return;
      case 'loop':
        await session.setLoop(nextLoopMode(session.queue.loop));
        await interaction.deferUpdate();
        return;
      case 'shuffle':
        await session.engine.shuffle();
        await interaction.deferUpdate();
        return;
      case 'save': {
        const track = session.queue.current;
        if (!track) {
          await deny('❌ 再生中の曲がありません。');
          return;
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await this.runHeavy(() =>
          saveTrack(track, interaction.user.id, (content) => interaction.editReply({ content }))
        );
        return;
      }
    }
  }

  /**
   * Bot終了時の後始末（再生・ダウンロードを止めてVCから出る）
   */
  async shutdown(): Promise<void> {
    clearInterval(this.cleanupTimer);
    abortActiveDownloads();
    const session = this.getSession();
    if (session) await session.destroy('Botを停止します', { silent: false }).catch(() => {});
  }
}

let manager: MusicManager | undefined;

export function getMusicManager(): MusicManager {
  manager ??= new MusicManager();
  return manager;
}
