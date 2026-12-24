import type { Message } from 'discord.js';
import chalk from 'chalk';
import type { DownloadResult, VideoInfo } from '../types.js';
import { downloadAsMP3 } from '../utils/download.js';
import { getUserMusicPath } from '../utils/userConfig.js';
import type { MusicCache } from './cache.js';
import { saveCachedAsMP3 } from './convert.js';
import type { Track } from './queue.js';

/**
 * キャッシュ（ダウンロード中なら完了を待つ）から保存する。使えなければ null
 */
async function saveFromCache(
  cache: MusicCache,
  videoId: string,
  info: VideoInfo,
  musicPath: string
): Promise<DownloadResult | null> {
  try {
    const entry = await (cache.getInflight(videoId) ?? cache.lookup(videoId));
    return entry && (await saveCachedAsMP3(entry, info, musicPath));
  } catch (error) {
    console.warn(
      chalk.yellow(`⚠️ キャッシュからの保存に失敗したため、ダウンロードします: ${videoId}`),
      error instanceof Error ? error.message : error
    );
    return null;
  }
}

/**
 * 再生中の曲を、Jellyfinのライブラリ（MP3）へ保存する。キャッシュがあれば変換だけで済ませ、
 * なければ既存の /add と同じ方法でダウンロードする
 * @param reply 結果の通知（呼び出し元のインタラクションに返信する）
 */
export async function saveTrack(
  cache: MusicCache,
  track: Track,
  userId: string,
  reply: (content: string) => Promise<unknown>
): Promise<void> {
  const musicPath = await getUserMusicPath(userId);
  if (!musicPath) {
    await reply('❌ 音楽の保存先が未設定です。');
    return;
  }
  if (!track.videoId) {
    await reply('❌ この曲はまだ取得中のため、保存できません。');
    return;
  }

  const url = `https://www.youtube.com/watch?v=${track.videoId}`;
  const info: VideoInfo = {
    title: track.title ?? track.query,
    author: track.author ?? 'Unknown Author',
    duration: track.duration,
    videoId: track.videoId,
  };

  // 進捗メッセージは送らない（結果だけを通知する）
  const silentMessage = {
    channel: {
      send: async () => ({ edit: async () => undefined, delete: async () => undefined }),
    },
  } as unknown as Message;

  try {
    console.log(chalk.blue(`💾 VC再生中の曲を保存: ${url} (ユーザー: ${userId})`));
    const result =
      (await saveFromCache(cache, track.videoId, info, musicPath)) ??
      (await downloadAsMP3(url, info, silentMessage, musicPath));
    if (result.skipped) {
      await reply(`⏭️ **スキップ**\nこの曲は既にダウンロード済みです。\n📁 ${result.filename}`);
    } else {
      await reply(
        `✅ **保存しました**\n📁 ${result.filename}\n💾 サイズ: ${(result.size / 1024 / 1024).toFixed(2)} MB`
      );
    }
  } catch (error) {
    console.error(chalk.red('✗ 保存エラー:'), error);
    await reply(`❌ **保存に失敗しました**\nエラー: ${error instanceof Error ? error.message : String(error)}`);
  }
}
