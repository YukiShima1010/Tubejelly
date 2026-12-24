import { promises as fs } from 'fs';
import path from 'path';
import { parseFile } from 'music-metadata';
import type { MusicFileInfo, MusicMetadata, VideoFileInfo } from '../types.js';

/**
 * ファイル名のサニタイズ。必ず1つのフォルダ名・ファイル名として使える名前を返す。
 * 保存済みファイルとの重複判定がずれるため、通常の名前の結果は変えないこと
 */
export function sanitizeFilename(filename: string): string {
  const name = filename
    .replace(/[/\\?%*:|"<>]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  // 「.」「..」は今のフォルダ・親フォルダを指し、保存先の外へ書き込めてしまう
  if (name === '.' || name === '..') return '-'.repeat(name.length);
  return name || 'Unknown';
}

/**
 * ファイルの存在確認
 */
export async function checkFileExists(filepath: string): Promise<boolean> {
  try {
    await fs.access(filepath);
    return true;
  } catch {
    return false;
  }
}

/**
 * ファイルサイズの取得
 */
export async function getFileSize(filepath: string): Promise<number> {
  try {
    const stats = await fs.stat(filepath);
    return stats.size;
  } catch {
    return 0;
  }
}

/**
 * ファイルサイズのフォーマット
 */
export function formatFileSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = bytes;
  let unitIndex = 0;

  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex++;
  }

  return `${size.toFixed(2)} ${units[unitIndex]}`;
}

/**
 * 時間のフォーマット
 */
export function formatDuration(seconds: number): string {
  const total = Math.max(Math.floor(seconds), 0);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainingSeconds = (total % 60).toString().padStart(2, '0');
  return hours > 0
    ? `${hours}:${minutes.toString().padStart(2, '0')}:${remainingSeconds}`
    : `${minutes}:${remainingSeconds}`;
}

/** タグの読み取りを同時に行う件数（SDカード・USBディスクへの負荷を抑える） */
const TAG_READ_CONCURRENCY = 4;

/**
 * 拡張子が一致するファイルを、サブフォルダも含めて集める
 */
async function collectFiles(basePath: string, extension: string, label: string): Promise<string[]> {
  const found: string[] = [];

  async function scanDirectory(dirPath: string): Promise<void> {
    try {
      const entries = await fs.readdir(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
          await scanDirectory(fullPath);
        } else if (entry.isFile() && entry.name.toLowerCase().endsWith(extension)) {
          found.push(fullPath);
        }
      }
    } catch (error) {
      console.error(`${label}スキャンエラー: ${dirPath}`, error);
    }
  }

  await scanDirectory(basePath);
  return found;
}

/**
 * 配列の各要素を、同時実行数を制限して処理する（結果の順序は入力と同じ）
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(limit, 1), items.length) }, worker));
  return results;
}

/**
 * MP3のタグ（曲名・アーティスト・アルバム）を読む。
 * music-metadata はタグ部分だけを非同期で読む（node-id3 の read はファイル全体を同期で読み、
 * イベントループを止めてVC再生が途切れるため使わない）
 */
export async function readTags(filePath: string): Promise<MusicMetadata> {
  try {
    const { common } = await parseFile(filePath, { duration: false, skipCovers: true });
    return { title: common.title, artist: common.artist, album: common.album };
  } catch {
    // タグの読み取り失敗は無視（ファイル名だけで表示する）
    return {};
  }
}

/**
 * ファイル名順に並べて、1始まりの番号を振る
 */
function assignIndexes<T extends { index: number; filename: string }>(files: T[]): T[] {
  files.sort((a, b) => a.filename.localeCompare(b.filename));
  files.forEach((file, index) => {
    file.index = index + 1;
  });
  return files;
}

/**
 * 音楽ディレクトリ内のすべてのMP3ファイルを取得
 */
export async function getAllMusicFiles(basePath: string): Promise<MusicFileInfo[]> {
  const paths = await collectFiles(basePath, '.mp3', 'ディレクトリ');
  const files = await mapWithConcurrency(paths, TAG_READ_CONCURRENCY, async (fullPath) => {
    const [size, tags] = await Promise.all([getFileSize(fullPath), readTags(fullPath)]);
    const info: MusicFileInfo = { index: 0, filename: path.basename(fullPath), path: fullPath, size };
    if (tags.title) info.title = tags.title;
    if (tags.artist) info.artist = tags.artist;
    if (tags.album) info.album = tags.album;
    return info;
  });
  return assignIndexes(files);
}

/**
 * インデックスから音楽ファイルを取得
 */
export async function getMusicFileByIndex(
  index: number,
  basePath: string
): Promise<MusicFileInfo | null> {
  const files = await getAllMusicFiles(basePath);
  return files.find((f) => f.index === index) || null;
}

export async function getAllVideoFiles(basePath: string): Promise<VideoFileInfo[]> {
  const paths = await collectFiles(basePath, '.mp4', '動画ディレクトリ');
  const files = await mapWithConcurrency(paths, TAG_READ_CONCURRENCY, async (fullPath) => ({
    index: 0,
    filename: path.basename(fullPath),
    path: fullPath,
    size: await getFileSize(fullPath),
  }));
  return assignIndexes(files);
}

export async function getVideoFileByIndex(
  index: number,
  basePath: string
): Promise<VideoFileInfo | null> {
  const files = await getAllVideoFiles(basePath);
  return files.find((file) => file.index === index) || null;
}

/**
 * ディレクトリの確認と作成
 */
export async function ensureDirectory(dirPath: string): Promise<void> {
  try {
    await fs.access(dirPath);
  } catch {
    await fs.mkdir(dirPath, { recursive: true });
  }
}