import { normalizeYouTubePlaylistUrl, normalizeYouTubeVideoUrl } from './download.js';

/**
 * Discordのメッセージに貼られたURLからのダウンロード（判定は純粋関数）
 */

export interface PastedYouTube {
  /** プレイリストのURL（ある場合はこちらを優先する） */
  playlistUrl: string | null;
  videoUrl: string | null;
  /** 本文に「動画」を含む場合はMusicVideoとして保存する */
  isVideo: boolean;
}

const URL_REGEX = /https?:\/\/[^\s<>{}"']+/gi;

/**
 * 本文の中から最初のYouTubeのURL（動画またはプレイリスト）を探す。無ければ null
 */
export function findPastedYouTube(content: string): PastedYouTube | null {
  const isVideo = content.includes('動画');
  for (const url of content.match(URL_REGEX) ?? []) {
    const playlistUrl = normalizeYouTubePlaylistUrl(url);
    const videoUrl = normalizeYouTubeVideoUrl(url);
    if (playlistUrl || videoUrl) {
      return { playlistUrl, videoUrl, isVideo };
    }
  }
  return null;
}

/**
 * 真偽値の環境変数（"false" / "0" / "no" / "off" で無効。未設定なら既定値）
 */
export function parseBooleanEnv(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value.trim() === '') return defaultValue;
  return !['false', '0', 'no', 'off'].includes(value.trim().toLowerCase());
}
