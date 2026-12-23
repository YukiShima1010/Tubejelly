import path from 'path';
import type { MusicFileInfo } from '../types.js';
import { formatFileSize, getAllMusicFiles } from './fileManager.js';
import { organizeFile, updateMetadata } from './metadata.js';

/**
 * 音楽ライブラリの一覧・集計・一括変更（Discord・LINEで共通）
 */

export const UNKNOWN_ARTIST = 'Unknown Artist';
export const LIBRARY_PAGE_SIZE = 10;

/**
 * ページ番号を範囲内に収めて切り出す（ページは1始まり）
 */
export function paginate<T>(
  items: readonly T[],
  page: number,
  pageSize = LIBRARY_PAGE_SIZE
): { items: T[]; page: number; totalPages: number } {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const requested = Number.isFinite(page) ? Math.floor(page) : 1;
  const safePage = Math.min(Math.max(requested, 1), totalPages);
  const start = (safePage - 1) * pageSize;
  return { items: items.slice(start, start + pageSize), page: safePage, totalPages };
}

/**
 * 曲の一覧の1ページ分の表示文
 * @param markdown Discord向けに番号を太字にする（LINEでは false）
 * @param nextHint 次のページの案内（例: `/list page:2`）。最後のページでは表示しない
 */
export function formatMusicPage(
  files: readonly MusicFileInfo[],
  page: number,
  options: { markdown: boolean; nextHint: (nextPage: number) => string }
): string {
  const view = paginate(files, page);
  const header = options.markdown
    ? `📚 **音楽ライブラリ** (全 ${files.length} 曲) ページ ${view.page}/${view.totalPages}`
    : `📚 音楽ライブラリ (${files.length}曲)\nページ ${view.page}/${view.totalPages}`;

  const lines = [header, ''];
  for (const file of view.items) {
    lines.push(options.markdown ? `**${file.index}.** ${file.filename}` : `${file.index}. ${file.filename}`);
    const metadata = [];
    if (file.title) metadata.push(`🎵 ${file.title}`);
    if (file.artist) metadata.push(`👤 ${file.artist}`);
    if (file.album) metadata.push(`💿 ${file.album}`);
    if (metadata.length > 0) lines.push(`   ${metadata.join(' | ')}`);
    lines.push(`   💾 ${formatFileSize(file.size)}`, '');
  }
  if (view.page < view.totalPages) {
    lines.push(`次のページ: ${options.nextHint(view.page + 1)}`);
  }
  return lines.join('\n').trimEnd();
}

/**
 * アーティストごとの曲数（曲数の多い順。同数なら名前順）
 */
export function countArtists(files: readonly MusicFileInfo[]): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const file of files) {
    const artist = file.artist || UNKNOWN_ARTIST;
    counts.set(artist, (counts.get(artist) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/**
 * 長い一覧を、Discordの1メッセージ（2000文字）に収まるように分ける
 */
export function chunkLines(header: string, lines: readonly string[], maxLength = 1900): string[] {
  const chunks: string[] = [];
  let current = header;
  for (const line of lines) {
    if (current.length + line.length + 1 > maxLength && current.length > 0) {
      chunks.push(current.trimEnd());
      current = '';
    }
    current += `${line}\n`;
  }
  if (current.trim()) chunks.push(current.trimEnd());
  return chunks;
}

export function titleFromFilename(filename: string): string {
  return path.parse(filename).name;
}

/**
 * アーティスト名を一括で変更する。アルバムが設定されている曲は「アーティスト/アルバム/曲名.mp3」へ移す
 * @returns 対象の曲数と、成功・失敗の件数（対象が0件なら targets=0）
 */
export async function renameArtist(
  musicPath: string,
  oldName: string,
  newName: string
): Promise<{ targets: number; success: number; failed: number }> {
  const files = await getAllMusicFiles(musicPath);
  const targets = files.filter(
    (file) => file.artist === oldName || (!file.artist && oldName === UNKNOWN_ARTIST)
  );

  let success = 0;
  let failed = 0;
  for (const file of targets) {
    try {
      const title = file.title || titleFromFilename(file.filename);
      const updated = await updateMetadata(file.path, { title, artist: newName, album: file.album });
      if (!updated) {
        failed++;
        continue;
      }
      if (file.album && file.title) {
        // 移動に失敗しても、メタデータは更新済みなので成功として数える
        await organizeFile(file.path, newName, file.album, file.title, musicPath).catch(() => {});
      }
      success++;
    } catch {
      failed++;
    }
  }
  return { targets: targets.length, success, failed };
}
