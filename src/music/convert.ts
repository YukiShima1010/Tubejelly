import { execa } from 'execa';
import { promises as fs } from 'fs';
import path from 'path';
import type { DownloadResult } from '../types.js';
import { createDownloadTitle } from '../utils/download.js';
import { getFileSize, sanitizeFilename } from '../utils/fileManager.js';
import { resolveDownloadPath } from '../utils/savePath.js';
import type { AudioTags, CacheEntry } from './cache.js';
import { withNice, YOUTUBE_WATCH_URL } from './fetcher.js';

/**
 * キャッシュ済みの音声から、ライブラリ用のMP3を作る（再ダウンロードを省く。設計書 9.1）
 * 出力は yt-dlp の --audio-quality 0 --embed-metadata --embed-thumbnail にそろえる
 */

const THUMBNAIL_TIMEOUT_MS = 10_000;
const THUMBNAIL_MAX_BYTES = 10 * 1024 * 1024;
const THUMBNAIL_HOSTS = ['ytimg.com', 'ggpht.com', 'googleusercontent.com'];

/** 画像を「表紙」として埋め込む */
const COVER_ARGS = [
  ...['-map', '1:v:0', '-c:v', 'mjpeg', '-q:v', '2', '-pix_fmt', 'yuvj420p', '-disposition:v', 'attached_pic'],
  ...['-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)'],
];

export function isThumbnailUrl(value: string): boolean {
  try {
    const { protocol, hostname } = new URL(value);
    return protocol === 'https:' && THUMBNAIL_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}

/** サムネイル。取得できなければ null（画像なしで保存する） */
async function fetchThumbnail(url: string | undefined): Promise<Buffer | null> {
  if (!url || !isThumbnailUrl(url)) return null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(THUMBNAIL_TIMEOUT_MS), redirect: 'error' });
    if (!response.ok) return null;
    if (Number(response.headers.get('content-length') ?? 0) > THUMBNAIL_MAX_BYTES) return null;
    const data = Buffer.from(await response.arrayBuffer());
    return data.length > 0 && data.length <= THUMBNAIL_MAX_BYTES ? data : null;
  } catch {
    return null;
  }
}

export function buildMp3Args(
  input: string,
  output: string,
  tags: AudioTags,
  sourceUrl: string,
  withCover: boolean
): string[] {
  const metadata = {
    title: tags.title,
    artist: tags.artist,
    album: tags.album,
    album_artist: tags.albumArtist,
    genre: tags.genre,
    date: tags.date,
    // 同名の別の動画を見分けるために使う（savePath.ts）
    purl: sourceUrl,
    comment: sourceUrl,
  };
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-i',
    input,
    ...(withCover ? ['-i', 'pipe:0'] : []),
    '-map',
    '0:a:0',
    ...(withCover ? COVER_ARGS : []),
    '-map_metadata',
    '-1',
    '-c:a',
    'libmp3lame',
    '-q:a',
    '0',
    '-id3v2_version',
    '3',
    '-write_id3v1',
    '1',
    ...Object.entries(metadata).flatMap(([key, value]) => (value ? ['-metadata', `${key}=${value}`] : [])),
    '-f',
    'mp3',
    output,
  ];
}

async function runConversion(entry: CacheEntry, tags: AudioTags, output: string, cover: Buffer | null) {
  const command = withNice(
    'ffmpeg',
    buildMp3Args(entry.filePath, output, tags, YOUTUBE_WATCH_URL(entry.videoId), cover !== null)
  );
  await execa(command.file, command.args, cover ? { input: cover } : { stdin: 'ignore' });
}

/**
 * @param info 保存名に使う曲名と投稿者名（/add と同じ規則で名前を決める）
 * @returns キャッシュに埋め込む情報が無い（古い形式）なら null。呼び出し元でダウンロードし直す
 */
export async function saveCachedAsMP3(
  entry: CacheEntry,
  info: { title: string; author: string },
  basePath: string
): Promise<DownloadResult | null> {
  const { tags } = entry.meta;
  if (!tags) return null;

  const name = sanitizeFilename(createDownloadTitle(info.title, info.author));
  const { path: output, exists } = await resolveDownloadPath(basePath, name, '.mp3', entry.videoId);
  const filename = path.basename(output);
  if (exists) {
    return { filename, path: output, size: await getFileSize(output), skipped: true };
  }

  // 途中のファイルをライブラリに見せないよう、別の拡張子で作ってから名前を変える
  const temp = `${output}.converting-${process.pid}`;
  try {
    const cover = await fetchThumbnail(entry.meta.thumbnail);
    try {
      await runConversion(entry, tags, temp, cover);
    } catch (error) {
      if (!cover) throw error;
      // 画像を読めない場合は、画像なしで保存する
      await runConversion(entry, tags, temp, null);
    }
    await fs.rename(temp, output);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
  return { filename, path: output, size: await getFileSize(output), skipped: false };
}
