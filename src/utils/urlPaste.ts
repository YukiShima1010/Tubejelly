import { classifyYouTubeUrl } from './download.js';

/**
 * Discordのメッセージに貼られたURLからのダウンロード（判定は純粋関数）
 */

export interface PastedYouTube {
  /** プレイリストのURL。videoUrl とはどちらか一方だけが入る（`watch?v=…&list=…` は動画） */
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
    const target = classifyYouTubeUrl(url);
    if (target) {
      return {
        playlistUrl: target.kind === 'playlist' ? target.url : null,
        videoUrl: target.kind === 'video' ? target.url : null,
        isVideo,
      };
    }
  }
  return null;
}

/**
 * 通常のメッセージ（URLの貼り付け・連携コード）を処理するか。
 * サーバーでの会話を保存の指示とみなさないよう、BotとのDMだけを受け付ける（I-23）
 */
export function shouldHandleMessage(message: { isBot: boolean; inDM: boolean }): boolean {
  return !message.isBot && message.inDM;
}
