import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findPastedYouTube, parseBooleanEnv } from './urlPaste.js';

describe('findPastedYouTube', () => {
  it('YouTube以外のURLには反応しない（I-07）', () => {
    assert.equal(findPastedYouTube('これ見て https://example.com/page'), null);
    assert.equal(findPastedYouTube('URLなし'), null);
  });

  it('動画のURLを正規化する', () => {
    assert.deepEqual(findPastedYouTube('https://youtu.be/dQw4w9WgXcQ'), {
      playlistUrl: null,
      videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      isVideo: false,
    });
  });

  it('YouTube以外のURLの後ろにあるYouTubeのURLも見つける', () => {
    const found = findPastedYouTube('https://example.com と https://music.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.equal(found?.videoUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  it('プレイリストのURLと「動画」の指定', () => {
    const found = findPastedYouTube('動画で https://www.youtube.com/playlist?list=PL1234567890');
    assert.equal(found?.playlistUrl, 'https://www.youtube.com/playlist?list=PL1234567890');
    assert.equal(found?.isVideo, true);
  });

  it('list= が付いた動画のURLは、その1曲だけを保存する（I-20）', () => {
    for (const url of [
      'https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVMdQw4w9WgXcQ',
      'https://www.youtube.com/watch?list=PL1234567890&v=dQw4w9WgXcQ&index=3',
      'https://youtu.be/dQw4w9WgXcQ?list=PL1234567890',
    ]) {
      assert.deepEqual(
        findPastedYouTube(url),
        { playlistUrl: null, videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', isVideo: false },
        url
      );
    }
  });

  it('動画IDの無いURLとプレイリストのページは、プレイリストとして扱う', () => {
    for (const url of [
      'https://www.youtube.com/watch?list=PL1234567890',
      'https://www.youtube.com/playlist?v=dQw4w9WgXcQ&list=PL1234567890',
      'https://www.youtube.com/embed/videoseries?list=PL1234567890',
    ]) {
      const found = findPastedYouTube(url);
      assert.equal(found?.playlistUrl, 'https://www.youtube.com/playlist?list=PL1234567890', url);
      assert.equal(found?.videoUrl, null, url);
    }
  });
});

describe('parseBooleanEnv', () => {
  it('未設定・空は既定値', () => {
    assert.equal(parseBooleanEnv(undefined, true), true);
    assert.equal(parseBooleanEnv('  ', false), false);
  });

  it('false / 0 / no / off（大文字小文字・空白は無視）で無効、それ以外は有効', () => {
    for (const value of ['false', 'FALSE', ' 0 ', 'no', 'Off']) {
      assert.equal(parseBooleanEnv(value, true), false, value);
    }
    for (const value of ['true', '1', 'yes', 'on']) {
      assert.equal(parseBooleanEnv(value, false), true, value);
    }
  });
});
