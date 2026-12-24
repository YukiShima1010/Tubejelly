/**
 * 再生キュー（Discordに依存しない純粋なロジック）
 *
 * - tracks は再生済みを含む全トラック。番号は通し番号（1始まり）で扱う
 * - cursor: -1=未再生 / 0..n-1=再生中 / n(=tracks.length)=最後まで再生して終了
 * - 曲の進行は advance(reason) だけで行う（設計書 8.3）
 */

export type LoopMode = 'off' | 'queue' | 'track';

export type AdvanceReason = 'finished' | 'skipped' | 'failed' | 'removed' | 'jumped' | 'stopped';

export interface Track {
  /** キュー内で一意（予約枠の確定に使う） */
  id: string;
  status: 'resolving' | 'ready';
  /** 入力（表示・失敗時の通知用） */
  query: string;
  videoId?: string;
  title?: string;
  author?: string;
  /** 秒。不明な場合は0 */
  duration: number;
  thumbnail?: string;
  /** DiscordユーザーID */
  requestedBy: string;
  /** 自動再生で追加した曲 */
  auto?: boolean;
}

export interface AdvanceResult {
  /** 次に再生するトラック。終了時は undefined */
  track?: Track;
  ended: boolean;
  /** 連続失敗の上限に達して停止した */
  halted: boolean;
}

export interface QueueOptions {
  maxTracks: number;
  /** 再生済みの保持件数（loop=queue 以外で切り捨てる） */
  historyLimit?: number;
  /** テスト用に差し替え可能な乱数 */
  random?: () => number;
}

/** 連続失敗で停止する回数の上限 */
export const MAX_CONSECUTIVE_FAILURES = 3;

/** 「前へ」で前の曲ではなく今の曲の最初に戻る再生位置（秒） */
export const RESTART_THRESHOLD_SEC = 5;

/**
 * items[start..] を偏りなく並べ替える（Fisher-Yates）
 */
export function shuffleInPlace<T>(items: T[], start: number, random: () => number = Math.random): T[] {
  const from = Math.max(start, 0);
  for (let i = items.length - 1; i > from; i--) {
    const j = from + Math.floor(random() * (i - from + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export class MusicQueue {
  tracks: Track[] = [];
  cursor = -1;
  loop: LoopMode = 'off';
  consecutiveFailures = 0;

  private readonly maxTracks: number;
  private readonly historyLimit: number;
  private readonly random: () => number;

  constructor(options: QueueOptions) {
    this.maxTracks = options.maxTracks;
    this.historyLimit = options.historyLimit ?? 50;
    this.random = options.random ?? Math.random;
  }

  get size(): number {
    return this.tracks.length;
  }

  /** 再生中として指しているトラック（範囲外なら undefined） */
  get current(): Track | undefined {
    return this.cursor >= 0 && this.cursor < this.tracks.length ? this.tracks[this.cursor] : undefined;
  }

  indexOf(id: string): number {
    return this.tracks.findIndex((track) => track.id === id);
  }

  /**
   * トラックを追加する。上限を超える分は追加しない
   * @param where 'end'=末尾 / 'next'=再生中の次
   * @returns 実際に追加した件数と、先頭の追加位置（0始まり）
   */
  insert(tracks: Track[], where: 'end' | 'next'): { inserted: number; index: number } {
    const capacity = Math.max(this.maxTracks - this.tracks.length, 0);
    const accepted = tracks.slice(0, capacity);
    const index = where === 'end' ? this.tracks.length : Math.min(this.cursor + 1, this.tracks.length);
    this.tracks.splice(index, 0, ...accepted);
    return { inserted: accepted.length, index };
  }

  /**
   * 予約枠（resolving）を実体のトラックに置き換える。0件なら枠を外す
   */
  replace(
    id: string,
    tracks: Track[]
  ): { index: number; inserted: number; wasCurrent: boolean } | null {
    const index = this.indexOf(id);
    if (index === -1) return null;

    const capacity = Math.max(this.maxTracks - (this.tracks.length - 1), 0);
    const accepted = tracks.slice(0, capacity);
    const wasCurrent = index === this.cursor;
    this.tracks.splice(index, 1, ...accepted);
    if (index < this.cursor) {
      this.cursor += accepted.length - 1;
    }
    return { index, inserted: accepted.length, wasCurrent };
  }

  /**
   * 指定位置（0始まり）から再生を始める状態にする
   */
  beginAt(index: number): Track | undefined {
    if (index < 0 || index >= this.tracks.length) return undefined;
    this.cursor = index;
    return this.tracks[index];
  }

  /**
   * 次に再生されるトラック（先読み用）。ループ設定は反映するが、1曲ループは「次の曲」を返す
   */
  peekNext(): Track | undefined {
    const next = this.cursor + 1;
    if (next < this.tracks.length) return this.tracks[next];
    if (this.loop === 'queue' && this.tracks.length > 1) return this.tracks[0];
    return undefined;
  }

  /**
   * 曲を進める。理由によって遷移が変わる（設計書 8.3）
   */
  advance(reason: AdvanceReason): AdvanceResult {
    if (reason === 'stopped') {
      this.stop();
      return { ended: true, halted: false };
    }

    if (reason === 'failed') {
      this.consecutiveFailures++;
      const limit = Math.min(MAX_CONSECUTIVE_FAILURES, Math.max(this.tracks.length, 1));
      if (this.consecutiveFailures >= limit) {
        this.cursor = this.tracks.length;
        this.consecutiveFailures = 0;
        return { ended: true, halted: true };
      }
    }

    let next: number;
    if (reason === 'finished' && this.loop === 'track' && this.current) {
      next = this.cursor;
    } else {
      next = this.cursor + 1;
      if (next >= this.tracks.length) {
        if (this.loop === 'queue' && this.tracks.length > 0) {
          next = 0;
        } else {
          this.cursor = this.tracks.length;
          return { ended: true, halted: false };
        }
      }
    }

    this.cursor = next;
    this.trimHistory();
    return { track: this.current, ended: false, halted: false };
  }

  /**
   * 再生が始まったときに呼ぶ（連続失敗の回数を戻す）
   */
  markStarted(): void {
    this.consecutiveFailures = 0;
  }

  /**
   * 「前へ」で再生する位置（0始まり。設計 D-08）。キューが空なら null
   * - 最後まで再生して終了した後: 最後の曲
   * - 再生位置が RESTART_THRESHOLD_SEC 以上: 今の曲を最初から
   * - それ以外: 前の曲。先頭の曲なら、loop=queue のときは末尾の曲、そうでなければ今の曲を最初から
   */
  previousIndex(positionSec: number): number | null {
    if (this.tracks.length === 0) return null;
    if (this.cursor >= this.tracks.length) return this.tracks.length - 1;
    if (this.cursor < 0) return 0;
    if (positionSec >= RESTART_THRESHOLD_SEC) return this.cursor;
    if (this.cursor > 0) return this.cursor - 1;
    return this.loop === 'queue' ? this.tracks.length - 1 : this.cursor;
  }

  /**
   * 指定番号（1始まり）へ移動する準備をする。続けて advance('jumped') で再生する
   */
  jump(position: number): Track | null {
    const index = position - 1;
    if (!Number.isInteger(index) || index < 0 || index >= this.tracks.length) return null;
    this.cursor = index - 1;
    return this.tracks[index];
  }

  /**
   * 指定番号（1始まり）を削除する。再生中の曲なら、続けて advance('removed') で次へ進む
   */
  remove(position: number): { track: Track; wasCurrent: boolean } | null {
    const index = position - 1;
    if (!Number.isInteger(index) || index < 0 || index >= this.tracks.length) return null;

    const wasCurrent = index === this.cursor;
    const [track] = this.tracks.splice(index, 1);
    if (wasCurrent) {
      this.cursor = index - 1;
    } else if (index < this.cursor) {
      this.cursor--;
    }
    return { track, wasCurrent };
  }

  /**
   * 再生中の曲以外を削除する（再生済みも削除）
   */
  clear(): void {
    const current = this.current;
    if (current) {
      this.tracks = [current];
      this.cursor = 0;
    } else {
      this.tracks = [];
      this.cursor = -1;
    }
  }

  /**
   * キューを全消去する
   */
  stop(): void {
    this.tracks = [];
    this.cursor = -1;
    this.consecutiveFailures = 0;
  }

  setLoop(mode: LoopMode): void {
    this.loop = mode;
  }

  /**
   * シャッフルする
   * - loop=queue: 再生中の曲を除く全体を並べ替え、再生中の曲を先頭に移す
   * - それ以外: 再生中の曲より後ろ（未再生分）だけを並べ替える
   */
  shuffle(): void {
    const current = this.current;

    if (this.loop === 'queue') {
      const rest = current ? this.tracks.filter((track) => track !== current) : [...this.tracks];
      shuffleInPlace(rest, 0, this.random);
      this.tracks = current ? [current, ...rest] : rest;
      this.cursor = current ? 0 : -1;
      return;
    }

    const start = this.cursor < 0 ? 0 : this.cursor + 1;
    shuffleInPlace(this.tracks, start, this.random);
  }

  /**
   * 再生済みの古い曲を切り捨てる（曲が変わるときだけ呼ぶ）
   */
  private trimHistory(): void {
    if (this.loop === 'queue') return;
    const drop = this.cursor - this.historyLimit;
    if (drop > 0) {
      this.tracks.splice(0, drop);
      this.cursor -= drop;
    }
  }
}
