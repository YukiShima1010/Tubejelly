import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { parseFile } from 'music-metadata';
import { readSourceVideoId } from '../utils/savePath.js';
import type { CacheEntry } from './cache.js';
import { isThumbnailUrl, saveCachedAsMP3 } from './convert.js';

const ID = 'dQw4w9WgXcQ';

function hasFfmpeg(): boolean {
  try {
    return /libmp3lame/.test(execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf-8' }));
  } catch {
    return false;
  }
}

it('isThumbnailUrl: YouTubeの画像のhttpsだけを許す', () => {
  assert.equal(isThumbnailUrl('https://i.ytimg.com/vi/x/hq.jpg'), true);
  assert.equal(isThumbnailUrl('http://i.ytimg.com/vi/x/hq.jpg'), false);
  assert.equal(isThumbnailUrl('https://evilytimg.com/x'), false);
  assert.equal(isThumbnailUrl('https://127.0.0.1/x'), false);
  assert.equal(isThumbnailUrl('x'), false);
});

describe('saveCachedAsMP3（ffmpegがある環境のみ）', { skip: !hasFfmpeg() }, () => {
  let dir: string;
  let library: string;
  let entry: CacheEntry;
  const info = { title: '曲 (MV)', author: '歌手' };

  beforeEach(async () => {
    dir = await fs.mkdtemp(join(tmpdir(), 'tj-convert-'));
    library = join(dir, 'library');
    await fs.mkdir(library);
    const filePath = join(dir, `${ID}.webm`);
    execFileSync('ffmpeg', [
      '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', '-c:a', 'libopus', filePath,
    ]);
    entry = {
      videoId: ID,
      filePath,
      meta: {
        id: ID,
        title: '曲 (MV)',
        uploader: '歌手',
        duration: 1,
        thumbnail: 'https://i.ytimg.com/vi/x/hq.webp',
        file: `${ID}.webm`,
        cachedAt: 0,
        tags: { title: '曲', artist: '歌手', album: 'アルバム', genre: 'Music', date: '20260102' },
      },
    };
  });
  afterEach(async () => {
    mock.restoreAll();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const respond = (body: Buffer | string) =>
    mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array(Buffer.from(body))));

  it('タグ・画像・動画IDを埋め込み、途中のファイルを残さない', async () => {
    const image = join(dir, 'cover.webp');
    execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=red:s=320x180', '-frames:v', '1', image]);
    respond(await fs.readFile(image));

    const result = await saveCachedAsMP3(entry, info, library);
    assert.equal(result?.filename, '曲.mp3');
    assert.equal(result.skipped, false);
    assert.ok(result.size > 0);
    assert.deepEqual(await fs.readdir(library), ['曲.mp3']);

    const { common, format } = await parseFile(result.path);
    assert.equal(format.codec, 'MPEG 1 Layer 3');
    assert.ok(Math.abs((format.duration ?? 0) - 1) < 0.2);
    assert.equal(common.title, '曲');
    assert.equal(common.artist, '歌手');
    assert.equal(common.album, 'アルバム');
    assert.equal(common.year, 2026);
    assert.equal(common.picture?.length, 1);
    assert.equal(common.picture[0].type, 'Cover (front)');
    assert.equal(await readSourceVideoId(result.path), ID);
  });

  it('保存済みならスキップし、同名の別の動画は名前を分ける', async () => {
    respond('');
    await saveCachedAsMP3(entry, info, library);
    assert.equal((await saveCachedAsMP3(entry, info, library))?.skipped, true);
    const other = await saveCachedAsMP3({ ...entry, videoId: 'bbbbbbbbbbb' }, info, library);
    assert.equal(other?.filename, '曲 [bbbbbbbbbbb].mp3');
  });

  it('画像が壊れていても、画像なしで保存する', async () => {
    respond('not an image');
    const result = await saveCachedAsMP3(entry, info, library);
    assert.equal((await parseFile(result!.path)).common.picture, undefined);
  });

  it('音声が壊れていれば失敗し、何も残さない', async () => {
    respond('');
    await fs.writeFile(entry.filePath, 'broken');
    await assert.rejects(saveCachedAsMP3(entry, info, library));
    assert.deepEqual(await fs.readdir(library), []);
  });

  it('タグの無い古いキャッシュは使わない', async () => {
    entry.meta.tags = undefined;
    assert.equal(await saveCachedAsMP3(entry, info, library), null);
  });
});
