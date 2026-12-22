import { formatClock, LOOP_LABELS } from './nowPlaying.js';
import type { MusicQueue, Track } from './queue.js';

/**
 * /queue の表示文（純粋関数）。Discordのメッセージ上限（2000文字）に収める
 */

const MAX_LINES = 11;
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

export function formatQueue(queue: MusicQueue): string {
  if (queue.size === 0) return '📭 キューは空です。';

  // 再生中の曲の1つ前から表示する（再生済みの全件は表示しない）
  const from = Math.max(Math.min(queue.cursor, queue.size - 1) - 1, 0);
  const to = Math.min(from + MAX_LINES, queue.size);

  const lines: string[] = [];
  if (from > 0) lines.push(`…（前に ${from} 曲）`);
  for (let i = from; i < to; i++) lines.push(line(queue, i));
  if (to < queue.size) lines.push(`…（残り ${queue.size - to} 曲）`);

  const remaining = queue.tracks
    .slice(Math.max(queue.cursor, 0))
    .reduce((sum, track) => sum + track.duration, 0);
  lines.push('', `🔁 ループ: ${LOOP_LABELS[queue.loop]} ／ 全 ${queue.size} 曲 ／ 残り約 ${formatClock(remaining)}`);

  const text = lines.join('\n');
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH - 1)}…` : text;
}
