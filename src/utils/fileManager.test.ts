import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import NodeID3 from 'node-id3';
import {
  formatDuration,
  getAllMusicFiles,
  getAllVideoFiles,
  getMusicFileByIndex,
  mapWithConcurrency,
  readTags,
  sanitizeFilename,
} from './fileManager.js';
import { buildTags, organizeFile, updateMetadata } from './metadata.js';

/** ID3タグ付きの小さなファイル（音声データの代わりに0埋め） */
async function writeTagged(filePath: string, tags: NodeID3.Tags): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const body = Buffer.alloc(4096);
  await fs.writeFile(filePath, NodeID3.write(tags, body) as Buffer);
}

describe('音楽ライブラリの読み取り', () => {
  let dir: string;

  before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tubejelly-lib-'));
    await writeTagged(path.join(dir, 'b.mp3'), { title: '曲B', artist: '歌手B', album: 'アルバムB' });
    await writeTagged(path.join(dir, '歌手A', 'アルバムA', 'a.mp3'), { title: '曲A', artist: '歌手A' });
    await fs.writeFile(path.join(dir, 'no-tag.mp3'), Buffer.alloc(128));
    await fs.writeFile(path.join(dir, 'memo.txt'), 'mp3ではない');
    await fs.writeFile(path.join(dir, 'clip.mp4'), Buffer.alloc(10));
  });

  after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('サブフォルダも含めてMP3だけを集め、ファイル名順に番号を振ってタグを読む', async () => {
    const files = await getAllMusicFiles(dir);
    assert.deepEqual(
      files.map((f) => [f.index, f.filename]),
      [
        [1, 'a.mp3'],
        [2, 'b.mp3'],
        [3, 'no-tag.mp3'],
      ]
    );
    assert.equal(files[0].title, '曲A');
    assert.equal(files[0].artist, '歌手A');
    assert.equal(files[0].album, undefined);
    assert.equal(files[1].album, 'アルバムB');
    assert.ok(files[1].size > 0);
  });

  it('タグの無いファイル・壊れたファイルはタグなしで返す（失敗にしない）', async () => {
    const [, , noTag] = await getAllMusicFiles(dir);
    assert.equal(noTag.title, undefined);
    assert.deepEqual(await readTags(path.join(dir, 'memo.txt')), {});
  });

  it('番号で1件を引ける', async () => {
    assert.equal((await getMusicFileByIndex(2, dir))?.filename, 'b.mp3');
    assert.equal(await getMusicFileByIndex(99, dir), null);
  });

  it('動画はMP4だけを集める', async () => {
    const videos = await getAllVideoFiles(dir);
    assert.deepEqual(
      videos.map((v) => v.filename),
      ['clip.mp4']
    );
  });

  it('存在しないフォルダは空の一覧', async () => {
    assert.deepEqual(await getAllMusicFiles(path.join(dir, 'missing')), []);
  });

  it('updateMetadata は指定した項目だけを書き換え、他のタグは残す', async () => {
    const target = path.join(dir, 'b.mp3');
    assert.equal(await updateMetadata(target, { artist: '新しい歌手' }), true);
    const tags = await readTags(target);
    assert.equal(tags.artist, '新しい歌手');
    assert.equal(tags.title, '曲B');
    assert.equal(tags.album, 'アルバムB');
  });
});

describe('buildTags', () => {
  it('未指定の項目は入れない（既存のタグを空で上書きしない）', () => {
    assert.deepEqual(buildTags({ title: 't' }), { title: 't' });
    assert.deepEqual(buildTags({ year: 2024, comment: 'c' }), {
      year: '2024',
      comment: { language: 'jpn', text: 'c' },
    });
  });
});

describe('mapWithConcurrency', () => {
  it('結果の順序を保ち、同時実行数を守る', async () => {
    let running = 0;
    let peak = 0;
    const result = await mapWithConcurrency([5, 1, 4, 2, 3], 2, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, n));
      running--;
      return n * 10;
    });
    assert.deepEqual(result, [50, 10, 40, 20, 30]);
    assert.ok(peak <= 2);
  });

  it('空の配列', async () => {
    assert.deepEqual(await mapWithConcurrency([], 4, async (n: number) => n), []);
  });
});

describe('sanitizeFilename', () => {
  it('「.」「..」を、親フォルダなどを指さない名前にする（I-21）', () => {
    assert.equal(sanitizeFilename('.'), '-');
    assert.equal(sanitizeFilename('..'), '--');
    assert.equal(sanitizeFilename(' .. '), '--');
  });

  it('空になる名前は Unknown にする', () => {
    assert.equal(sanitizeFilename(''), 'Unknown');
    assert.equal(sanitizeFilename(' \u3000 '), 'Unknown');
  });

  it('通常の名前の結果は変えない（保存済みファイルとの重複判定のため）', () => {
    for (const name of ['曲名...', '...Baby One More Time', '...', 'Mr. A', '.hack', 'a..b']) {
      assert.equal(sanitizeFilename(name), name);
    }
    assert.equal(sanitizeFilename(' AC/DC  Live? '), 'AC-DC Live-');
    assert.equal(sanitizeFilename('../..'), '..-..');
  });

  it('アーティスト名・アルバム名が「..」でも、保存先の外へ移動しない（I-21）', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'tubejelly-escape-'));
    try {
      const base = path.join(parent, 'users', 'music');
      await fs.mkdir(base, { recursive: true });
      const source = path.join(base, 'a.mp3');
      await fs.writeFile(source, 'x');
      const moved = await organizeFile(source, '..', '..', '曲', base);
      assert.equal(moved, path.join(base, '--', '--', '曲.mp3'));
      assert.equal(await fs.readFile(path.join(base, '--', '--', '曲.mp3'), 'utf8'), 'x');
    } finally {
      await fs.rm(parent, { recursive: true, force: true });
    }
  });
});

describe('formatDuration', () => {
  it('1時間未満は分:秒、それ以上は時:分:秒', () => {
    assert.equal(formatDuration(0), '0:00');
    assert.equal(formatDuration(65), '1:05');
    assert.equal(formatDuration(3725), '1:02:05');
    assert.equal(formatDuration(-3), '0:00');
    assert.equal(formatDuration(59.9), '0:59');
  });
});
