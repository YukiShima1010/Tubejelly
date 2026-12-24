import { promises as fs } from 'fs';
import { join } from 'path';
import type { LoopMode, Track } from './queue.js';
import { isValidVideoId } from './resolver.js';

/**
 * 再起動後に再生を続けるための、キューの保存（設計書 8.8）
 * キャッシュと同じボリュームに置く（キャッシュの掃除は、動画IDの付いたファイルだけが対象）
 */

export const QUEUE_STATE_FILE = 'queue-state.json';

export interface QueueState {
  savedAt: number;
  guildId: string;
  voiceChannelId: string;
  textChannelId: string;
  loop: LoopMode;
  autoplay: boolean;
  paused: boolean;
  /** 再生中の曲の位置（0始まり） */
  cursor: number;
  positionSec: number;
  tracks: Track[];
}

const isString = (value: unknown): value is string => typeof value === 'string';
const optionalString = (value: unknown) => (isString(value) ? value : undefined);
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function parseTrack(value: unknown): Track | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Partial<Record<keyof Track, unknown>>;
  if (!isString(raw.id) || !isString(raw.videoId) || !isValidVideoId(raw.videoId)) return null;
  if (!isString(raw.query) || !isString(raw.requestedBy)) return null;
  return {
    id: raw.id,
    status: 'ready',
    query: raw.query,
    videoId: raw.videoId,
    title: optionalString(raw.title),
    author: optionalString(raw.author),
    duration: isCount(raw.duration) ? raw.duration : 0,
    thumbnail: optionalString(raw.thumbnail),
    requestedBy: raw.requestedBy,
    auto: raw.auto === true ? true : undefined,
  };
}

/**
 * 保存した内容を検証する。1曲でも壊れていれば位置がずれるため、全体を使わない（null）
 */
export function parseQueueState(text: string): QueueState | null {
  let raw: Partial<Record<keyof QueueState, unknown>> | null;
  try {
    raw = JSON.parse(text) as typeof raw;
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.tracks)) return null;

  const { savedAt, guildId, voiceChannelId, textChannelId, loop, cursor, positionSec } = raw;
  if (!isString(guildId) || !isString(voiceChannelId) || !isString(textChannelId)) return null;
  if (!isCount(savedAt) || !isCount(positionSec) || !isCount(cursor) || !Number.isInteger(cursor)) return null;
  if (loop !== 'off' && loop !== 'queue' && loop !== 'track') return null;

  const tracks = raw.tracks.map(parseTrack);
  if (cursor >= tracks.length || !tracks.every((track): track is Track => track !== null)) return null;
  return {
    savedAt,
    guildId,
    voiceChannelId,
    textChannelId,
    loop,
    autoplay: raw.autoplay === true,
    paused: raw.paused === true,
    cursor,
    positionSec,
    tracks,
  };
}

/**
 * 保存・削除は呼んだ順に1つずつ行う（終了時の削除を、遅れた保存が上書きしない）
 */
export class QueueStateStore {
  private readonly path: string;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly dir: string) {
    this.path = join(dir, QUEUE_STATE_FILE);
  }

  save(state: QueueState): Promise<void> {
    const text = JSON.stringify(state);
    return this.run(async () => {
      await fs.mkdir(this.dir, { recursive: true });
      await fs.writeFile(`${this.path}.tmp`, text, 'utf-8');
      await fs.rename(`${this.path}.tmp`, this.path);
    });
  }

  clear(): Promise<void> {
    return this.run(() => fs.rm(this.path, { force: true }));
  }

  /** 読み取って削除する（復元に失敗しても、次の起動で繰り返さない） */
  take(): Promise<QueueState | null> {
    return this.run(async () => {
      let text: string;
      try {
        text = await fs.readFile(this.path, 'utf-8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
      await fs.rm(this.path, { force: true });
      return parseQueueState(text);
    });
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(task, task);
    this.chain = next.catch(() => undefined);
    return next;
  }
}
