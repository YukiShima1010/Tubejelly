import type { Readable } from 'stream';
import type { CacheEntry, CacheMetaInput, MusicCache } from './cache.js';
import type { MusicConfig } from './config.js';
import {
  TailReader,
  TailRewindError,
  checkRejection,
  chooseDeliveryMode,
  fetchRelated,
  fetchVideoInfo,
  pickExtension,
  spawnFfmpeg,
  startDownload,
  toCacheMeta,
  type DownloadHandle,
  type SpawnFn,
  type YtInfo,
} from './fetcher.js';
import { InfoStore } from './infoStore.js';
import type { Track } from './queue.js';

/**
 * 再生ソースの用意（キャッシュの検索・ダウンロード・ffmpegの起動）。設計書 6.2〜6.6
 */

/** 自動再生の候補として見る関連動画の数 */
const RELATED_COUNT = 25;

/** ライブ配信・長さ超過など、再生を拒否する条件に当たった */
export class TrackRejectedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'TrackRejectedError';
  }
}

/** ffmpegへ渡す音声の入力 */
export interface PlaybackInput {
  /** ファイルパス（完成済み。シークできる）または Readable（追いかけ再生） */
  input: string | Readable;
  /** キャッシュ済みの音声から再生している */
  fromCache: boolean;
  /** キャッシュの確定で解決。キャッシュ命中なら解決済み。失敗しても拒否しない */
  completion: Promise<void>;
  meta?: CacheMetaInput;
}

/** 再生中のソース（ffmpegの出力まで含む） */
export interface ActiveSource {
  /** Ogg/Opus。`StreamType.OggOpus` で再生する */
  stream: Readable;
  fromCache: boolean;
  completion: Promise<void>;
  meta?: CacheMetaInput;
  /** 再生を始めた位置（秒）。表示位置に足す */
  startSec: number;
  /** 入力・ffmpegの失敗（なければ null） */
  failure(): Error | null;
  /** 追いかけ読み中にファイルが巻き戻った */
  rewound(): boolean;
  dispose(): void;
}

export interface OpenOptions {
  /** 追いかけ再生をせず、ダウンロードの完了を待つ */
  forceWait: boolean;
  /** 再生を始める位置（秒） */
  startSec: number;
}

interface StartedDownload {
  handle: DownloadHandle;
  info: Promise<YtInfo>;
  completion: Promise<CacheEntry>;
}

function entryMeta(entry: CacheEntry): CacheMetaInput {
  return {
    title: entry.meta.title,
    uploader: entry.meta.uploader,
    duration: entry.meta.duration,
    thumbnail: entry.meta.thumbnail,
    webpage_url: entry.meta.webpage_url,
    tags: entry.meta.tags,
  };
}

export class SourceOpener {
  private readonly infos = new InfoStore();

  constructor(
    private readonly cache: MusicCache,
    private readonly config: MusicConfig,
    private readonly spawn?: SpawnFn
  ) {}

  /**
   * キューに追加する動画のメタ情報。キャッシュ済みならyt-dlpを起動しない。
   * 取得した情報は、続くダウンロードで使い回す
   */
  async describe(videoId: string): Promise<YtInfo> {
    const hit = await this.cache.lookup(videoId);
    if (hit) return { id: videoId, ...entryMeta(hit) };
    const info = await fetchVideoInfo(videoId, this.spawn);
    this.infos.put(info);
    return info;
  }

  /** 関連動画（自動再生の候補） */
  related(videoId: string): Promise<YtInfo[]> {
    return fetchRelated(videoId, RELATED_COUNT, this.spawn);
  }

  /**
   * 再生用の入力を用意する
   * - 実行中のダウンロードがあれば、完了を待つ（合流）
   * - キャッシュ命中ならファイルから、なければダウンロードしながら追いかけ再生する
   * @param forceWait 追いかけ再生をせず、ダウンロード完了を待ってからファイルで再生する
   */
  async open(videoId: string, options: { forceWait?: boolean } = {}): Promise<PlaybackInput> {
    const running = this.cache.getInflight(videoId);
    if (running) {
      return this.fromEntry(await running);
    }

    const hit = await this.cache.lookup(videoId);
    if (hit) {
      await this.cache.touch(hit);
      return this.fromEntry(hit);
    }

    const started = await this.beginDownload(videoId);
    if ('existing' in started) {
      return this.fromEntry(await started.existing);
    }

    const info = await started.info;
    const mode = options.forceWait ? 'wait' : chooseDeliveryMode(info);
    if (mode === 'wait') {
      return this.fromEntry(await started.completion);
    }

    const paths = this.cache.paths(videoId);
    const reader = new TailReader(paths.dl, () => started.handle.status(), {
      fallbackPath: paths.audio(pickExtension(info)),
    });
    return {
      input: reader,
      fromCache: false,
      completion: started.completion.then(
        () => undefined,
        () => undefined
      ),
      meta: toCacheMeta(info),
    };
  }

  /**
   * 先読み。ダウンロードだけを行う（追いかけ読みなし）。完了またはキャッシュ済みで解決する
   */
  async prefetch(videoId: string): Promise<void> {
    if (this.cache.getInflight(videoId)) return;
    if (await this.cache.lookup(videoId)) return;
    const started = await this.beginDownload(videoId);
    await ('existing' in started ? started.existing : started.completion);
  }

  private fromEntry(entry: CacheEntry): PlaybackInput {
    return {
      input: entry.filePath,
      fromCache: true,
      completion: Promise.resolve(),
      meta: entryMeta(entry),
    };
  }

  /**
   * ダウンロードを始めて、実行中として登録する。同じ動画が実行中ならそれを返す
   * （確認から登録までは await を挟まず、重複したダウンロードを防ぐ）
   */
  private async beginDownload(
    videoId: string
  ): Promise<StartedDownload | { existing: Promise<CacheEntry> }> {
    await this.cache.ensureDir();
    const existing = this.cache.getInflight(videoId);
    if (existing) return { existing };

    const paths = this.cache.paths(videoId);
    const handle = startDownload(videoId, paths.dl, this.spawn, this.infos.take(videoId));

    const info = handle.info.then((value) => {
      const reason = checkRejection(value, this.config.maxDurationSec);
      if (reason) {
        handle.abort();
        throw new TrackRejectedError(reason);
      }
      return value;
    });
    info.catch(() => {});

    const completion = (async () => {
      try {
        const value = await info;
        await handle.done;
        return await this.cache.commit(videoId, pickExtension(value), toCacheMeta(value));
      } catch (error) {
        await this.cache.discardPartial(videoId).catch(() => {});
        throw error;
      }
    })();
    this.cache.trackInflight(videoId, completion);
    completion.catch(() => {});

    return { handle, info, completion };
  }
}

/**
 * 入力をffmpegへ渡し、再生できる状態のソースにする（Opusのエンコードはffmpegが行う）
 */
export function createActiveSource(playback: PlaybackInput, startSec = 0): ActiveSource {
  const ffmpeg = spawnFfmpeg(playback.input, startSec);
  return {
    stream: ffmpeg.stream,
    fromCache: playback.fromCache,
    completion: playback.completion,
    meta: playback.meta,
    startSec,
    failure: () => ffmpeg.failure(),
    rewound: () => ffmpeg.failure() instanceof TailRewindError,
    dispose: () => ffmpeg.kill(),
  };
}

/**
 * エンジンへ渡す「トラック → 再生ソース」の関数
 */
export function createSourceFactory(opener: SourceOpener) {
  return async (track: Track, options: OpenOptions): Promise<ActiveSource> => {
    if (!track.videoId) {
      throw new Error('動画IDが未確定のトラックは再生できません');
    }
    // 途中から始めるときは、シークできる完成済みのファイルを使う
    const forceWait = options.forceWait || options.startSec > 0;
    const playback = await opener.open(track.videoId, { forceWait });
    return createActiveSource(playback, options.startSec);
  };
}
