import { formatClock, LOOP_LABELS } from './nowPlaying.js';
import type { MusicQueue, Track } from './queue.js';

/**
 * /queue の表示文（純粋関数）。Discordのメッセージ上限（2000文字）に収める
 */

const MAX_LINES = 11;
export const QUEUE_PAGE_SIZE = 10;
const MAX_LENGTH = 1900;

function label(track: Track): string {
  const title = (track.title ?? track.query).replace(/\s+/g, ' ');
  return title.length > 60 ? `${title.slice(0, 59)}…` : title;
}

function line(queue: MusicQueue, index: number): string {
  const track = queue.tracks[index];
  const marker = index === queue.cursor ? '▶' : index < queue.cursor ? '✔' : '　';
  const duration = track.status === 'resolving' ? '取得中' : track.duration > 0 ? formatClock(track.duration) : '--:--';
  return `${marker} **${index + 1}.** ${label(track)} \`${duration}\``;
}

function footer(queue: MusicQueue): string {
  const remaining = queue.tracks
    .slice(Math.max(queue.cursor, 0))
    .reduce((sum, track) => sum + track.duration, 0);
  return `🔁 ループ: ${LOOP_LABELS[queue.loop]} ／ 全 ${queue.size} 曲 ／ 残り約 ${formatClock(remaining)}`;
}

function fit(text: string): string {
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH - 1)}…` : text;
}

/**
 * キューの表示
 * @param page 指定すると通し番号の10件ごとのページを表示する。省略時は再生中の曲の周り
 */
export function formatQueue(queue: MusicQueue, page?: number): string {
  if (queue.size === 0) return '📭 キューは空です。';
  if (page !== undefined) return formatQueuePage(queue, page);

  // 再生中の曲の1つ前から表示する（再生済みの全件は表示しない）
  const from = Math.max(Math.min(queue.cursor, queue.size - 1) - 1, 0);
  const to = Math.min(from + MAX_LINES, queue.size);

  const lines: string[] = [];
  if (from > 0) lines.push(`…（前に ${from} 曲）`);
  for (let i = from; i < to; i++) lines.push(line(queue, i));
  if (to < queue.size) {
    const nextPage = Math.floor(to / QUEUE_PAGE_SIZE) + 1;
    lines.push(`…（残り ${queue.size - to} 曲。\`/queue page:${nextPage}\` で続きを表示）`);
  }
  lines.push('', footer(queue));
  return fit(lines.join('\n'));
}

function formatQueuePage(queue: MusicQueue, page: number): string {
  const totalPages = Math.max(1, Math.ceil(queue.size / QUEUE_PAGE_SIZE));
  const safePage = Math.min(Math.max(Number.isFinite(page) ? Math.floor(page) : 1, 1), totalPages);
  const from = (safePage - 1) * QUEUE_PAGE_SIZE;
  const to = Math.min(from + QUEUE_PAGE_SIZE, queue.size);

  const lines = [`📜 キュー ページ ${safePage}/${totalPages}`, ''];
  for (let i = from; i < to; i++) lines.push(line(queue, i));
  lines.push('', footer(queue));
  if (safePage < totalPages) lines.push(`次のページ: \`/queue page:${safePage + 1}\``);
  return fit(lines.join('\n'));
}
