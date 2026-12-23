import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { MusicFileInfo } from '../types.js';
import { chunkLines, countArtists, formatMusicPage, paginate, titleFromFilename } from './library.js';

function file(index: number, extra: Partial<MusicFileInfo> = {}): MusicFileInfo {
  return { index, filename: `song${index}.mp3`, path: `/m/song${index}.mp3`, size: 1024 * 1024, ...extra };
}

describe('paginate', () => {
  const items = Array.from({ length: 25 }, (_, i) => i + 1);

  it('1始まりのページで切り出し、総ページ数を返す', () => {
    assert.deepEqual(paginate(items, 1), { items: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], page: 1, totalPages: 3 });
    assert.deepEqual(paginate(items, 3).items, [21, 22, 23, 24, 25]);
  });

  it('範囲外・不正な値は範囲内に収める', () => {
    assert.equal(paginate(items, 0).page, 1);
    assert.equal(paginate(items, -5).page, 1);
    assert.equal(paginate(items, 99).page, 3);
    assert.equal(paginate(items, Number.NaN).page, 1);
    assert.equal(paginate(items, 2.7).page, 2);
  });

  it('空でも1ページとして扱う', () => {
    assert.deepEqual(paginate([], 1), { items: [], page: 1, totalPages: 1 });
  });
});

describe('formatMusicPage', () => {
  const files = Array.from({ length: 12 }, (_, i) =>
    file(i + 1, i === 0 ? { title: '曲A', artist: '歌手A', album: 'アルバムA' } : {})
  );

  it('Discord向けは番号を太字にし、次のページを案内する', () => {
    const text = formatMusicPage(files, 1, { markdown: true, nextHint: (n) => `/list page:${n}` });
    assert.match(text, /全 12 曲\) ページ 1\/2/);
    assert.match(text, /\*\*1\.\*\* song1\.mp3/);
    assert.match(text, /🎵 曲A \| 👤 歌手A \| 💿 アルバムA/);
    assert.match(text, /次のページ: \/list page:2/);
    assert.equal(text.includes('song11.mp3'), false);
  });

  it('LINE向けは太字にせず、最後のページでは次を案内しない', () => {
    const text = formatMusicPage(files, 2, { markdown: false, nextHint: (n) => `list page=${n}` });
    assert.match(text, /ページ 2\/2/);
    assert.match(text, /^11\. song11\.mp3$/m);
    assert.equal(text.includes('**'), false);
    assert.equal(text.includes('次のページ'), false);
  });
});

describe('countArtists', () => {
  it('曲数の多い順、同数なら名前順。アーティスト未設定は Unknown Artist', () => {
    const files = [
      file(1, { artist: 'B' }),
      file(2, { artist: 'A' }),
      file(3, { artist: 'B' }),
      file(4),
      file(5, { artist: 'C' }),
    ];
    assert.deepEqual(countArtists(files), [
      ['B', 2],
      ['A', 1],
      ['C', 1],
      ['Unknown Artist', 1],
    ]);
  });
});

describe('chunkLines', () => {
  it('上限を超えないように分け、行は途中で切らない', () => {
    const lines = Array.from({ length: 100 }, (_, i) => `${i + 1}. ${'あ'.repeat(40)}`);
    const chunks = chunkLines('見出し\n\n', lines, 500);
    assert.ok(chunks.length > 1);
    for (const chunk of chunks) assert.ok(chunk.length <= 500);
    assert.ok(chunks[0].startsWith('見出し'));
    assert.equal(chunks.join('\n').split('\n').filter((l) => /^\d+\./.test(l)).length, 100);
  });

  it('空の一覧でも見出しだけを返す', () => {
    assert.deepEqual(chunkLines('見出し', []), ['見出し']);
  });
});

describe('titleFromFilename', () => {
  it('拡張子だけを外す（途中の .mp3 は残す）', () => {
    assert.equal(titleFromFilename('曲名.mp3'), '曲名');
    assert.equal(titleFromFilename('a.mp3 remix.mp3'), 'a.mp3 remix');
  });
});
