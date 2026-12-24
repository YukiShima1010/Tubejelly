import type { YtInfo } from './fetcher.js';

/**
 * 追加時に取得したyt-dlpのメタ情報を、再生時のダウンロードで使い回すための一時保管（設計書 6.3）
 *
 * - 含まれる音声のURLには数時間の期限があるため、古いものは使わない（使えない場合もyt-dlpが取り直す）
 * - 署名付きのURLを含むので、ファイルには書かずメモリにだけ持つ
 */

export const INFO_TTL_MS = 2 * 60 * 60 * 1000;
export const INFO_MAX_ENTRIES = 20;

/** 大きいわりにダウンロードで使わない項目 */
const UNUSED_KEYS = ['automatic_captions', 'subtitles', 'heatmap', 'thumbnails', 'requested_subtitles'];

export class InfoStore {
  private readonly entries = new Map<string, { json: string; at: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  get size(): number {
    return this.entries.size;
  }

  /** 保管する。フォーマット一覧の無い情報（検索・プレイリストの一覧）は使い回せないので無視する */
  put(info: YtInfo): void {
    const formats = (info as { formats?: unknown }).formats;
    if (!Array.isArray(formats) || formats.length === 0) return;

    const slim: Record<string, unknown> = { ...info };
    for (const key of UNUSED_KEYS) delete slim[key];
    this.entries.delete(info.id);
    this.entries.set(info.id, { json: toAsciiJson(slim), at: this.now() });

    for (const [id, entry] of this.entries) {
      if (this.entries.size <= INFO_MAX_ENTRIES && !this.isExpired(entry)) break;
      this.entries.delete(id);
    }
  }

  /** 取り出す（1回のダウンロードで使い切る）。無い・期限切れなら undefined */
  take(videoId: string): string | undefined {
    const entry = this.entries.get(videoId);
    this.entries.delete(videoId);
    return entry && !this.isExpired(entry) ? entry.json : undefined;
  }

  private isExpired(entry: { at: number }): boolean {
    return this.now() - entry.at > INFO_TTL_MS;
  }
}

/** yt-dlpは標準入力をロケールの文字コードで読むため、ASCIIだけのJSONにする */
function toAsciiJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[\u0080-\uffff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}
