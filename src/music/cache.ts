import { promises as fs } from 'fs';
import { join } from 'path';
import { isValidVideoId } from './resolver.js';

/**
 * 音声キャッシュ（設計書 7章）
 *
 * - `<videoId>.<ext>`  音声（完成品）
 * - `<videoId>.json`   メタ情報。音声のrename後に書く「完成の印」
 * - `<videoId>.dl`     ダウンロード中
 * - `<videoId>.json.tmp` JSONの書き込み途中
 */

export const AUDIO_EXTENSIONS = ['webm', 'opus', 'm4a', 'mp4'] as const;
export type AudioExtension = (typeof AUDIO_EXTENSIONS)[number];

/** 放置されたファイルとみなすまでの時間 */
export const STALE_MS = 60 * 60 * 1000;

/** MP3として保存するときに埋め込むタグ（yt-dlp の --embed-metadata と同じ選び方） */
export interface AudioTags {
  title: string;
  artist: string;
  album?: string;
  albumArtist?: string;
  genre?: string;
  /** YYYYMMDD */
  date?: string;
}

export interface CacheMeta {
  id: string;
  title: string;
  uploader: string;
  duration: number;
  thumbnail?: string;
  webpage_url?: string;
  /** 無いのは、この項目を加える前に作られたキャッシュ（/save で使えない） */
  tags?: AudioTags;
  /** 音声ファイル名（`<videoId>.<ext>`） */
  file: string;
  cachedAt: number;
}

export type CacheMetaInput = Omit<CacheMeta, 'id' | 'file' | 'cachedAt'>;

export interface CacheEntry {
  videoId: string;
  filePath: string;
  meta: CacheMeta;
}

export interface CleanupResult {
  deletedFiles: number;
  deletedBytes: number;
  remainingBytes: number;
  /** 保護対象だけで容量上限を超えている */
  overLimit: boolean;
}

export interface CacheOptions {
  ttlMs: number;
  maxBytes: number;
  now?: () => number;
}

type FileKind = 'audio' | 'json' | 'tmp' | 'dl';

interface CacheFile {
  name: string;
  kind: FileKind;
  size: number;
  mtimeMs: number;
}

interface CacheGroup {
  videoId: string;
  files: CacheFile[];
}

const FILE_NAME_REGEX = /^([A-Za-z0-9_-]{11})\.(json\.tmp|json|dl|webm|opus|m4a|mp4)$/;

function kindOf(suffix: string): FileKind {
  if (suffix === 'json') return 'json';
  if (suffix === 'json.tmp') return 'tmp';
  if (suffix === 'dl') return 'dl';
  return 'audio';
}

function isAudioFileName(videoId: string, file: unknown): file is string {
  if (typeof file !== 'string') return false;
  return AUDIO_EXTENSIONS.some((ext) => file === `${videoId}.${ext}`);
}

function isEnoent(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
}

export class MusicCache {
  private readonly now: () => number;
  private lock: Promise<unknown> = Promise.resolve();
  private readonly inflight = new Map<string, Promise<CacheEntry>>();
  private protectedProvider: () => Iterable<string> = () => [];

  constructor(
    readonly dir: string,
    private readonly options: CacheOptions
  ) {
    this.now = options.now ?? Date.now;
  }

  async ensureDir(): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
  }

  /**
   * キャッシュ内のパス。videoIdは必ず検証してから使う（パストラバーサル対策）
   */
  paths(videoId: string): { dl: string; json: string; tmpJson: string; audio: (ext: AudioExtension) => string } {
    if (!isValidVideoId(videoId)) {
      throw new Error(`不正な動画IDです: ${videoId}`);
    }
    return {
      dl: join(this.dir, `${videoId}.dl`),
      json: join(this.dir, `${videoId}.json`),
      tmpJson: join(this.dir, `${videoId}.json.tmp`),
      audio: (ext) => join(this.dir, `${videoId}.${ext}`),
    };
  }

  // --- 実行中のダウンロード ---------------------------------------------------

  getInflight(videoId: string): Promise<CacheEntry> | undefined {
    return this.inflight.get(videoId);
  }

  inflightIds(): string[] {
    return [...this.inflight.keys()];
  }

  /**
   * 実行中のダウンロードとして登録する（完了・失敗で自動的に外れる）
   */
  trackInflight(videoId: string, promise: Promise<CacheEntry>): Promise<CacheEntry> {
    this.inflight.set(videoId, promise);
    const release = () => {
      if (this.inflight.get(videoId) === promise) {
        this.inflight.delete(videoId);
      }
    };
    promise.then(release, release);
    return promise;
  }

  /**
   * 掃除から守る動画ID（再生中・キュー内）を返す関数を設定する
   */
  setProtectedProvider(provider: () => Iterable<string>): void {
    this.protectedProvider = provider;
  }

  // --- 検索・確定 -------------------------------------------------------------

  /**
   * キャッシュを検索する。JSONが「完成の印」。不整合なら残りを削除してミス扱いにする
   */
  lookup(videoId: string): Promise<CacheEntry | null> {
    return this.runExclusive(async () => {
      const paths = this.paths(videoId);

      let raw: string;
      try {
        raw = await fs.readFile(paths.json, 'utf-8');
      } catch (error) {
        if (isEnoent(error)) return null;
        throw error;
      }

      let meta: CacheMeta | null = null;
      try {
        const parsed = JSON.parse(raw) as Partial<CacheMeta>;
        if (parsed && parsed.id === videoId && isAudioFileName(videoId, parsed.file)) {
          meta = parsed as CacheMeta;
        }
      } catch {
        // 壊れたJSONは下で削除する
      }

      if (!meta) {
        await this.removeFile(paths.json);
        return null;
      }

      const filePath = join(this.dir, meta.file);
      try {
        const stat = await fs.stat(filePath);
        if (stat.size > 0) {
          return { videoId, filePath, meta };
        }
      } catch (error) {
        if (!isEnoent(error)) throw error;
      }

      // 音声が欠けている・空ならJSONも消してミス扱い
      await this.removeFile(filePath);
      await this.removeFile(paths.json);
      return null;
    });
  }

  /**
   * 再生のたびに音声とJSONのmtimeを更新する（最終読み取りから7日の判定に使う）
   */
  async touch(entry: CacheEntry): Promise<void> {
    const time = new Date(this.now());
    await Promise.all(
      [entry.filePath, this.paths(entry.videoId).json].map((path) =>
        fs.utimes(path, time, time).catch((error) => {
          if (!isEnoent(error)) throw error;
        })
      )
    );
  }

  /**
   * ダウンロード完了後の確定。`.dl` を音声にrenameしてから、JSONを書いて完成にする
   */
  commit(videoId: string, ext: AudioExtension, input: CacheMetaInput): Promise<CacheEntry> {
    return this.runExclusive(async () => {
      if (!AUDIO_EXTENSIONS.includes(ext)) {
        throw new Error(`未対応の拡張子です: ${ext}`);
      }
      const paths = this.paths(videoId);
      const audioPath = paths.audio(ext);

      const stat = await fs.stat(paths.dl);
      if (stat.size === 0) {
        throw new Error('ダウンロードしたファイルが空です');
      }

      await fs.rename(paths.dl, audioPath);
      const time = new Date(this.now());
      await fs.utimes(audioPath, time, time);

      const meta: CacheMeta = {
        id: videoId,
        title: input.title,
        uploader: input.uploader,
        duration: input.duration,
        thumbnail: input.thumbnail,
        webpage_url: input.webpage_url,
        tags: input.tags,
        file: `${videoId}.${ext}`,
        cachedAt: this.now(),
      };
      await fs.writeFile(paths.tmpJson, JSON.stringify(meta), 'utf-8');
      await fs.rename(paths.tmpJson, paths.json);

      return { videoId, filePath: audioPath, meta };
    });
  }

  /**
   * 失敗したダウンロードの残骸（`.dl`・`.json.tmp`）を消す
   */
  async discardPartial(videoId: string): Promise<void> {
    const paths = this.paths(videoId);
    await this.removeFile(paths.dl);
    await this.removeFile(paths.tmpJson);
  }

  // --- 掃除 -------------------------------------------------------------------

  /**
   * 掃除（設計書 7.6）。検索・確定とは同時に走らない
   */
  cleanup(): Promise<CleanupResult> {
    return this.runExclusive(() => this.doCleanup());
  }

  private async doCleanup(): Promise<CleanupResult> {
    const now = this.now();
    const protectedIds = new Set<string>([...this.protectedProvider(), ...this.inflightIds()]);
    let groups = await this.scan();

    const result: CleanupResult = { deletedFiles: 0, deletedBytes: 0, remainingBytes: 0, overLimit: false };
    const remove = async (file: CacheFile) => {
      const removed = await this.removeFile(join(this.dir, file.name));
      if (removed) {
        result.deletedFiles++;
        result.deletedBytes += file.size;
      }
    };
    const cacheable = (group: CacheGroup) => group.files.some((f) => f.kind === 'audio' || f.kind === 'json');
    const refTime = (group: CacheGroup) => {
      const audio = group.files.find((f) => f.kind === 'audio');
      const json = group.files.find((f) => f.kind === 'json');
      return (audio ?? json)?.mtimeMs ?? 0;
    };

    // 1. TTL切れの音声＋JSON
    for (const group of groups) {
      if (protectedIds.has(group.videoId) || !cacheable(group)) continue;
      if (now - refTime(group) > this.options.ttlMs) {
        for (const file of group.files.filter((f) => f.kind === 'audio' || f.kind === 'json')) {
          await remove(file);
        }
      }
    }

    // 2. 放置されたファイル（.dl・.json.tmp、音声の無いJSON、JSONの無い音声）
    groups = await this.scan();
    for (const group of groups) {
      if (protectedIds.has(group.videoId)) continue;
      const hasAudio = group.files.some((f) => f.kind === 'audio');
      const hasJson = group.files.some((f) => f.kind === 'json');
      for (const file of group.files) {
        if (now - file.mtimeMs <= STALE_MS) continue;
        const orphan =
          file.kind === 'dl' ||
          file.kind === 'tmp' ||
          (file.kind === 'json' && !hasAudio) ||
          (file.kind === 'audio' && !hasJson);
        if (orphan) await remove(file);
      }
    }

    // 3. 容量上限（mtimeが古い順。保護対象は消さない）
    groups = await this.scan();
    const sizeOf = (group: CacheGroup) => group.files.reduce((sum, f) => sum + f.size, 0);
    let total = groups.reduce((sum, group) => sum + sizeOf(group), 0);

    if (total > this.options.maxBytes) {
      const candidates = groups
        .filter((group) => !protectedIds.has(group.videoId) && cacheable(group))
        .sort((a, b) => refTime(a) - refTime(b));
      for (const group of candidates) {
        if (total <= this.options.maxBytes) break;
        for (const file of group.files) {
          await remove(file);
        }
        total -= sizeOf(group);
      }
    }

    result.remainingBytes = Math.max(total, 0);
    result.overLimit = result.remainingBytes > this.options.maxBytes;
    return result;
  }

  // --- 内部 -------------------------------------------------------------------

  private async scan(): Promise<CacheGroup[]> {
    let names: string[];
    try {
      names = await fs.readdir(this.dir);
    } catch (error) {
      if (isEnoent(error)) return [];
      throw error;
    }

    const groups = new Map<string, CacheGroup>();
    for (const name of names) {
      const match = FILE_NAME_REGEX.exec(name);
      if (!match) continue;
      try {
        const stat = await fs.stat(join(this.dir, name));
        if (!stat.isFile()) continue;
        const group = groups.get(match[1]) ?? { videoId: match[1], files: [] };
        group.files.push({ name, kind: kindOf(match[2]), size: stat.size, mtimeMs: stat.mtimeMs });
        groups.set(match[1], group);
      } catch (error) {
        if (!isEnoent(error)) throw error;
      }
    }
    return [...groups.values()];
  }

  private async removeFile(path: string): Promise<boolean> {
    try {
      await fs.unlink(path);
      return true;
    } catch (error) {
      if (isEnoent(error)) return false;
      throw error;
    }
  }

  private runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.lock.then(task, task);
    this.lock = run.catch(() => undefined);
    return run;
  }
}
