import type { ActiveSource, OpenOptions } from './source.js';
import type { AdvanceReason, LoopMode, MusicQueue, Track } from './queue.js';

/**
 * 再生のイベントモデル（設計書 6.8）
 *
 * - 曲の進行は advanceAndBegin の1か所だけで行う。skip などの手動操作は、その場で進めたうえで、
 *   自分が止めたプレイヤーのIdleイベントを1回だけ無視する（ignoreIdle）。
 *   これで手動の進行とIdleの進行が重なって2曲飛ぶことを防ぐ
 * - 操作はすべて run() で直列化する
 * - 曲の読み込み（ダウンロード待ちなど）は直列化の外で行い、トークンで取り消せる
 */

export interface EngineHooks {
  openSource(track: Track, options: OpenOptions): Promise<ActiveSource>;
  /** ソースの再生を始める（プレイヤーはIdleであること） */
  startPlayback(source: ActiveSource, track: Track): void;
  /** プレイヤーを止める。Idleイベントが発生する（handleIdle が呼ばれる）場合は true */
  stopPlayback(): boolean;
  isPlayerIdle(): boolean;
  /** 曲の再生が始まった */
  onTrackStarted(track: Track, source: ActiveSource): void;
  /** 再生できずにスキップした */
  onSkipped(track: Track, reason: string): void;
  /** 再生が終わった（キューの最後まで再生した・停止・連続失敗） */
  onEnded(info: { halted: boolean; stopped: boolean }): void;
  /** キューや再生状態が変わった（表示の更新・先読みの再計算） */
  onQueueChanged(): void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class PlaybackEngine {
  private chain: Promise<unknown> = Promise.resolve();
  /** 手動操作で止めたプレイヤーのIdleイベントのうち、まだ無視していない数 */
  private ignoreIdle = 0;
  private active = false;
  private token = 0;
  private waitingFor: string | undefined;
  private currentSource: ActiveSource | undefined;
  private playbackError: Error | undefined;
  private retriedTrackId: string | undefined;
  private disposed = false;

  constructor(
    readonly queue: MusicQueue,
    private readonly hooks: EngineHooks
  ) {}

  /** 再生中、または曲の読み込み中 */
  get isActive(): boolean {
    return this.active;
  }

  get source(): ActiveSource | undefined {
    return this.currentSource;
  }

  /**
   * 操作を直列化して実行する
   */
  run<T>(task: () => T | Promise<T>): Promise<T> {
    const next = this.chain.then(task, task);
    this.chain = next.catch(() => undefined);
    return next;
  }

  // --- 追加・確定 -------------------------------------------------------------

  /**
   * 解決前の予約枠を、キューに入れる（追加の順序をコマンドの実行順に固定する）
   */
  reserve(draft: Track, where: 'end' | 'next'): Promise<{ inserted: number; index: number }> {
    return this.run(() => {
      const result = this.queue.insert([draft], where);
      if (result.inserted > 0) this.hooks.onQueueChanged();
      return result;
    });
  }

  /**
   * 確定済みの曲を末尾に追加し、必要なら再生を始める。キューがいっぱいなら false
   */
  append(track: Track): Promise<boolean> {
    return this.run(() => {
      if (this.queue.insert([track], 'end').inserted === 0) return false;
      this.kick();
      this.hooks.onQueueChanged();
      return true;
    });
  }

  /**
   * 予約枠を実体のトラックに置き換える（0件なら枠を外す）。必要なら再生を始める
   */
  resolveTrack(id: string, tracks: Track[]): Promise<{ index: number; inserted: number } | null> {
    return this.run(() => {
      const result = this.queue.replace(id, tracks);
      if (!result) return null;

      if (result.wasCurrent && this.waitingFor === id) {
        this.waitingFor = undefined;
        if (result.inserted > 0) {
          this.beginLoad();
        } else {
          this.queue.cursor = result.index - 1;
          this.advanceAndBegin('skipped');
        }
      } else {
        this.kick();
      }
      this.hooks.onQueueChanged();
      return { index: result.index, inserted: result.inserted };
    });
  }

  // --- 手動操作 ---------------------------------------------------------------

  skip(): Promise<void> {
    return this.run(() => this.interrupt('skipped'));
  }

  jump(position: number): Promise<Track | null> {
    return this.run(() => {
      const target = this.queue.jump(position);
      if (!target) return null;
      this.interrupt('jumped');
      return target;
    });
  }

  /**
   * 前の曲へ（または今の曲を最初から。D-08）。キューの終了後なら最後の曲を再生する
   * @param positionSec 今の曲の再生位置（秒）
   */
  previous(positionSec: number): Promise<Track | null> {
    return this.run(() => {
      const index = this.queue.previousIndex(positionSec);
      if (index === null) return null;
      const target = this.queue.jump(index + 1);
      if (!target) return null;
      this.interrupt('jumped');
      return target;
    });
  }

  remove(position: number): Promise<Track | null> {
    return this.run(() => {
      const removed = this.queue.remove(position);
      if (!removed) return null;
      if (removed.wasCurrent && this.active) {
        this.interrupt('removed');
      } else {
        this.hooks.onQueueChanged();
      }
      return removed.track;
    });
  }

  clear(): Promise<void> {
    return this.run(() => {
      this.queue.clear();
      this.hooks.onQueueChanged();
    });
  }

  shuffle(): Promise<void> {
    return this.run(() => {
      this.queue.shuffle();
      this.hooks.onQueueChanged();
    });
  }

  setLoop(mode: LoopMode): Promise<void> {
    return this.run(() => {
      this.queue.setLoop(mode);
      this.hooks.onQueueChanged();
    });
  }

  /**
   * 再生中の曲を、指定した位置（秒）から再生し直す。曲の再生が始まっていなければ false
   */
  seek(startSec: number): Promise<boolean> {
    return this.run(() => {
      const track = this.queue.current;
      if (!this.active || !this.currentSource || !track) return false;
      this.halt();
      this.beginLoad({ startSec, announce: false });
      return true;
    });
  }

  /**
   * 保存しておいたキューを、途中から再生する（再起動後の復元）。すでに曲があれば何もしない
   */
  restore(tracks: Track[], cursor: number, startSec: number): Promise<boolean> {
    return this.run(() => {
      if (this.disposed || this.active || this.queue.size > 0) return false;
      this.queue.insert(tracks, 'end');
      if (!this.queue.beginAt(cursor)) {
        this.queue.stop();
        return false;
      }
      this.beginLoad({ startSec });
      this.hooks.onQueueChanged();
      return true;
    });
  }

  /**
   * 再生を止めてキューを全消去する
   */
  stop(): Promise<void> {
    return this.run(() => {
      this.queue.stop();
      if (!this.active && !this.currentSource) {
        this.hooks.onQueueChanged();
        return;
      }
      this.interrupt('stopped');
    });
  }

  /**
   * 退出・破棄のときの後始末（再生中のソースを止める）
   */
  dispose(): void {
    this.disposed = true;
    this.token++;
    this.active = false;
    this.waitingFor = undefined;
    this.disposeSource();
  }

  // --- プレイヤーからのイベント -----------------------------------------------

  /**
   * プレイヤーが Idle になった（曲の自然終了、または再生エラー）
   */
  handleIdle(): Promise<void> {
    return this.run(() => {
      if (this.ignoreIdle > 0) {
        // 手動操作（skipなど）が自分で止めた分。すでに進めてある
        this.ignoreIdle--;
        return;
      }
      if (this.disposed || !this.active) return;
      const source = this.currentSource;
      if (!source) return;

      const track = this.queue.current;
      const error = this.playbackError ?? source.failure();
      this.playbackError = undefined;

      let reason: AdvanceReason = 'finished';
      if (error) {
        // 追いかけ読み中の巻き戻りは、完了待ちで1回だけやり直す
        if (source.rewound() && track && this.retriedTrackId !== track.id) {
          this.retriedTrackId = track.id;
          this.disposeSource();
          // 途中からの再生は完成したファイルを使うので、巻き戻りは先頭からの再生でだけ起きる
          this.beginLoad({ forceWait: true });
          return;
        }
        if (track) this.hooks.onSkipped(track, error.message);
        reason = 'failed';
      }

      this.disposeSource();
      this.advanceAndBegin(reason);
    });
  }

  /**
   * プレイヤーの再生エラー。続くIdleで、失敗として次へ進む
   */
  recordPlaybackError(error: Error): void {
    this.playbackError = error;
  }

  // --- 内部（run の中で呼ぶ） -------------------------------------------------

  /**
   * 何も再生していないときに、再生を始める
   */
  private kick(): void {
    if (this.active || this.disposed) return;
    const index = this.queue.cursor < 0 ? 0 : this.queue.cursor;
    const track = this.queue.tracks[index];
    if (!track || track.status === 'resolving') return;
    this.queue.beginAt(index);
    this.beginLoad();
  }

  /**
   * 手動操作による中断。再生中ならプレイヤーを止め（そのIdleは無視する）、その場で次へ進める。
   * 読み込み中の曲があれば取り消す
   */
  private interrupt(reason: AdvanceReason): void {
    this.halt();
    this.advanceAndBegin(reason);
  }

  /** 再生と読み込みを止める（曲は進めない） */
  private halt(): void {
    if (!this.hooks.isPlayerIdle() && this.hooks.stopPlayback()) {
      this.ignoreIdle++;
    }
    this.token++;
    this.waitingFor = undefined;
    this.playbackError = undefined;
    this.disposeSource();
  }

  private advanceAndBegin(reason: AdvanceReason): void {
    const result = this.queue.advance(reason);
    if (result.ended) {
      this.finishQueue(result.halted, reason === 'stopped');
      return;
    }
    this.beginLoad();
  }

  private finishQueue(halted: boolean, stopped: boolean): void {
    this.active = false;
    this.waitingFor = undefined;
    this.disposeSource();
    this.hooks.onEnded({ halted, stopped });
    this.hooks.onQueueChanged();
  }

  /**
   * 現在のトラックの読み込みを始める。読み込み中は直列化を止めない（スキップなどで取り消せる）
   * @param options.announce 曲の開始として知らせる（同じ曲の途中への移動では知らせない）
   */
  private beginLoad(options: Partial<OpenOptions> & { announce?: boolean } = {}): void {
    const { forceWait = false, startSec = 0, announce = true } = options;
    const track = this.queue.current;
    if (!track) {
      this.finishQueue(false, false);
      return;
    }

    this.active = true;
    if (track.status === 'resolving') {
      this.waitingFor = track.id;
      this.hooks.onQueueChanged();
      return;
    }
    this.waitingFor = undefined;
    if (this.retriedTrackId && this.retriedTrackId !== track.id) {
      this.retriedTrackId = undefined;
    }

    const token = ++this.token;
    this.hooks.openSource(track, { forceWait, startSec }).then(
      (source) => void this.run(() => this.onLoaded(token, track, source, announce)),
      (error) => void this.run(() => this.onLoadFailed(token, track, error))
    );
  }

  private onLoaded(token: number, track: Track, source: ActiveSource, announce: boolean): void {
    if (token !== this.token || this.disposed) {
      source.dispose();
      return;
    }
    this.currentSource = source;
    this.playbackError = undefined;
    this.hooks.startPlayback(source, track);
    this.queue.markStarted();
    if (announce) this.hooks.onTrackStarted(track, source);
    this.hooks.onQueueChanged();
  }

  private onLoadFailed(token: number, track: Track, error: unknown): void {
    if (token !== this.token || this.disposed) return;
    this.hooks.onSkipped(track, errorMessage(error));
    this.advanceAndBegin('failed');
  }

  private disposeSource(): void {
    const source = this.currentSource;
    this.currentSource = undefined;
    source?.dispose();
  }
}
