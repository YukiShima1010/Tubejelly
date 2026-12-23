import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { MusicCache, STALE_MS } from './cache.js';

const DAY = 24 * 3600 * 1000;
const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const A = 'aaaaaaaaaaa';
const B = 'bbbbbbbbbbb';
const C = 'ccccccccccc';

let dir: string;
let cache: MusicCache;

function createCache(options: { ttlMs?: number; maxBytes?: number } = {}): MusicCache {
  return new MusicCache(dir, {
    ttlMs: options.ttlMs ?? 7 * DAY,
    maxBytes: options.maxBytes ?? 1024 * 1024,
    now: () => NOW,
  });
}

async function setMtime(name: string, ageMs: number): Promise<void> {
  const time = new Date(NOW - ageMs);
  await fs.utimes(join(dir, name), time, time);
}

/** 完成したキャッシュ（音声＋JSON）を作る */
async function putEntry(videoId: string, ageMs: number, bytes = 100): Promise<void> {
  await fs.writeFile(join(dir, `${videoId}.webm`), Buffer.alloc(bytes));
  await fs.writeFile(
    join(dir, `${videoId}.json`),
    JSON.stringify({ id: videoId, title: 't', uploader: 'u', duration: 10, file: `${videoId}.webm`, cachedAt: NOW })
  );
  await setMtime(`${videoId}.webm`, ageMs);
  await setMtime(`${videoId}.json`, ageMs);
}

async function exists(name: string): Promise<boolean> {
  return fs
    .access(join(dir, name))
    .then(() => true)
    .catch(() => false);
}

beforeEach(async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'tj-cache-'));
  cache = createCache();
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('MusicCache.lookup', () => {
  it('完成したキャッシュはヒットする', async () => {
    await putEntry(A, 0);
    const entry = await cache.lookup(A);
    assert.equal(entry?.videoId, A);
    assert.equal(entry?.filePath, join(dir, `${A}.webm`));
    assert.equal(entry?.meta.title, 't');
  });

  it('JSONが無ければミス（音声だけでは完成扱いにしない）', async () => {
    await fs.writeFile(join(dir, `${A}.webm`), 'data');
    assert.equal(await cache.lookup(A), null);
    assert.equal(await exists(`${A}.webm`), true);
  });

  it('音声が欠けていればJSONを消してミス扱いにする', async () => {
    await putEntry(A, 0);
    await fs.unlink(join(dir, `${A}.webm`));
    assert.equal(await cache.lookup(A), null);
    assert.equal(await exists(`${A}.json`), false);
  });

  it('音声が空ファイルならミス扱いにして両方消す', async () => {
    await putEntry(A, 0, 0);
    assert.equal(await cache.lookup(A), null);
    assert.equal(await exists(`${A}.json`), false);
    assert.equal(await exists(`${A}.webm`), false);
  });

  it('JSONの file 欄が不正（パス区切りなど）ならミス扱いにする', async () => {
    await fs.writeFile(join(dir, `${A}.json`), JSON.stringify({ id: A, file: '../../etc/passwd' }));
    assert.equal(await cache.lookup(A), null);
    assert.equal(await exists(`${A}.json`), false);
  });

  it('壊れたJSONはミス扱いにして削除する', async () => {
    await fs.writeFile(join(dir, `${A}.json`), '{broken');
    assert.equal(await cache.lookup(A), null);
    assert.equal(await exists(`${A}.json`), false);
  });

  it('不正な動画IDは拒否する', async () => {
    await assert.rejects(() => cache.lookup('../../evil'), /不正な動画ID/);
    assert.throws(() => cache.paths('short'), /不正な動画ID/);
  });
});

describe('MusicCache.commit（書き込みの順序）', () => {
  it('.dl を音声にrenameし、その後でJSONが完成する', async () => {
    await fs.writeFile(join(dir, `${A}.dl`), 'audio-data');
    const entry = await cache.commit(A, 'webm', { title: 'T', uploader: 'U', duration: 30 });
    assert.equal(entry.meta.file, `${A}.webm`);
    assert.equal(await exists(`${A}.dl`), false);
    assert.equal(await exists(`${A}.json.tmp`), false);
    assert.equal((await cache.lookup(A))?.meta.title, 'T');
  });

  it('commitの前（ダウンロード中）はミスで、JSONが無いので消されない', async () => {
    await fs.writeFile(join(dir, `${A}.dl`), 'partial');
    assert.equal(await cache.lookup(A), null);
    assert.equal(await exists(`${A}.dl`), true);
  });

  it('空の .dl は確定できない', async () => {
    await fs.writeFile(join(dir, `${A}.dl`), '');
    await assert.rejects(() => cache.commit(A, 'webm', { title: 'T', uploader: 'U', duration: 1 }), /空です/);
  });

  it('未対応の拡張子は拒否する', async () => {
    await fs.writeFile(join(dir, `${A}.dl`), 'x');
    await assert.rejects(
      () => cache.commit(A, 'exe' as never, { title: 'T', uploader: 'U', duration: 1 }),
      /未対応の拡張子/
    );
  });

  it('discardPartial は .dl と .json.tmp を消す', async () => {
    await fs.writeFile(join(dir, `${A}.dl`), 'x');
    await fs.writeFile(join(dir, `${A}.json.tmp`), '{}');
    await cache.discardPartial(A);
    assert.equal(await exists(`${A}.dl`), false);
    assert.equal(await exists(`${A}.json.tmp`), false);
  });
});

describe('MusicCache.touch', () => {
  it('音声とJSONのmtimeを現在時刻に更新する', async () => {
    await putEntry(A, 3 * DAY);
    const entry = await cache.lookup(A);
    assert.ok(entry);
    await cache.touch(entry);
    for (const name of [`${A}.webm`, `${A}.json`]) {
      const stat = await fs.stat(join(dir, name));
      assert.equal(Math.round(stat.mtimeMs / 1000), Math.round(NOW / 1000));
    }
  });
});

describe('MusicCache 実行中のダウンロード', () => {
  it('登録した間は取得でき、完了で外れる', async () => {
    let resolve!: (value: never) => void;
    const promise = new Promise<never>((r) => {
      resolve = r;
    });
    cache.trackInflight(A, promise);
    assert.equal(cache.getInflight(A), promise);
    assert.deepEqual(cache.inflightIds(), [A]);
    resolve({} as never);
    await promise;
    await new Promise((r) => setImmediate(r));
    assert.equal(cache.getInflight(A), undefined);
  });

  it('失敗でも外れる', async () => {
    const promise = Promise.reject(new Error('失敗'));
    cache.trackInflight(A, promise).catch(() => {});
    await new Promise((r) => setImmediate(r));
    assert.equal(cache.getInflight(A), undefined);
  });
});

describe('MusicCache.cleanup', () => {
  it('TTL（最終読み取りから7日）を過ぎたものだけ削除する', async () => {
    await putEntry(A, 8 * DAY);
    await putEntry(B, 6 * DAY);
    const result = await cache.cleanup();
    assert.equal(await exists(`${A}.webm`), false);
    assert.equal(await exists(`${A}.json`), false);
    assert.equal(await exists(`${B}.webm`), true);
    assert.equal(await exists(`${B}.json`), true);
    assert.equal(result.deletedFiles, 2);
  });

  it('再生（touch）するとTTLが延びる', async () => {
    await putEntry(A, 8 * DAY);
    const staleEntry = {
      videoId: A,
      filePath: join(dir, `${A}.webm`),
      meta: {} as never,
    };
    await cache.touch(staleEntry);
    await cache.cleanup();
    assert.equal(await exists(`${A}.webm`), true);
  });

  it('保護対象（再生中・キュー内）はTTLを過ぎても削除しない', async () => {
    await putEntry(A, 30 * DAY);
    cache.setProtectedProvider(() => [A]);
    await cache.cleanup();
    assert.equal(await exists(`${A}.webm`), true);
  });

  it('実行中のダウンロードの .dl は、古くても削除しない', async () => {
    await fs.writeFile(join(dir, `${A}.dl`), 'partial');
    await setMtime(`${A}.dl`, 5 * STALE_MS);
    cache.trackInflight(A, new Promise(() => {}));
    await cache.cleanup();
    assert.equal(await exists(`${A}.dl`), true);
  });

  it('放置された .dl・.json.tmp は削除し、新しいものは残す', async () => {
    await fs.writeFile(join(dir, `${A}.dl`), 'old');
    await fs.writeFile(join(dir, `${A}.json.tmp`), '{}');
    await fs.writeFile(join(dir, `${B}.dl`), 'fresh');
    await setMtime(`${A}.dl`, 2 * STALE_MS);
    await setMtime(`${A}.json.tmp`, 2 * STALE_MS);
    await cache.cleanup();
    assert.equal(await exists(`${A}.dl`), false);
    assert.equal(await exists(`${A}.json.tmp`), false);
    assert.equal(await exists(`${B}.dl`), true);
  });

  it('音声の無いJSON・JSONの無い音声は、1時間以上たっていれば削除する', async () => {
    await fs.writeFile(join(dir, `${A}.json`), '{}');
    await fs.writeFile(join(dir, `${B}.webm`), 'audio');
    await fs.writeFile(join(dir, `${C}.webm`), 'audio');
    await setMtime(`${A}.json`, 2 * STALE_MS);
    await setMtime(`${B}.webm`, 2 * STALE_MS);
    await cache.cleanup();
    assert.equal(await exists(`${A}.json`), false);
    assert.equal(await exists(`${B}.webm`), false);
    assert.equal(await exists(`${C}.webm`), true);
  });

  it('容量上限を超えたら、古い順に削除する', async () => {
    // 1件は音声100B＋JSON約110B。3件で約630B、上限500Bなら最も古い1件だけが消える
    cache = createCache({ maxBytes: 500 });
    await putEntry(A, 3 * DAY, 100);
    await putEntry(B, 2 * DAY, 100);
    await putEntry(C, 1 * DAY, 100);
    const result = await cache.cleanup();
    assert.equal(await exists(`${A}.webm`), false);
    assert.equal(await exists(`${A}.json`), false);
    assert.equal(await exists(`${B}.webm`), true);
    assert.equal(await exists(`${C}.webm`), true);
    assert.equal(result.overLimit, false);
    assert.ok(result.remainingBytes <= 500);
  });

  it('容量の合計に .dl を含めて数える', async () => {
    cache = createCache({ maxBytes: 250 });
    await putEntry(A, 3 * DAY, 100);
    await fs.writeFile(join(dir, `${B}.dl`), Buffer.alloc(200));
    cache.trackInflight(B, new Promise(() => {}));
    await cache.cleanup();
    assert.equal(await exists(`${A}.webm`), false);
    assert.equal(await exists(`${B}.dl`), true);
  });

  it('保護対象だけで上限を超える場合は削除せず overLimit になる', async () => {
    cache = createCache({ maxBytes: 150 });
    await putEntry(A, 3 * DAY, 100);
    await putEntry(B, 2 * DAY, 100);
    cache.setProtectedProvider(() => [A, B]);
    const result = await cache.cleanup();
    assert.equal(await exists(`${A}.webm`), true);
    assert.equal(await exists(`${B}.webm`), true);
    assert.equal(result.overLimit, true);
  });

  it('キャッシュのファイル名でないものには触れない', async () => {
    await fs.writeFile(join(dir, 'README.txt'), 'keep');
    await setMtime('README.txt', 100 * DAY);
    await cache.cleanup();
    assert.equal(await exists('README.txt'), true);
  });

  it('ディレクトリが無くてもエラーにならない', async () => {
    await fs.rm(dir, { recursive: true, force: true });
    const result = await cache.cleanup();
    assert.equal(result.deletedFiles, 0);
    await fs.mkdir(dir, { recursive: true });
  });
});
