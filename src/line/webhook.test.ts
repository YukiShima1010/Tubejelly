import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findLineDownloadTarget } from './webhook.js';

const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const PLAYLIST = 'https://www.youtube.com/playlist?list=PL1234567890';
const BOTH = `${VIDEO}&list=PL1234567890`;

describe('findLineDownloadTarget', () => {
  it('貼り付けと add は、list= が付いていてもその1曲だけ（I-20）', () => {
    for (const text of [BOTH, `動画 ${BOTH}`, `add ${BOTH} title="曲名"`, `/add ${BOTH}`]) {
      assert.deepEqual(findLineDownloadTarget(text), { kind: 'video', url: VIDEO }, text);
    }
  });

  it('add_list は、動画IDが付いていてもプレイリスト全体', () => {
    for (const text of [`add_list ${BOTH} max=10`, `/ADD_LIST ${BOTH}`]) {
      assert.deepEqual(findLineDownloadTarget(text), { kind: 'playlist', url: PLAYLIST }, text);
    }
  });

  it('プレイリストのURLは、貼り付け・add でもプレイリスト', () => {
    for (const text of [PLAYLIST, `add ${PLAYLIST}`, 'youtube.com/watch?list=PL1234567890']) {
      assert.deepEqual(findLineDownloadTarget(text), { kind: 'playlist', url: PLAYLIST }, text);
    }
  });

  it('動画とプレイリストのURLが別々にあれば、プレイリストを優先する（従来どおり）', () => {
    assert.deepEqual(findLineDownloadTarget(`${VIDEO} ${PLAYLIST}`), { kind: 'playlist', url: PLAYLIST });
  });

  it('プロトコルの省略と、URLの後ろの句読点', () => {
    assert.deepEqual(findLineDownloadTarget('youtu.be/dQw4w9WgXcQ.'), { kind: 'video', url: VIDEO });
  });

  it('YouTubeのURLが無ければ null', () => {
    assert.equal(findLineDownloadTarget('https://example.com/watch?v=dQw4w9WgXcQ'), null);
  });
});
