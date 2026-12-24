import { execa } from 'execa';
import { promises as fs } from 'fs';
import type { FileHandle } from 'fs/promises';
import { Readable } from 'stream';
import { AUDIO_EXTENSIONS, type AudioExtension, type AudioTags, type CacheMetaInput } from './cache.js';
import { isValidVideoId } from './resolver.js';

/**
 * yt-dlp / ffmpeg の呼び出しと、ダウンロード中ファイルの追いかけ読み（設計書 6章）
 */

/** yt-dlp が出力するメタ情報のうち、使うもの */
export interface YtInfo {
  id: string;
  title?: string;
  uploader?: string;
  channel?: string;
  duration?: number;
  thumbnail?: string;
  webpage_url?: string;
  is_live?: boolean;
  live_status?: string;
  acodec?: string;
  ext?: string;
  protocol?: string;
  track?: string;
  artist?: string;
  artists?: string[];
  creator?: string;
  creators?: string[];
  album?: string;
  album_artist?: string;
  album_artists?: string[];
  genre?: string;
  genres?: string[];
  categories?: string[];
  upload_date?: string;
}

export const YOUTUBE_WATCH_URL = (videoId: string) => `https://www.youtube.com/watch?v=${videoId}`;

/** 共通のyt-dlp引数（既存のダウンロードと同じくDenoでJSチャレンジを解く） */
const COMMON_ARGS = ['--js-runtimes', 'deno', '--no-warnings'];

// --- 純粋関数 -------------------------------------------------------------------

/**
 * 優先度を下げて実行する（Linuxのみ。コンテナ内のプロセス間の優先度）
 */
export function withNice(file: string, args: string[], platform: string = process.platform) {
  if (platform === 'win32') {
    return { file, args };
  }
  return { file: 'nice', args: ['-n', '10', file, ...args] };
}

export type DeliveryMode = 'tail' | 'wait';

/**
 * 選ばれたフォーマットで、追いかけ再生するか完了を待つかを決める（設計書 6.4）
 */
export function chooseDeliveryMode(info: Pick<YtInfo, 'acodec' | 'ext' | 'protocol'>): DeliveryMode {
  const protocol = info.protocol ?? '';
  const httpLike = protocol === 'https' || protocol === 'http';
  const opusLike = info.ext === 'webm' || (info.acodec ?? '').toLowerCase().startsWith('opus');
  return httpLike && opusLike ? 'tail' : 'wait';
}

/**
 * 保存するときの拡張子（yt-dlpが選んだ形式に合わせる）
 */
export function pickExtension(info: Pick<YtInfo, 'ext' | 'acodec'>): AudioExtension {
  const ext = info.ext?.toLowerCase();
  if (ext && (AUDIO_EXTENSIONS as readonly string[]).includes(ext)) {
    return ext as AudioExtension;
  }
  return 'webm';
}

/**
 * 再生できない条件（ライブ配信・公開前・長さ超過）なら、その理由を返す
 */
export function checkRejection(
  info: Pick<YtInfo, 'is_live' | 'live_status' | 'duration'>,
  maxDurationSec: number
): string | null {
  if (info.is_live || info.live_status === 'is_live') {
    return 'ライブ配信は再生できません';
  }
  if (info.live_status === 'is_upcoming') {
    return '公開前の動画は再生できません';
  }
  if (info.duration && info.duration > maxDurationSec) {
    return `長さが上限（${Math.floor(maxDurationSec / 60)}分）を超えています`;
  }
  return null;
}

/** 先に見つかった値を使う。配列は「, 」でつなぐ */
function firstTag(...values: Array<string | string[] | undefined>): string | undefined {
  for (const value of values) {
    const text = Array.isArray(value) ? value.join(', ') : value;
    if (text) return text;
  }
  return undefined;
}

export function toAudioTags(info: YtInfo): AudioTags {
  return {
    title: firstTag(info.track, info.title) ?? 'Unknown Title',
    artist:
      firstTag(info.artist, info.artists, info.creator, info.creators, info.uploader, info.channel) ??
      'Unknown Author',
    album: firstTag(info.album),
    albumArtist: firstTag(info.album_artist, info.album_artists),
    genre: firstTag(info.genre, info.genres, info.categories),
    date: firstTag(info.upload_date),
  };
}

export function toCacheMeta(info: YtInfo): CacheMetaInput {
  return {
    title: info.title || 'Unknown Title',
    uploader: info.uploader || info.channel || 'Unknown Author',
    duration: Math.floor(info.duration || 0),
    thumbnail: info.thumbnail,
    webpage_url: info.webpage_url,
    tags: toAudioTags(info),
  };
}

/**
 * yt-dlpのエラー出力を、利用者向けの短い日本語にする
 */
export function describeYtDlpError(stderr: string): string {
  const lines = stderr
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const errorLine = [...lines].reverse().find((line) => line.startsWith('ERROR')) ?? lines[lines.length - 1] ?? '';

  const known: Array<[RegExp, string]> = [
    [/private video/i, '非公開の動画です'],
    [/members-only|join this channel/i, 'メンバー限定の動画です'],
    [/confirm your age|age-restricted|inappropriate for some users/i, '年齢制限のある動画です'],
    [/not available in your country|blocked it in your country|geo/i, '地域制限で再生できません'],
    [/video unavailable|has been removed|no longer available|does not exist/i, '動画が削除されたか、利用できません'],
    [/sign in to confirm you.re not a bot/i, 'YouTubeに拒否されました（yt-dlpの更新が必要な可能性があります）'],
    [/requested format is not available/i, '再生できる音声形式がありません（yt-dlpの更新が必要な可能性があります）'],
  ];
  for (const [pattern, message] of known) {
    if (pattern.test(errorLine)) return message;
  }
  return errorLine ? errorLine.replace(/^ERROR:\s*/, '').slice(0, 200) : 'yt-dlpの実行に失敗しました';
}

// --- 追いかけ読み ---------------------------------------------------------------

export type WriterState = 'running' | 'done' | 'failed';

export interface WriterStatus {
  state: WriterState;
  error?: Error;
}

/** ファイルが縮んだ（yt-dlpが書き直した）ことを示すエラー */
export class TailRewindError extends Error {
  constructor() {
    super('ダウンロード中のファイルが巻き戻りました');
    this.name = 'TailRewindError';
  }
}

export interface TailReaderOptions {
  chunkSize?: number;
  pollMs?: number;
  /**
   * `.dl` が見つからないままダウンロードが完了していた場合に開く、完成後のパス。
   * 読み始める前にrenameされてしまう競合への備え
   */
  fallbackPath?: string;
}

/**
 * 書き込み中のファイルを、現在位置から読み進める Readable（設計書 6.5）
 * - 末尾に達しても、書き込み側が実行中なら待って読み直す
 * - 書き込み側が正常終了し、末尾まで読み終えたら終端する
 */
export class TailReader extends Readable {
  private handle: FileHandle | null = null;
  private position = 0;
  private timer: NodeJS.Timeout | undefined;
  private pumping = false;
  private readonly chunkSize: number;
  private readonly pollMs: number;
  private readonly fallbackPath: string | undefined;

  constructor(
    private readonly path: string,
    private readonly getStatus: () => WriterStatus,
    options: TailReaderOptions = {}
  ) {
    super({ highWaterMark: options.chunkSize ?? 64 * 1024 });
    this.chunkSize = options.chunkSize ?? 64 * 1024;
    this.pollMs = options.pollMs ?? 100;
    this.fallbackPath = options.fallbackPath;
  }

  override _read(): void {
    void this.pump();
  }

  override _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    const handle = this.handle;
    this.handle = null;
    if (handle) {
      handle.close().then(
        () => callback(error),
        () => callback(error)
      );
    } else {
      callback(error);
    }
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      for (;;) {
        if (this.destroyed) return;

        // 状態は、ファイルサイズを見る前に取る（doneを見た後のサイズ確認で、最後の書き込みを取りこぼさない）
        const status = this.getStatus();
        if (status.state === 'failed') {
          this.destroy(status.error ?? new Error('ダウンロードに失敗しました'));
          return;
        }

        const size = await this.currentSize(status.state === 'done');
        if (this.destroyed) return;

        if (size === -1) {
          if (status.state === 'done') {
            this.destroy(new Error('ダウンロードしたファイルが見つかりません'));
          } else {
            this.scheduleRetry();
          }
          return;
        }

        if (size < this.position) {
          this.destroy(new TailRewindError());
          return;
        }

        if (size > this.position && this.handle) {
          const length = Math.min(this.chunkSize, size - this.position);
          const buffer = Buffer.alloc(length);
          const { bytesRead } = await this.handle.read(buffer, 0, length, this.position);
          if (this.destroyed) return;
          if (bytesRead > 0) {
            this.position += bytesRead;
            if (!this.push(buffer.subarray(0, bytesRead))) return;
            continue;
          }
        }

        if (status.state === 'done') {
          this.push(null);
          return;
        }
        this.scheduleRetry();
        return;
      }
    } catch (error) {
      this.destroy(error instanceof Error ? error : new Error(String(error)));
    } finally {
      this.pumping = false;
    }
  }

  /** ファイルサイズ。ファイルがまだ無ければ -1 */
  private async currentSize(writerDone: boolean): Promise<number> {
    if (!this.handle) {
      try {
        this.handle = await fs.open(this.path, 'r');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        if (!writerDone || !this.fallbackPath) return -1;
        try {
          this.handle = await fs.open(this.fallbackPath, 'r');
        } catch (fallbackError) {
          if ((fallbackError as NodeJS.ErrnoException).code === 'ENOENT') return -1;
          throw fallbackError;
        }
      }
    }
    return (await this.handle.stat()).size;
  }

  private scheduleRetry(): void {
    if (this.timer || this.destroyed) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.pump();
    }, this.pollMs);
  }
}

// --- 子プロセス -----------------------------------------------------------------

export interface ChildLike {
  stdout: Readable;
  stderr: Readable;
  /** 終了コード。起動に失敗した場合などは -1 */
  exited: Promise<number>;
  kill(): void;
}

/** @param input 標準入力へ渡す文字列（省略時は標準入力を使わない） */
export type SpawnFn = (file: string, args: string[], input?: string) => ChildLike;

/**
 * 既定の起動（execa）。優先度を下げて起動する
 */
export const spawnWithNice: SpawnFn = (file, args, input) => {
  const command = withNice(file, args);
  const child = execa(command.file, command.args, {
    buffer: false,
    reject: false,
    ...(input === undefined ? { stdin: 'ignore' as const } : { input }),
  });
  return {
    stdout: child.stdout as Readable,
    stderr: child.stderr as Readable,
    exited: child.then((result) => result.exitCode ?? -1),
    kill: () => {
      child.kill('SIGTERM');
    },
  };
};

export interface DownloadHandle {
  /** 最初に出力されたメタ情報（ダウンロード開始前に出る想定）。出る前に終了したら失敗 */
  info: Promise<YtInfo>;
  /** ダウンロード完了で解決、失敗で拒否 */
  done: Promise<void>;
  status(): WriterStatus;
  abort(): void;
}

const activeDownloads = new Set<DownloadHandle>();

/**
 * 実行中のダウンロードをすべて止める（退出・シャットダウン時）
 */
export function abortActiveDownloads(): void {
  for (const handle of [...activeDownloads]) {
    handle.abort();
  }
}

/**
 * yt-dlp を1回だけ起動し、メタ情報を受け取りながらダウンロードする（設計書 6.3）
 * @param infoJson 追加時に取得済みのメタ情報。渡すと情報の取得を省く。
 *   音声のURLが使えなくなっていれば、yt-dlpが webpage_url から取り直す
 */
export function startDownload(
  videoId: string,
  dlPath: string,
  spawn: SpawnFn = spawnWithNice,
  infoJson?: string
): DownloadHandle {
  if (!isValidVideoId(videoId)) {
    throw new Error(`不正な動画IDです: ${videoId}`);
  }

  const args = [
    ...COMMON_ARGS,
    '--no-playlist',
    '--no-part',
    '--no-mtime',
    '--fixup',
    'never',
    '-j',
    '--no-simulate',
    '-f',
    'bestaudio[acodec=opus]/bestaudio/best',
    '-o',
    dlPath,
    // 「-」は標準入力
    ...(infoJson === undefined ? [YOUTUBE_WATCH_URL(videoId)] : ['--load-info-json', '-']),
  ];
  const child = spawn('yt-dlp', args, infoJson);

  let state: WriterStatus = { state: 'running' };
  let aborted = false;
  let stdoutBuffer = '';
  let stderrTail = '';
  let infoSettled = false;

  let resolveInfo!: (info: YtInfo) => void;
  let rejectInfo!: (error: Error) => void;
  const info = new Promise<YtInfo>((resolve, reject) => {
    resolveInfo = resolve;
    rejectInfo = reject;
  });
  info.catch(() => {});

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    if (infoSettled) return;
    stdoutBuffer += chunk;
    const newline = stdoutBuffer.indexOf('\n');
    if (newline === -1) return;
    const line = stdoutBuffer.slice(0, newline).trim();
    stdoutBuffer = '';
    infoSettled = true;
    try {
      resolveInfo(JSON.parse(line) as YtInfo);
    } catch {
      rejectInfo(new Error('yt-dlpのメタ情報を解釈できませんでした'));
    }
  });

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderrTail = (stderrTail + chunk).slice(-4000);
  });

  const handle: DownloadHandle = {
    info,
    done: Promise.resolve(),
    status: () => state,
    abort: () => {
      if (state.state !== 'running') return;
      aborted = true;
      child.kill();
    },
  };

  handle.done = child.exited.then((code) => {
    activeDownloads.delete(handle);
    if (code === 0 && !aborted) {
      state = { state: 'done' };
      if (!infoSettled) {
        infoSettled = true;
        rejectInfo(new Error('yt-dlpがメタ情報を出力しませんでした'));
      }
      return;
    }
    const error = new Error(aborted ? 'ダウンロードを中止しました' : describeYtDlpError(stderrTail));
    state = { state: 'failed', error };
    if (!infoSettled) {
      infoSettled = true;
      rejectInfo(error);
    }
    throw error;
  });
  handle.done.catch(() => {});

  activeDownloads.add(handle);
  return handle;
}

/**
 * yt-dlpをメタ情報の取得だけに使う。1行1JSONを返す
 */
export async function runYtDlpJson(args: string[], spawn: SpawnFn = spawnWithNice): Promise<YtInfo[]> {
  const child = spawn('yt-dlp', [...COMMON_ARGS, ...args]);
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-4000);
  });

  const code = await child.exited;
  const entries: YtInfo[] = [];
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(JSON.parse(trimmed) as YtInfo);
    } catch {
      // JSONでない行は無視
    }
  }
  if (code !== 0 && entries.length === 0) {
    throw new Error(describeYtDlpError(stderr));
  }
  return entries;
}

/** 動画1本のメタ情報 */
export async function fetchVideoInfo(videoId: string, spawn?: SpawnFn): Promise<YtInfo> {
  if (!isValidVideoId(videoId)) {
    throw new Error(`不正な動画IDです: ${videoId}`);
  }
  const [info] = await runYtDlpJson(['--no-playlist', '-j', YOUTUBE_WATCH_URL(videoId)], spawn);
  if (!info) throw new Error('動画情報を取得できませんでした');
  return info;
}

/** 検索語の上位（最大 count 件。チャンネルなど動画以外は除く） */
export async function fetchSearchList(query: string, count: number, spawn?: SpawnFn): Promise<YtInfo[]> {
  const entries = await runYtDlpJson(['--flat-playlist', '-j', `ytsearch${count}:${query}`], spawn);
  return entries.filter((entry) => isValidVideoId(entry.id ?? ''));
}

/** 検索語の先頭1件 */
export async function fetchSearchInfo(query: string, spawn?: SpawnFn): Promise<YtInfo> {
  const [info] = await fetchSearchList(query, 1, spawn);
  if (!info) throw new Error('検索結果が見つかりませんでした');
  return info;
}

/** 関連動画（YouTubeのミックスリスト）。先頭には元の動画自身が入る */
export async function fetchRelated(videoId: string, max: number, spawn?: SpawnFn): Promise<YtInfo[]> {
  if (!isValidVideoId(videoId)) {
    throw new Error(`不正な動画IDです: ${videoId}`);
  }
  const url = `${YOUTUBE_WATCH_URL(videoId)}&list=RD${videoId}`;
  const entries = await runYtDlpJson(['--flat-playlist', '--playlist-end', String(max), '-j', url], spawn);
  return entries.filter((entry) => isValidVideoId(entry.id ?? ''));
}

/** プレイリストの一覧（削除済み・非公開の曲は除く） */
export async function fetchPlaylistInfo(playlistId: string, max: number, spawn?: SpawnFn): Promise<YtInfo[]> {
  if (!/^[A-Za-z0-9_-]+$/.test(playlistId)) {
    throw new Error('不正なプレイリストIDです');
  }
  const entries = await runYtDlpJson(
    ['--flat-playlist', '--playlist-end', String(max), '-j', `https://www.youtube.com/playlist?list=${playlistId}`],
    spawn
  );
  return entries.filter(
    (entry) =>
      isValidVideoId(entry.id ?? '') && !/^\[(deleted|private) video\]$/i.test((entry.title ?? '').trim())
  );
}

// --- ffmpeg --------------------------------------------------------------------

export interface FfmpegProcess {
  /** Ogg/Opus（StreamType.OggOpus で再生する） */
  stream: Readable;
  /** 入力・ffmpegの失敗（なければ null） */
  failure(): Error | null;
  kill(): void;
}

/**
 * 入力を Ogg/Opus に変換する（設計書 6.1）。Opusのエンコードはここ（子プロセス）で行う
 * @param input ファイルパス（完成済みの音声。シークできる）または Readable（追いかけ再生）
 * @param startSec 再生を始める位置（秒）
 */
export function spawnFfmpeg(input: string | Readable, startSec = 0): FfmpegProcess {
  const fromPipe = typeof input !== 'string';
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    ...(startSec > 0 ? ['-ss', String(startSec)] : []),
    ...(fromPipe ? ['-i', 'pipe:0'] : ['-nostdin', '-i', input]),
    '-vn',
    '-c:a',
    'libopus',
    '-b:a',
    '128k',
    '-frame_duration',
    '20',
    '-application',
    'audio',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-f',
    'ogg',
    'pipe:1',
  ];
  const command = withNice('ffmpeg', args);
  const child = execa(command.file, command.args, {
    buffer: false,
    reject: false,
    stdin: fromPipe ? 'pipe' : 'ignore',
  });

  let failure: Error | null = null;
  let killed = false;
  let stderrTail = '';
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    stderrTail = (stderrTail + chunk).slice(-1000);
  });

  const kill = () => {
    killed = true;
    if (fromPipe) input.destroy();
    child.kill('SIGKILL');
  };

  if (fromPipe && child.stdin) {
    child.stdin.on('error', () => {
      // ffmpegが先に終了した場合のEPIPEは無視する
    });
    input.on('error', (error) => {
      failure ??= error;
      child.stdin?.destroy();
    });
    input.pipe(child.stdin);
  }

  child.then((result) => {
    if (!killed && result.exitCode !== 0 && !failure) {
      failure = new Error(`ffmpegが異常終了しました: ${stderrTail.trim().split('\n').pop() ?? ''}`);
    }
  });

  return {
    stream: child.stdout as Readable,
    failure: () => failure,
    kill,
  };
}
