import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { PassThrough } from 'stream';
import { MusicCache } from './cache.js';
import { loadMusicConfig } from './config.js';
import type { SpawnFn } from './fetcher.js';
import { INFO_MAX_ENTRIES, INFO_TTL_MS, InfoStore } from './infoStore.js';
import { SourceOpener } from './source.js';

const ID = 'dQw4w9WgXcQ';
const INFO = {
  id: ID,
  title: '曲名',
  uploader: '歌手',
  duration: 100,
  ext: 'webm',
  acodec: 'opus',
  protocol: 'https',
  formats: [{ format_id: '251' }],
  automatic_captions: { ja: ['大きい'] },
};

describe('SourceOpener（取得済みのメタ情報の使い回し）', () => {
  let dir: string;
  let cache: MusicCache;
  let calls: Array<{ args: string[]; input?: string }>;
  let opener: SourceOpener;

  const spawn: SpawnFn = (_file, args, input) => {
    calls.push({ args, input });
    const stdout = new PassThrough();
    const output = args.indexOf('-o');
    const exited = (async () => {
      if (output !== -1) await fs.writeFile(args[output + 1], 'audio');
      stdout.end(`${JSON.stringify(INFO)}\n`);
      await new Promise((resolve) => setTimeout(resolve, 10));
      return 0;
    })();
    return { stdout, stderr: new PassThrough(), exited, kill: () => {} };
  };

  beforeEach(async () => {
    dir = await fs.mkdtemp(join(tmpdir(), 'tj-source-'));
    cache = new MusicCache(dir, { ttlMs: 1e9, maxBytes: 1e9 });
    calls = [];
    opener = new SourceOpener(cache, loadMusicConfig({}), spawn);
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  it('追加時の情報を標準入力で渡し、2回目の情報取得を省く', async () => {
    await opener.describe(ID);
    await opener.prefetch(ID);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].input, undefined);
    const { args, input } = calls[1];
    assert.equal(args[args.indexOf('--load-info-json') + 1], '-');
    assert.equal(args.some((arg) => arg.includes('youtube.com')), false);
    const passed = JSON.parse(input!) as Record<string, unknown>;
    assert.equal(passed.title, '曲名');
    assert.deepEqual(passed.formats, INFO.formats);
    assert.equal('automatic_captions' in passed, false);
    assert.equal(Buffer.byteLength(input!), input!.length, 'ASCIIだけ');
  });

  it('情報が無ければURLからダウンロードする', async () => {
    await opener.prefetch(ID);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].args.at(-1), `https://www.youtube.com/watch?v=${ID}`);
    assert.equal(calls[0].input, undefined);
  });

  it('キャッシュ済みの曲の追加では yt-dlp を起動しない', async () => {
    await opener.prefetch(ID);
    calls.length = 0;
    const info = await opener.describe(ID);
    assert.equal(info.title, '曲名');
    assert.equal(info.uploader, '歌手');
    assert.equal(info.duration, 100);
    assert.equal(calls.length, 0);
  });
});

describe('InfoStore', () => {
  it('1回だけ取り出せる', () => {
    const store = new InfoStore();
    store.put(INFO);
    assert.ok(store.take(ID));
    assert.equal(store.take(ID), undefined);
  });

  it('期限切れと、フォーマット一覧の無い情報は使わない', () => {
    let now = 0;
    const store = new InfoStore(() => now);
    store.put(INFO);
    now = INFO_TTL_MS + 1;
    assert.equal(store.take(ID), undefined);
    store.put({ id: ID, title: '一覧の情報' });
    assert.equal(store.size, 0);
  });

  it('上限を超えたら古いものから捨てる', () => {
    const store = new InfoStore();
    const id = (n: number) => String(n).padStart(11, '0');
    for (let i = 0; i <= INFO_MAX_ENTRIES; i++) store.put({ ...INFO, id: id(i) });
    assert.equal(store.size, INFO_MAX_ENTRIES);
    assert.equal(store.take(id(0)), undefined);
    assert.ok(store.take(id(INFO_MAX_ENTRIES)));
  });
});
