import { extractYouTubePlaylistId, extractYouTubeVideoId } from '../utils/download.js';

/**
 * `/play` の入力の分類結果
 */
export type ResolvedInput =
  | { kind: 'video'; videoId: string }
  | { kind: 'playlist'; playlistId: string }
  | { kind: 'search'; query: string }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'invalid'; reason: string };

const VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;

/** YouTube / YouTube Music のURL（プロトコル省略可） */
const YOUTUBE_URL_REGEX =
  /^(?:https?:\/\/)?(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)(?:[/?#]|$)/i;

/** プロトコルなしのドメイン風の文字列（例: open.spotify.com/track/xxx） */
const DOMAIN_LIKE_REGEX = /^[\w-]+(?:\.[\w-]+)+\/\S*$/;

export function isValidVideoId(value: string): boolean {
  return VIDEO_ID_REGEX.test(value);
}

/**
 * 入力を「動画URL / プレイリストURL / 検索語 / 非対応」に分類する（設計書 8.6）
 *
 * - `watch?v=…&list=…` は動画のみ（YouTube Musicの曲URLに付くラジオ全体をキューに入れないため）
 * - プレイリスト全体は `/playlist?list=…` を使う
 */
export function classifyInput(input: string): ResolvedInput {
  const trimmed = input.trim();
  if (!trimmed) {
    return { kind: 'invalid', reason: '曲名またはURLを指定してください。' };
  }

  if (YOUTUBE_URL_REGEX.test(trimmed)) {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    let isPlaylistPage: boolean;
    try {
      isPlaylistPage = new URL(withProtocol).pathname.toLowerCase().startsWith('/playlist');
    } catch {
      return { kind: 'invalid', reason: 'URLを解釈できませんでした。' };
    }

    const playlistId = extractYouTubePlaylistId(withProtocol);
    if (isPlaylistPage && playlistId) {
      return { kind: 'playlist', playlistId };
    }

    const videoId = extractYouTubeVideoId(withProtocol);
    if (videoId && isValidVideoId(videoId)) {
      return { kind: 'video', videoId };
    }

    if (playlistId) {
      // 動画IDが無く list= だけのURL（例: watch?list=…）
      return { kind: 'playlist', playlistId };
    }

    return { kind: 'invalid', reason: '動画またはプレイリストのURLを解釈できませんでした。' };
  }

  if (/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) || DOMAIN_LIKE_REGEX.test(trimmed) || /^spotify:/i.test(trimmed)) {
    return {
      kind: 'unsupported',
      reason: 'v1はYouTube / YouTube Musicのみ対応です。',
    };
  }

  return { kind: 'search', query: trimmed };
}
