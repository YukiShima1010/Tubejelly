import { promises as fs } from 'fs';
import path from 'path';
import { parseFile } from 'music-metadata';
import { checkFileExists } from './fileManager.js';

/**
 * 保存先のファイル名の決定（同名の別の曲を、上書きも誤スキップもしない）
 */

const VIDEO_ID_REGEX = /^[\w-]{11}$/;
const WATCH_URL_REGEX = /^https?:\/\/(?:www\.|music\.)?youtube\.com\/watch\?v=([\w-]{11})(?:&|$)/;
/** yt-dlp の --embed-metadata が動画のURLを書くタグ（説明文は別の動画のURLを含み得るため見ない） */
const SOURCE_TAG_IDS = ['TXXX:purl', 'TXXX:comment', 'COMM', '©cmt'];

/**
 * ファイルに埋め込まれたURLから、保存元の動画IDを読む。分からなければ null
 */
export async function readSourceVideoId(filePath: string): Promise<string | null> {
  try {
    const { native } = await parseFile(filePath, { duration: false, skipCovers: true });
    for (const tag of Object.values(native).flat()) {
      if (!SOURCE_TAG_IDS.includes(tag.id)) continue;
      const value: unknown = tag.value;
      const text = typeof value === 'string' ? value : (value as { text?: unknown } | null)?.text;
      const match = typeof text === 'string' ? WATCH_URL_REGEX.exec(text.trim()) : null;
      if (match) return match[1];
    }
  } catch {
    // タグを読めないファイルは、保存元が不明として扱う
  }
  return null;
}

/**
 * ダウンロードの保存先を決める。
 * 同名のファイルが別の動画のものなら「曲名 [動画ID].拡張子」にする。
 * 保存元が分からない同名のファイルは、これまでどおり同じ曲とみなす（重複保存を防ぐ）
 * @param extension 「.」を含む拡張子
 * @returns exists=true なら、その動画は保存済み
 */
export async function resolveDownloadPath(
  directory: string,
  name: string,
  extension: string,
  videoId: string
): Promise<{ path: string; exists: boolean }> {
  const plain = path.join(directory, `${name}${extension}`);
  if (!VIDEO_ID_REGEX.test(videoId)) {
    return { path: plain, exists: await checkFileExists(plain) };
  }

  const withId = path.join(directory, `${name} [${videoId}]${extension}`);
  if (await checkFileExists(withId)) return { path: withId, exists: true };
  if (!(await checkFileExists(plain))) return { path: plain, exists: false };

  const existingId = await readSourceVideoId(plain);
  return existingId === null || existingId === videoId
    ? { path: plain, exists: true }
    : { path: withId, exists: false };
}

/** 2つのパスが同じ実体か（大文字小文字だけの変更を、別のファイルと取り違えない） */
async function isSameFile(a: string, b: string): Promise<boolean> {
  const [statA, statB] = await Promise.all([
    fs.stat(a, { bigint: true }),
    fs.stat(b, { bigint: true }),
  ]);
  return statA.dev === statB.dev && statA.ino === statB.ino;
}

/**
 * 移動先に別のファイルがあれば「曲名 (2).mp3」のように番号を付け、上書きしないパスを返す
 */
export async function resolveMovePath(currentPath: string, desiredPath: string): Promise<string> {
  const { dir, name, ext } = path.parse(desiredPath);
  for (let number = 1; ; number++) {
    const candidate = number === 1 ? desiredPath : path.join(dir, `${name} (${number})${ext}`);
    if (!(await checkFileExists(candidate)) || (await isSameFile(currentPath, candidate))) {
      return candidate;
    }
  }
}
