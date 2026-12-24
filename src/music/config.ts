import { join } from 'path';

/**
 * VC音楽再生の設定（環境変数から読み取る）
 */
export interface MusicConfig {
  cacheDir: string;
  cacheMaxBytes: number;
  cacheTtlMs: number;
  cleanupIntervalMs: number;
  maxDurationSec: number;
  queueMax: number;
  playlistMax: number;
  idleLeaveMs: number;
  emptyLeaveGraceMs: number;
  /** 再起動後にキューを復元する期限。0なら復元しない */
  restoreMs: number;
  debugStats: boolean;
}

type Env = Record<string, string | undefined>;
type Warn = (message: string) => void;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * 正の数として読む。未設定なら既定値、不正なら警告して既定値に戻す
 */
function readPositive(env: Env, name: string, fallback: number, warn: Warn): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    warn(`⚠️ ${name} が不正です（${raw}）。既定値 ${fallback} を使用します`);
    return fallback;
  }
  return value;
}

/**
 * 0以上の数として読む（0を許可する項目用）
 */
function readNonNegative(env: Env, name: string, fallback: number, warn: Warn): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    warn(`⚠️ ${name} が不正です（${raw}）。既定値 ${fallback} を使用します`);
    return fallback;
  }
  return value;
}

function readPositiveInt(env: Env, name: string, fallback: number, warn: Warn): number {
  const value = readPositive(env, name, fallback, warn);
  if (!Number.isInteger(value)) {
    warn(`⚠️ ${name} は整数で指定してください（${env[name]}）。既定値 ${fallback} を使用します`);
    return fallback;
  }
  return value;
}

export function loadMusicConfig(
  env: Env = process.env,
  warn: Warn = (message) => console.warn(message)
): MusicConfig {
  const cacheDir = env.VC_CACHE_DIR?.trim() || join(process.cwd(), 'cache');

  return {
    cacheDir,
    cacheMaxBytes: Math.floor(readPositive(env, 'VC_CACHE_MAX_GB', 2, warn) * 1024 ** 3),
    cacheTtlMs: readPositive(env, 'VC_CACHE_TTL_DAYS', 7, warn) * DAY_MS,
    cleanupIntervalMs: readPositive(env, 'VC_CLEANUP_INTERVAL_HOURS', 24, warn) * HOUR_MS,
    maxDurationSec: readPositive(env, 'VC_MAX_DURATION_MIN', 120, warn) * 60,
    queueMax: readPositiveInt(env, 'VC_QUEUE_MAX', 200, warn),
    playlistMax: readPositiveInt(env, 'VC_PLAYLIST_MAX', 100, warn),
    idleLeaveMs: readPositive(env, 'VC_IDLE_LEAVE_SECONDS', 300, warn) * 1000,
    emptyLeaveGraceMs: readNonNegative(env, 'VC_EMPTY_LEAVE_GRACE_SECONDS', 0, warn) * 1000,
    restoreMs: readNonNegative(env, 'VC_RESTORE_MINUTES', 10, warn) * 60 * 1000,
    debugStats: env.VC_DEBUG_STATS?.trim().toLowerCase() === 'true',
  };
}

let cached: MusicConfig | null = null;

export function getMusicConfig(): MusicConfig {
  if (!cached) {
    cached = loadMusicConfig();
  }
  return cached;
}
