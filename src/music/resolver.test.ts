import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyInput, isValidVideoId } from './resolver.js';

const ID = 'dQw4w9WgXcQ';

describe('classifyInput', () => {
  it('watch?v= の動画URL', () => {
    assert.deepEqual(classifyInput(`https://www.youtube.com/watch?v=${ID}`), { kind: 'video', videoId: ID });
  });

  it('youtu.be の短縮URL', () => {
    assert.deepEqual(classifyInput(`https://youtu.be/${ID}?si=abc`), { kind: 'video', videoId: ID });
  });

  it('music.youtube.com の曲URL', () => {
    assert.deepEqual(classifyInput(`https://music.youtube.com/watch?v=${ID}`), { kind: 'video', videoId: ID });
  });

  it('shorts と live', () => {
    assert.deepEqual(classifyInput(`https://www.youtube.com/shorts/${ID}`), { kind: 'video', videoId: ID });
    assert.deepEqual(classifyInput(`https://www.youtube.com/live/${ID}`), { kind: 'video', videoId: ID });
  });

  it('プロトコル省略のURLも受け付ける', () => {
    assert.deepEqual(classifyInput(`youtube.com/watch?v=${ID}`), { kind: 'video', videoId: ID });
    assert.deepEqual(classifyInput(`music.youtube.com/watch?v=${ID}`), { kind: 'video', videoId: ID });
  });

  it('list= が付いた動画URLは動画だけを追加する（ラジオ全体を入れない）', () => {
    assert.deepEqual(classifyInput(`https://music.youtube.com/watch?v=${ID}&list=RDAMVM${ID}`), {
      kind: 'video',
      videoId: ID,
    });
  });

  it('/playlist?list= はプレイリスト', () => {
    assert.deepEqual(classifyInput('https://www.youtube.com/playlist?list=PLabc_123'), {
      kind: 'playlist',
      playlistId: 'PLabc_123',
    });
  });

  it('動画IDが無く list= だけのURLはプレイリスト', () => {
    assert.deepEqual(classifyInput('https://www.youtube.com/watch?list=PLabc_123'), {
      kind: 'playlist',
      playlistId: 'PLabc_123',
    });
  });

  it('YouTubeでも動画・プレイリストを特定できないURLは invalid', () => {
    assert.equal(classifyInput('https://www.youtube.com/').kind, 'invalid');
    assert.equal(classifyInput('https://www.youtube.com/@channel').kind, 'invalid');
  });

  it('SpotifyなどYouTube以外のURLは unsupported', () => {
    assert.equal(classifyInput('https://open.spotify.com/track/abc').kind, 'unsupported');
    assert.equal(classifyInput('open.spotify.com/playlist/abc').kind, 'unsupported');
    assert.equal(classifyInput('spotify:track:abc').kind, 'unsupported');
    assert.equal(classifyInput('https://example.com/a').kind, 'unsupported');
  });

  it('それ以外は検索語（前後の空白は除く）', () => {
    assert.deepEqual(classifyInput('  米津玄師 Lemon  '), { kind: 'search', query: '米津玄師 Lemon' });
  });

  it('11文字の英数字だけの検索語を動画IDと取り違えない', () => {
    assert.deepEqual(classifyInput('Lemonmusic12'), { kind: 'search', query: 'Lemonmusic12' });
    assert.deepEqual(classifyInput('abcdefghijk'), { kind: 'search', query: 'abcdefghijk' });
  });

  it('オプションに見える検索語もそのまま検索語として扱う', () => {
    assert.deepEqual(classifyInput('--exec rm -rf'), { kind: 'search', query: '--exec rm -rf' });
  });

  it('空の入力は invalid', () => {
    assert.equal(classifyInput('   ').kind, 'invalid');
  });
});

describe('isValidVideoId', () => {
  it('11文字の英数字・ハイフン・アンダースコアのみ許可する', () => {
    assert.equal(isValidVideoId(ID), true);
    assert.equal(isValidVideoId('abc-DEF_123'), true);
    assert.equal(isValidVideoId('short'), false);
    assert.equal(isValidVideoId('../../etc/pw'), false);
    assert.equal(isValidVideoId(`${ID}x`), false);
    assert.equal(isValidVideoId('abc def ghi'), false);
  });
});
