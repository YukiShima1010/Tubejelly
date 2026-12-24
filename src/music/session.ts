import { randomBytes, randomUUID } from 'crypto';
import {
  AudioPlayerStatus,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionDisconnectReason,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
  type AudioPlayer,
  type AudioResource,
  type VoiceConnection,
} from '@discordjs/voice';
import { DiscordAPIError, RESTJSONErrorCodes, type Message, type SendableChannels, type VoiceBasedChannel } from 'discord.js';
import chalk from 'chalk';
import type { MusicConfig } from './config.js';
import { PlaybackEngine, type EngineHooks } from './engine.js';
import {
  checkRejection,
  fetchPlaylistInfo,
  fetchSearchInfo,
  toCacheMeta,
  type YtInfo,
} from './fetcher.js';
import { buildNowPlaying, formatClock } from './nowPlaying.js';
import { MusicQueue, shuffleInPlace, type LoopMode, type Track } from './queue.js';
import type { QueueState } from './queueState.js';
import { classifyInput, isValidVideoId } from './resolver.js';
import { createSourceFactory, type ActiveSource, type SourceOpener } from './source.js';

/**
 * 1つのVCに対する再生セッション（接続・プレイヤー・エンジン・Now Playing表示）
 */

const PROGRESS_UPDATE_MS = 30_000;
const REFRESH_DELAY_MS = 500;
const READY_TIMEOUT_MS = 30_000;
const MAX_REJOIN_ATTEMPTS = 3;

export interface SessionDeps {
  config: MusicConfig;
  opener: SourceOpener;
  /** 重い処理（先読み・/save）の排他 */
  runHeavy<T>(task: () => Promise<T>): Promise<T>;
  /** セッションが終了した */
  onDestroyed(session: VoiceSession): void;
  /** キューや再生位置が変わった（再起動後の復元のために保存する） */
  onStateChanged(session: VoiceSession): void;
}

export type AddResult =
  | {
      ok: true;
      kind: 'track' | 'playlist';
      /** 追加した曲数 */
      added: number;
      /** 除外した曲数（長さ超過・ライブなど） */
      skipped: number;
      title?: string;
      /** 通し番号（1始まり） */
      position: number;
      startsNow: boolean;
    }
  | { ok: false; message: string };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isUnknownMessage(error: unknown): boolean {
  return error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function trackFromInfo(info: YtInfo, requestedBy: string, query: string): Track {
  const meta = toCacheMeta(info);
  return {
    id: randomUUID().slice(0, 8),
    status: 'ready',
    query,
    videoId: info.id,
    title: meta.title,
    author: meta.uploader,
    duration: meta.duration,
    thumbnail: meta.thumbnail,
    requestedBy,
  };
}

/**
 * 自動再生の次の曲。キューに残っている曲（再生済みを含む）と、再生できない動画は選ばない
 */
export function pickRelated(entries: YtInfo[], played: Track[], maxDurationSec: number): YtInfo | undefined {
  const used = new Set(played.map((track) => track.videoId));
  return entries.find((entry) => !used.has(entry.id) && !checkRejection(entry, maxDurationSec));
}

export class VoiceSession {
  readonly id = randomBytes(3).toString('hex');
  readonly queue: MusicQueue;
  readonly engine: PlaybackEngine;

  private readonly player: AudioPlayer;
  private connection: VoiceConnection | undefined;
  private resource: AudioResource | undefined;
  private nowPlaying: Message | undefined;
  /** Now Playing に表示している曲（終了表示に使う。/stop でキューが空になっても残す） */
  private shownTrack: Track | undefined;
  /** 今の曲の再生を始めた位置（秒。/seek と復元） */
  private startSec = 0;
  private paused = false;
  private fromCache = false;
  private currentCompleted = false;
  private autoplay = false;
  /** 再生が始まったら一時停止する曲のID（一時停止中に再起動した場合の復元） */
  private pauseOnStart: string | undefined;
  private destroyed = false;

  private progressTimer: NodeJS.Timeout | undefined;
  private refreshTimer: NodeJS.Timeout | undefined;
  private idleTimer: NodeJS.Timeout | undefined;
  private emptyTimer: NodeJS.Timeout | undefined;
  private readonly prefetching = new Set<string>();

  constructor(
    private currentChannel: VoiceBasedChannel,
    private textChannel: SendableChannels,
    private readonly deps: SessionDeps
  ) {
    this.queue = new MusicQueue({ maxTracks: deps.config.queueMax });

    this.player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
    this.player.on('stateChange', (oldState, newState) => {
      if (newState.status === AudioPlayerStatus.Idle && oldState.status !== AudioPlayerStatus.Idle) {
        void this.engine.handleIdle();
      }
    });
    this.player.on('error', (error) => {
      console.error(chalk.red('❌ 再生エラー:'), error.message);
      this.engine.recordPlaybackError(error);
    });

    const openSource = createSourceFactory(deps.opener);
    const hooks: EngineHooks = {
      openSource: (track, options) => openSource(track, options),
      startPlayback: (source, track) => this.startPlayback(source, track),
      stopPlayback: () => this.player.stop(true),
      isPlayerIdle: () => this.player.state.status === AudioPlayerStatus.Idle,
      onTrackStarted: (track, source) => this.onTrackStarted(track, source),
      onSkipped: (track, reason) => this.onSkipped(track, reason),
      onEnded: (info) => this.onEnded(info),
      onQueueChanged: () => this.onQueueChanged(),
    };
    this.engine = new PlaybackEngine(this.queue, hooks);
  }

  /** Botが今いるVC（管理者に移動されると変わる） */
  get channel(): VoiceBasedChannel {
    return this.currentChannel;
  }

  get isDestroyed(): boolean {
    return this.destroyed;
  }

  /**
   * 待機中（再生・読み込み中の曲も、取得中の予約枠もない）。別のVCからの /play で移動してよい
   */
  get isIdle(): boolean {
    return !this.engine.isActive && !this.queue.tracks.some((track) => track.status === 'resolving');
  }

  /** 今の曲の再生位置（秒） */
  get positionSec(): number {
    return this.startSec + Math.floor((this.resource?.playbackDuration ?? 0) / 1000);
  }

  /** 現在・次に再生する動画ID（キャッシュの掃除から守る） */
  protectedIds(): string[] {
    const ids = [this.queue.current?.videoId, this.queue.peekNext()?.videoId];
    return ids.filter((id): id is string => Boolean(id));
  }

  // --- 接続 -------------------------------------------------------------------

  async connect(): Promise<void> {
    const connection = joinVoiceChannel({
      channelId: this.channel.id,
      guildId: this.channel.guild.id,
      adapterCreator: this.channel.guild.voiceAdapterCreator,
      selfDeaf: true,
    });
    this.connection = connection;

    connection.on(VoiceConnectionStatus.Disconnected, (_old, newState) => {
      void this.handleDisconnected(connection, newState);
    });
    connection.on('error', (error) => {
      console.error(chalk.red('❌ VC接続エラー:'), error.message);
    });
    connection.on(VoiceConnectionStatus.Destroyed, () => {
      if (!this.destroyed) void this.destroy('VCとの接続が終了しました');
    });

    try {
      await entersState(connection, VoiceConnectionStatus.Ready, READY_TIMEOUT_MS);
    } catch {
      this.destroyQuiet();
      throw new Error('VCへの接続に失敗しました（権限と、BotがVCに入れる状態か確認してください）');
    }
    connection.subscribe(this.player);
    this.progressTimer = setInterval(() => {
      this.scheduleRefresh();
      this.deps.onStateChanged(this);
    }, PROGRESS_UPDATE_MS);
    this.progressTimer.unref();
    this.armIdleTimer();
  }

  /**
   * Botが別のVCへ移動されたときに追従する（再生は続ける）
   * 音声の接続先は @discordjs/voice が自分で切り替えるので、ここでは操作できるVCと人数の判定先だけを変える
   */
  moveTo(channel: VoiceBasedChannel): void {
    this.currentChannel = channel;
    // 元のVCで始まった無人タイマーは引き継がない
    this.cancelEmptyTimer();
  }

  /**
   * 切断時の復旧（設計書 6.9）
   * - 4014（VCから移動・キックされた）: 5秒以内に再接続が始まれば移動、そうでなければ終了
   * - それ以外: 最大3回まで再接続を試みる
   */
  private async handleDisconnected(
    connection: VoiceConnection,
    state: { reason: VoiceConnectionDisconnectReason; closeCode?: number }
  ): Promise<void> {
    if (this.destroyed) return;
    if (state.reason === VoiceConnectionDisconnectReason.WebSocketClose && state.closeCode === 4014) {
      try {
        await entersState(connection, VoiceConnectionStatus.Connecting, 5_000);
      } catch {
        await this.destroy('VCから切断されました');
      }
      return;
    }

    if (connection.rejoinAttempts < MAX_REJOIN_ATTEMPTS) {
      await sleep((connection.rejoinAttempts + 1) * 5_000);
      // 待つ間に、VCの移動などで接続が進んでいたら邪魔しない
      if (this.destroyed || connection.state.status !== VoiceConnectionStatus.Disconnected) return;
      // 接続先は joinConfig にあり、移動の通知を受けたライブラリが更新している
      connection.rejoin();
      return;
    }
    await this.destroy('VCへの再接続に失敗したため終了しました');
  }

  /**
   * セッションを終了してVCから出る
   */
  async destroy(reason?: string, options: { silent?: boolean } = {}): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;

    clearInterval(this.progressTimer);
    clearTimeout(this.refreshTimer);
    clearTimeout(this.idleTimer);
    clearTimeout(this.emptyTimer);

    this.engine.dispose();
    this.player.stop(true);
    try {
      this.connection?.destroy();
    } catch {
      // すでに破棄済み
    }

    const last = this.nowPlaying;
    this.nowPlaying = undefined;
    const track = this.shownTrack ?? this.queue.current;
    if (last && track) {
      await last.edit(this.render('ended', reason ?? '終了', track)).catch(() => {});
    }
    if (reason && !options.silent) {
      await this.notify(`👋 ${reason}`);
    }
    this.deps.onDestroyed(this);
  }

  /** 通知なしで後始末だけ行う（接続に失敗したとき） */
  private destroyQuiet(): void {
    void this.destroy(undefined, { silent: true });
  }

  // --- VC内の人数による自動退出 ------------------------------------------------

  cancelEmptyTimer(): void {
    clearTimeout(this.emptyTimer);
    this.emptyTimer = undefined;
  }

  startEmptyTimer(graceMs: number): void {
    if (this.emptyTimer) return;
    this.emptyTimer = setTimeout(() => {
      void this.destroy('全員がVCから退出したため、終了しました');
    }, graceMs);
    this.emptyTimer.unref();
  }

  // --- 操作（コマンド・ボタンから） -------------------------------------------

  setTextChannel(channel: SendableChannels): void {
    this.textChannel = channel;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  pause(): boolean {
    if (this.player.state.status === AudioPlayerStatus.Idle) return false;
    const ok = this.player.pause(true);
    if (ok) {
      this.paused = true;
      this.scheduleRefresh();
      this.deps.onStateChanged(this);
    }
    return ok;
  }

  resume(): boolean {
    if (!this.paused) return false;
    const ok = this.player.unpause();
    if (ok) {
      this.paused = false;
      this.scheduleRefresh();
      this.deps.onStateChanged(this);
    }
    return ok;
  }

  async stop(): Promise<void> {
    this.paused = false;
    await this.engine.stop();
  }

  async setLoop(mode: LoopMode): Promise<void> {
    await this.engine.setLoop(mode);
  }

  /**
   * 再生中の曲の指定位置へ移動する（一時停止中なら再開する）
   * @returns 移動できない理由。成功なら null
   */
  async seek(seconds: number): Promise<string | null> {
    const track = this.queue.current;
    if (!track || !this.engine.source) return '再生中の曲がありません。';
    if (!this.currentCompleted) {
      return 'この曲はまだダウンロード中です。少し待ってからやり直してください。';
    }
    if (track.duration > 0 && seconds >= track.duration) {
      return `曲の長さ（${formatClock(track.duration)}）より前の位置を指定してください。`;
    }
    return (await this.engine.seek(seconds)) ? null : '再生中の曲がありません。';
  }

  setAutoplay(enabled: boolean): void {
    this.autoplay = enabled;
    this.onQueueChanged();
  }

  // --- 再起動後の復元 -----------------------------------------------------------

  /** 保存する状態。再生していなければ null */
  toState(): QueueState | null {
    const current = this.queue.current;
    if (this.destroyed || !this.engine.isActive || current?.status !== 'ready') return null;
    const tracks = this.queue.tracks.filter((track) => track.status === 'ready');
    return {
      savedAt: Date.now(),
      guildId: this.channel.guild.id,
      voiceChannelId: this.channel.id,
      textChannelId: this.textChannel.id,
      loop: this.queue.loop,
      autoplay: this.autoplay,
      paused: this.paused,
      cursor: tracks.indexOf(current),
      // 読み込み中は、前の曲の位置が残っている
      positionSec: this.engine.source ? this.positionSec : 0,
      tracks,
    };
  }

  /** 保存した状態から再生を続ける。すでに曲が追加されていれば何もしない */
  async restore(state: QueueState): Promise<boolean> {
    const { id, duration } = state.tracks[state.cursor];
    const startSec = duration > 0 && state.positionSec >= duration ? 0 : state.positionSec;
    // 読み込みが先に終わっても間に合うよう、再生を始める前に入れておく
    this.pauseOnStart = state.paused ? id : undefined;
    if (!(await this.engine.restore(state.tracks, state.cursor, startSec))) return false;
    this.autoplay = state.autoplay;
    await this.setLoop(state.loop);
    await this.notify(`🔄 再起動前の続きから再生します（${this.queue.size}曲）`);
    return true;
  }

  /**
   * 前の曲へ（再生位置が5秒以上なら今の曲を最初から。D-08）
   */
  previous(): Promise<Track | null> {
    return this.engine.previous(this.positionSec);
  }

  /**
   * 入力（URL・プレイリスト・検索語）をキューに追加する
   * 順序はコマンドの実行順に固定し（予約枠）、取得は後から行う
   */
  async addInput(input: string, userId: string, where: 'end' | 'next', shuffle: boolean): Promise<AddResult> {
    const resolved = classifyInput(input);
    if (resolved.kind === 'unsupported' || resolved.kind === 'invalid') {
      return { ok: false, message: resolved.reason };
    }

    this.clearIdleTimer();
    const placeholder: Track = {
      id: randomUUID().slice(0, 8),
      status: 'resolving',
      query: input,
      duration: 0,
      requestedBy: userId,
    };
    const reserved = await this.engine.reserve(placeholder, where);
    if (reserved.inserted === 0) {
      this.armIdleTimerIfIdle();
      return { ok: false, message: `キューがいっぱいです（最大${this.deps.config.queueMax}曲）` };
    }

    const fail = async (message: string): Promise<AddResult> => {
      await this.engine.resolveTrack(placeholder.id, []);
      this.armIdleTimerIfIdle();
      return { ok: false, message };
    };

    try {
      if (resolved.kind === 'playlist') {
        const entries = await fetchPlaylistInfo(resolved.playlistId, this.deps.config.playlistMax);
        const max = this.deps.config.maxDurationSec;
        const accepted = entries.filter((entry) => !checkRejection(entry, max));
        if (accepted.length === 0) return await fail('再生できる曲がプレイリストにありませんでした');
        if (shuffle) shuffleInPlace(accepted, 0);

        const tracks = accepted.map((entry) => trackFromInfo(entry, userId, input));
        const result = await this.engine.resolveTrack(placeholder.id, tracks);
        return {
          ok: true,
          kind: 'playlist',
          added: result?.inserted ?? 0,
          skipped: entries.length - (result?.inserted ?? 0),
          position: (result?.index ?? 0) + 1,
          startsNow: this.queue.current?.id === tracks[0]?.id,
        };
      }

      const info =
        resolved.kind === 'video'
          ? await this.deps.opener.describe(resolved.videoId)
          : await fetchSearchInfo(resolved.query);
      if (!isValidVideoId(info.id)) return await fail('動画が見つかりませんでした');
      const rejection = checkRejection(info, this.deps.config.maxDurationSec);
      if (rejection) return await fail(rejection);

      const track = trackFromInfo(info, userId, input);
      const result = await this.engine.resolveTrack(placeholder.id, [track]);
      if (!result || result.inserted === 0) return { ok: false, message: 'キューに追加できませんでした' };
      return {
        ok: true,
        kind: 'track',
        added: 1,
        skipped: 0,
        title: track.title,
        position: result.index + 1,
        startsNow: this.queue.current?.id === track.id,
      };
    } catch (error) {
      return await fail(errorMessage(error));
    }
  }

  // --- エンジンからのフック ----------------------------------------------------

  private startPlayback(source: ActiveSource, track: Track): void {
    this.paused = false;
    this.currentCompleted = source.fromCache;
    this.fromCache = source.fromCache;
    this.startSec = source.startSec;
    const resource = createAudioResource(source.stream, { inputType: StreamType.OggOpus });
    this.resource = resource;
    this.player.play(resource);
    const pauseNow = this.pauseOnStart === track.id;
    this.pauseOnStart = undefined;
    if (pauseNow) {
      // 一時停止は、音声が流れ始めてからでないと効かない
      void entersState(this.player, AudioPlayerStatus.Playing, READY_TIMEOUT_MS).then(
        () => {
          if (this.resource === resource) this.pause();
        },
        () => {}
      );
    }
    void source.completion.then(() => {
      if (this.engine.source === source) {
        this.currentCompleted = true;
        this.schedulePrefetch();
      }
    });
  }

  private onTrackStarted(track: Track, _source: ActiveSource): void {
    this.clearIdleTimer();
    const previous = this.nowPlaying;
    this.nowPlaying = undefined;
    this.shownTrack = track;
    previous?.delete().catch(() => {});
    this.postNowPlaying(track);
    this.schedulePrefetch();
  }

  private onSkipped(track: Track, reason: string): void {
    const name = track.title ?? track.query;
    void this.notify(`⚠️ 再生できないためスキップしました: **${name}**\n理由: ${reason}`);
  }

  private onEnded(info: { halted: boolean; stopped: boolean }): void {
    this.paused = false;
    this.resource = undefined;
    this.startSec = 0;
    const message = this.nowPlaying;
    this.nowPlaying = undefined;
    const shown = this.shownTrack;
    if (message && shown) {
      const reason = info.stopped ? '停止しました' : info.halted ? '連続して失敗したため停止しました' : '再生終了';
      void message.edit(this.render('ended', reason, shown)).catch(() => {});
    }
    if (info.halted) {
      void this.notify('⛔ 続けて再生に失敗したため、再生を停止しました。');
    }
    this.armIdleTimer();
    if (this.autoplay && !info.halted && !info.stopped) void this.continueAutoplay();
  }

  private onQueueChanged(): void {
    this.scheduleRefresh();
    this.schedulePrefetch();
    this.deps.onStateChanged(this);
  }

  /**
   * 自動再生: 最後の曲の関連動画を1曲追加して、再生を続ける
   */
  private async continueAutoplay(): Promise<void> {
    const last = this.queue.tracks.at(-1);
    if (!last?.videoId) return;
    let entries: YtInfo[];
    try {
      entries = await this.deps.opener.related(last.videoId);
    } catch (error) {
      if (!this.destroyed) await this.notify(`⚠️ 自動再生の曲を取得できませんでした: ${errorMessage(error)}`);
      return;
    }
    // 取得中に、退出・停止・曲の追加・設定の変更があれば追加しない
    if (this.destroyed || !this.autoplay || !this.isIdle || this.queue.tracks.at(-1) !== last) return;

    const next = pickRelated(entries, this.queue.tracks, this.deps.config.maxDurationSec);
    if (!next) {
      await this.notify('⚠️ 自動再生できる関連の曲が見つかりませんでした。');
      return;
    }
    const track = { ...trackFromInfo(next, last.requestedBy, last.query), auto: true };
    if (!(await this.engine.append(track))) {
      await this.notify('⚠️ キューがいっぱいのため、自動再生を続けられませんでした。');
    }
  }

  // --- Now Playing -----------------------------------------------------------

  private render(status: 'playing' | 'paused' | 'ended', endedReason: string | undefined, track: Track) {
    const next = this.queue.peekNext();
    return buildNowPlaying({
      sessionId: this.id,
      track,
      status,
      endedReason,
      positionSec: this.positionSec,
      loop: this.queue.loop,
      queueIndex: Math.max(this.queue.cursor, 0) + 1,
      queueSize: this.queue.size,
      nextTitle: next ? (next.title ?? next.query) : undefined,
      fromCache: this.fromCache,
      autoplay: this.autoplay,
    });
  }

  /**
   * 現在の再生状況の表示（/nowplaying 用）。再生中の曲がなければ null
   */
  snapshot(): ReturnType<VoiceSession['render']> | null {
    const track = this.queue.current;
    if (!track || !this.engine.isActive) return null;
    return this.render(this.paused ? 'paused' : 'playing', undefined, track);
  }

  private postNowPlaying(track: Track): void {
    void this.textChannel
      .send(this.render(this.paused ? 'paused' : 'playing', undefined, track))
      .then((message) => {
        if (this.destroyed || this.queue.current?.id !== track.id) {
          message.delete().catch(() => {});
          return;
        }
        this.nowPlaying = message;
      })
      .catch((error) => {
        console.warn(chalk.yellow('⚠️ Now Playingの送信に失敗:'), errorMessage(error));
      });
  }

  private scheduleRefresh(): void {
    if (this.destroyed || this.refreshTimer) return;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      const message = this.nowPlaying;
      const track = this.queue.current;
      if (!message || !track || !this.engine.isActive) return;
      message.edit(this.render(this.paused ? 'paused' : 'playing', undefined, track)).catch((error) => {
        // 手動で削除されていたら送り直す（設計書10.3）。それ以外の失敗は次の更新に任せる
        if (isUnknownMessage(error) && this.nowPlaying === message) {
          this.nowPlaying = undefined;
          this.postNowPlaying(track);
        }
      });
    }, REFRESH_DELAY_MS);
    this.refreshTimer.unref();
  }

  private async notify(content: string): Promise<void> {
    try {
      await this.textChannel.send({ content, allowedMentions: { parse: [] } });
    } catch (error) {
      console.warn(chalk.yellow('⚠️ 通知の送信に失敗:'), errorMessage(error));
    }
  }

  // --- 先読み ----------------------------------------------------------------

  /**
   * 次の1曲だけを先読みする。再生中の曲のダウンロードが終わってから始める
   */
  private schedulePrefetch(): void {
    if (this.destroyed || !this.currentCompleted) return;
    const next = this.queue.peekNext();
    const videoId = next?.videoId;
    if (!next || next.status !== 'ready' || !videoId) return;
    if (videoId === this.queue.current?.videoId || this.prefetching.has(videoId)) return;

    this.prefetching.add(videoId);
    void this.deps
      .runHeavy(() => this.deps.opener.prefetch(videoId))
      .catch((error) => {
        console.warn(chalk.yellow(`⚠️ 先読みに失敗: ${videoId}`), errorMessage(error));
      })
      .finally(() => {
        this.prefetching.delete(videoId);
      });
  }

  // --- 無操作での退出 -----------------------------------------------------------

  private clearIdleTimer(): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
  }

  private armIdleTimerIfIdle(): void {
    if (!this.engine.isActive) this.armIdleTimer();
  }

  private armIdleTimer(): void {
    if (this.destroyed) return;
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      if (!this.engine.isActive) {
        void this.destroy('しばらく再生がなかったため、VCから退出しました');
      }
    }, this.deps.config.idleLeaveMs);
    this.idleTimer.unref();
  }
}
