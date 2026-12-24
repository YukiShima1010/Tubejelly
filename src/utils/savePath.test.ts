import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import type { Message } from 'discord.js';
import NodeID3 from 'node-id3';
import { downloadAsMP3 } from './download.js';
import { readTags } from './fileManager.js';
import { renameArtist } from './library.js';
import { organizeFile, setMetadataAndOrganize, updateMetadata } from './metadata.js';
import { readSourceVideoId, resolveDownloadPath } from './savePath.js';

const ID_A = 'AAAAAAAAAAA';
const ID_B = 'BBBBBBBBBBB';
const watchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tubejelly-save-'));
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

async function writeSong(relativePath: string, tags: NodeID3.Tags): Promise<string> {
  const filePath = path.join(dir, relativePath);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, NodeID3.write(tags, Buffer.alloc(4096)) as Buffer);
  return filePath;
}

/** yt-dlp の --embed-metadata と同じ形で、保存元のURLを入れる */
const sourceTags = (id: string): NodeID3.Tags => ({
  userDefinedText: [{ description: 'purl', value: watchUrl(id) }],
});

describe('readSourceVideoId', () => {
  it('purl とコメントのURLから動画IDを読む', async () => {
    assert.equal(await readSourceVideoId(await writeSong('p.mp3', sourceTags(ID_A))), ID_A);
    const comment = { comment: { language: 'und', text: watchUrl(ID_B) } };
    assert.equal(await readSourceVideoId(await writeSong('c.mp3', comment)), ID_B);
  });

  it('説明文のURLは使わない。タグが無い・読めないファイルは null', async () => {
    const description = { userDefinedText: [{ description: 'description', value: watchUrl(ID_A) }] };
    assert.equal(await readSourceVideoId(await writeSong('d.mp3', description)), null);
    assert.equal(await readSourceVideoId(path.join(dir, 'missing.mp3')), null);
  });

  it('メタデータを編集した後も読める', async () => {
    const file = await writeSong('p.mp3', sourceTags(ID_A));
    assert.equal(await updateMetadata(file, { title: '新題名', artist: '歌手' }), true);
    assert.equal(await readSourceVideoId(file), ID_A);
  });
});

describe('resolveDownloadPath', () => {
  const resolve = (id: string) => resolveDownloadPath(dir, '夜明け', '.mp3', id);
  const plain = () => path.join(dir, '夜明け.mp3');
  const withId = (id: string) => path.join(dir, `夜明け [${id}].mp3`);

  it('同名のファイルが無ければ、そのままの名前', async () => {
    assert.deepEqual(await resolve(ID_A), { path: plain(), exists: false });
  });

  it('同じ動画なら保存済み', async () => {
    await writeSong('夜明け.mp3', sourceTags(ID_A));
    assert.deepEqual(await resolve(ID_A), { path: plain(), exists: true });
  });

  it('同名の別の動画なら、動画ID付きの名前で保存する。次からは保存済み', async () => {
    await writeSong('夜明け.mp3', sourceTags(ID_A));
    assert.deepEqual(await resolve(ID_B), { path: withId(ID_B), exists: false });
    await writeSong(`夜明け [${ID_B}].mp3`, sourceTags(ID_B));
    assert.deepEqual(await resolve(ID_B), { path: withId(ID_B), exists: true });
  });

  it('元の名前の曲が消えていても、動画ID付きで保存済みなら重複させない', async () => {
    await writeSong(`夜明け [${ID_B}].mp3`, sourceTags(ID_B));
    assert.deepEqual(await resolve(ID_B), { path: withId(ID_B), exists: true });
  });

  it('保存元が分からない同名のファイル・動画IDが不明な場合は、保存済みとみなす', async () => {
    await writeSong('夜明け.mp3', { title: '夜明け' });
    assert.deepEqual(await resolve(ID_A), { path: plain(), exists: true });
    assert.deepEqual(await resolve('unknown'), { path: plain(), exists: true });
  });
});

describe('downloadAsMP3 の重複判定', () => {
  it('題名の括弧だけが違う保存済みの別の動画を、取り違えない', async () => {
    await writeSong('夜明け.mp3', sourceTags(ID_A));
    await writeSong(`夜明け [${ID_B}].mp3`, sourceTags(ID_B));
    const message = {
      channel: { send: async () => ({ edit: async () => undefined }) },
    } as unknown as Message;
    const result = await downloadAsMP3(
      watchUrl(ID_B),
      { title: '夜明け (Live)', author: '歌手', duration: 1, videoId: ID_B },
      message,
      dir
    );
    assert.equal(result.skipped, true);
    assert.equal(result.filename, `夜明け [${ID_B}].mp3`);
  });
});

describe('曲の移動で既存の曲を上書きしない', () => {
  it('編集後の名前が別の曲と同じなら、番号を付けて両方残す', async () => {
    const existing = await writeSong('歌手/盤/曲.mp3', { title: '元の曲' });
    const before = await fs.readFile(existing);
    const metadata = { title: '曲', artist: '歌手', album: '盤' };

    for (const number of [2, 3]) {
      const other = await writeSong(`other${number}.mp3`, { title: '別の曲' });
      const result = await setMetadataAndOrganize(other, metadata, dir);
      assert.equal(result.success, true);
      assert.equal(result.newPath, path.join(dir, '歌手', '盤', `曲 (${number}).mp3`));
    }
    assert.deepEqual(await fs.readFile(existing), before);
  });

  it('自分自身とは衝突しない（番号付きの曲を同じ名前で編集しても増えない）', async () => {
    const first = await writeSong('歌手/盤/曲.mp3', {});
    const second = await writeSong('歌手/盤/曲 (2).mp3', {});
    assert.equal(await organizeFile(first, '歌手', '盤', '曲', dir), first);
    assert.equal(await organizeFile(second, '歌手', '盤', '曲', dir), second);
  });

  it('大文字小文字だけの変更ができる', async () => {
    const file = await writeSong('A/B/song.mp3', {});
    await organizeFile(file, 'A', 'B', 'Song', dir);
    assert.deepEqual(await fs.readdir(path.join(dir, 'A', 'B')), ['Song.mp3']);
  });

  it('アーティスト名の一括変更でも両方残す', async () => {
    await writeSong('新/盤/曲.mp3', { title: '曲', artist: '新', album: '盤' });
    await writeSong('旧/盤/曲.mp3', { title: '曲', artist: '旧', album: '盤' });
    assert.deepEqual(await renameArtist(dir, '旧', '新'), { targets: 1, success: 1, failed: 0 });
    const files = (await fs.readdir(path.join(dir, '新', '盤'))).sort();
    assert.deepEqual(files, ['曲 (2).mp3', '曲.mp3']);
    assert.equal((await readTags(path.join(dir, '新', '盤', '曲 (2).mp3'))).artist, '新');
  });
});
