import NodeID3 from 'node-id3';
import path from 'path';
import { promises as fs } from 'fs';
import type { MusicMetadata } from '../types.js';
import { ensureDirectory, sanitizeFilename } from './fileManager.js';
import { resolveMovePath } from './savePath.js';

/**
 * 書き込むタグ。指定された項目だけを入れる（未指定の項目で既存のタグを消さない）
 */
export function buildTags(metadata: MusicMetadata): NodeID3.Tags {
  const tags: NodeID3.Tags = {};
  if (metadata.title !== undefined) tags.title = metadata.title;
  if (metadata.artist !== undefined) tags.artist = metadata.artist;
  if (metadata.album !== undefined) tags.album = metadata.album;
  if (metadata.year !== undefined) tags.year = metadata.year.toString();
  if (metadata.comment !== undefined) tags.comment = { language: 'jpn', text: metadata.comment };
  return tags;
}

/**
 * MP3ファイルのメタデータを更新する。
 * node-id3 にパスを渡すと（Promise版も）ファイル全体を同期で読み、イベントループを止めてVC再生が途切れる。
 * そのため読み書きは非同期で行い、node-id3 にはメモリ上のデータだけを渡す。
 * 書き込みは一時ファイルを経由し、途中で失敗しても元のファイルを壊さない
 */
export async function updateMetadata(filePath: string, metadata: MusicMetadata): Promise<boolean> {
  const tempPath = `${filePath}.tagging-${process.pid}`;
  try {
    const data = await fs.readFile(filePath);
    const updated: unknown = NodeID3.update(buildTags(metadata), data);
    if (!Buffer.isBuffer(updated)) {
      console.error(`メタデータ更新エラー: ${filePath}`, updated);
      return false;
    }
    await fs.writeFile(tempPath, updated);
    await fs.rename(tempPath, filePath);
    return true;
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => {});
    console.error(`メタデータ更新エラー: ${filePath}`, error);
    return false;
  }
}

/**
 * ファイルを「アーティスト/アルバム/曲名.mp3」の構造へ移動する。
 * 同名の別の曲があれば上書きせず、「曲名 (2).mp3」のように番号を付ける
 */
export async function organizeFile(
  currentPath: string,
  artist: string,
  album: string,
  title: string,
  baseDir: string
): Promise<string> {
  const albumDir = path.join(baseDir, sanitizeFilename(artist), sanitizeFilename(album));
  await ensureDirectory(albumDir);

  const newPath = await resolveMovePath(
    currentPath,
    path.join(albumDir, `${sanitizeFilename(title)}.mp3`)
  );
  if (currentPath !== newPath) {
    await fs.rename(currentPath, newPath);
  }
  return newPath;
}

/**
 * メタデータを設定してファイルを整理
 */
export async function setMetadataAndOrganize(
  filePath: string,
  metadata: MusicMetadata,
  baseDir: string
): Promise<{ success: boolean; newPath?: string; error?: string }> {
  try {
    const updateSuccess = await updateMetadata(filePath, metadata);
    if (!updateSuccess) {
      return { success: false, error: 'メタデータの更新に失敗しました' };
    }

    // アーティスト・アルバム・曲名が揃っている場合だけ移動する
    let newPath = filePath;
    if (metadata.artist && metadata.album && metadata.title) {
      newPath = await organizeFile(filePath, metadata.artist, metadata.album, metadata.title, baseDir);
    }
    return { success: true, newPath };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}
