import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { PassThrough, Readable } from 'stream';
import {
  TailReader,
  TailRewindError,
  abortActiveDownloads,
  checkRejection,
  chooseDeliveryMode,
  describeYtDlpError,
  fetchPlaylistInfo,
  fetchSearchInfo,
  fetchVideoInfo,
  pickExtension,
  spawnFfmpeg,
  startDownload,
  fetchRelated,
  fetchSearchList,
  toAudioTags,
  toCacheMeta,
  withNice,
  type ChildLike,
  type SpawnFn,
  type WriterStatus,
} from './fetcher.js';

const ID = 'dQw4w9WgXcQ';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function fakeChild() {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let exit!: (code: number) => void;
  const exited = new Promise<number>((resolve) => {
    exit = resolve;
  });
  const child: ChildLike = {
    stdout,
    stderr,
    exited,
    kill: () => exit(-1),
  };
  return { child, stdout, stderr, exit };
}

describe('純粋関数', () => {
  it('withNice: Linuxでは nice を付け、Windowsでは付けない', () => {
    assert.deepEqual(withNice('yt-dlp', ['-j'], 'linux'), { file: 'nice', args: ['-n', '10', 'yt-dlp', '-j'] });
    assert.deepEqual(withNice('yt-dlp', ['-j'], 'win32'), { file: 'yt-dlp', args: ['-j'] });
  });

  it('chooseDeliveryMode: https + webm/opus は tail、それ以外は wait', () => {
    assert.equal(chooseDeliveryMode({ protocol: 'https', ext: 'webm', acodec: 'opus' }), 'tail');
    assert.equal(chooseDeliveryMode({ protocol: 'https', acodec: 'opus' }), 'tail');
    assert.equal(chooseDeliveryMode({ protocol: 'https', ext: 'webm' }), 'tail');
    assert.equal(chooseDeliveryMode({ protocol: 'https', ext: 'm4a', acodec: 'mp4a.40.2' }), 'wait');
    assert.equal(chooseDeliveryMode({ protocol: 'm3u8_native', ext: 'mp4', acodec: 'mp4a.40.2' }), 'wait');
    assert.equal(chooseDeliveryMode({ protocol: 'http_dash_segments', ext: 'webm', acodec: 'opus' }), 'wait');
    assert.equal(chooseDeliveryMode({}), 'wait');
  });

  it('pickExtension: 対応する拡張子はそのまま、それ以外は webm', () => {
    assert.equal(pickExtension({ ext: 'm4a' }), 'm4a');
    assert.equal(pickExtension({ ext: 'webm' }), 'webm');
    assert.equal(pickExtension({ ext: 'MP4' }), 'mp4');
    assert.equal(pickExtension({ ext: 'flv' }), 'webm');
    assert.equal(pickExtension({}), 'webm');
  });

  it('checkRejection: ライブ・公開前・長さ超過を拒否する', () => {
    assert.match(checkRejection({ is_live: true }, 7200) ?? '', /ライブ/);
    assert.match(checkRejection({ live_status: 'is_live' }, 7200) ?? '', /ライブ/);
    assert.match(checkRejection({ live_status: 'is_upcoming' }, 7200) ?? '', /公開前/);
    assert.match(checkRejection({ duration: 7201 }, 7200) ?? '', /上限（120分）/);
    assert.equal(checkRejection({ duration: 7200 }, 7200), null);
    assert.equal(checkRejection({ live_status: 'was_live', duration: 300 }, 7200), null);
    assert.equal(checkRejection({}, 7200), null);
  });

  it('describeYtDlpError: 既知のエラーを日本語にする', () => {
    assert.equal(describeYtDlpError('ERROR: [youtube] x: Private video. Sign in'), '非公開の動画です');
    assert.equal(describeYtDlpError('ERROR: [youtube] x: Video unavailable'), '動画が削除されたか、利用できません');
    assert.match(describeYtDlpError('ERROR: Requested format is not available'), /yt-dlpの更新/);
    assert.equal(describeYtDlpError(''), 'yt-dlpの実行に失敗しました');
    assert.equal(describeYtDlpError('WARNING: x\nERROR: something odd'), 'something odd');
  });

  it('toCacheMeta: 欠けた値を補う', () => {
    assert.deepEqual(toCacheMeta({ id: ID, duration: 12.7, channel: 'ch' }), {
      title: 'Unknown Title',
      uploader: 'ch',
      duration: 12,
      thumbnail: undefined,
      webpage_url: undefined,
      tags: {
        title: 'Unknown Title',
        artist: 'ch',
        album: undefined,
        albumArtist: undefined,
        genre: undefined,
        date: undefined,
      },
    });
  });

  it('toAudioTags: YouTube Musicの曲情報を投稿者名より優先する', () => {
    const tags = toAudioTags({
      id: ID,
      title: '曲 (Official Video)',
      track: '曲',
      artist: '',
      artists: ['A', 'B'],
      uploader: 'A - Topic',
      album: 'アルバム',
      categories: ['Music'],
      upload_date: '20260102',
    });
    assert.deepEqual(tags, {
      title: '曲',
      artist: 'A, B',
      album: 'アルバム',
      albumArtist: undefined,
      genre: 'Music',
      date: '20260102',
    });
  });
});

describe('TailReader', () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(join(tmpdir(), 'tj-tail-'));
    file = join(dir, 'a.dl');
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('追記されるファイルを最後まで読み切り、書き込み終了でEOFになる', async () => {
    const status: WriterStatus = { state: 'running' };
    const reader = new TailReader(file, () => status, { pollMs: 5, chunkSize: 4 });
    const result = readAll(reader);

    // ファイルがまだ無い状態から始め、少しずつ追記する
    await sleep(20);
    await fs.writeFile(file, 'hello ');
    await sleep(20);
    await fs.appendFile(file, 'tail ');
    await sleep(20);
    await fs.appendFile(file, 'world');
    status.state = 'done';

    assert.equal((await result).toString(), 'hello tail world');
  });

  it('書き込み中は待ち、末尾でEOFにしない', async () => {
    await fs.writeFile(file, 'abc');
    const status: WriterStatus = { state: 'running' };
    const reader = new TailReader(file, () => status, { pollMs: 5 });
    let ended = false;
    reader.on('end', () => {
      ended = true;
    });
    reader.resume();
    await sleep(60);
    assert.equal(ended, false);
    status.state = 'done';
    await sleep(60);
    assert.equal(ended, true);
  });

  it('done になった時点の最後の書き込みも取りこぼさない', async () => {
    await fs.writeFile(file, 'abc');
    const status: WriterStatus = { state: 'running' };
    const reader = new TailReader(file, () => status, { pollMs: 5 });
    const result = readAll(reader);
    await sleep(15);
    await fs.appendFile(file, 'def');
    status.state = 'done';
    assert.equal((await result).toString(), 'abcdef');
  });

  it('書き込み側が失敗したらエラーで終端する', async () => {
    await fs.writeFile(file, 'abc');
    const status: WriterStatus = { state: 'running' };
    const reader = new TailReader(file, () => status, { pollMs: 5 });
    const result = readAll(reader);
    await sleep(15);
    status.state = 'failed';
    status.error = new Error('yt-dlpが失敗');
    await assert.rejects(result, /yt-dlpが失敗/);
  });

  it('ファイルが縮んだら巻き戻りとして検出する', async () => {
    await fs.writeFile(file, 'abcdefghij');
    const status: WriterStatus = { state: 'running' };
    const reader = new TailReader(file, () => status, { pollMs: 5 });
    // 検知が早い場合に備え、先に結果の受け取りを仕込む
    const outcome = readAll(reader).then(
      () => null,
      (error: Error) => error
    );
    await sleep(30);
    await fs.writeFile(file, 'xy'); // 先頭から書き直された
    assert.ok((await outcome) instanceof TailRewindError);
  });

  it('読み始める前に .dl がrenameされていても、完成後のパスから読める', async () => {
    const finalPath = join(dir, 'a.webm');
    await fs.writeFile(finalPath, 'complete-audio');
    const status: WriterStatus = { state: 'done' };
    const reader = new TailReader(file, () => status, { pollMs: 5, fallbackPath: finalPath });
    assert.equal((await readAll(reader)).toString(), 'complete-audio');
  });

  it('完了したのにファイルが無ければエラー', async () => {
    const status: WriterStatus = { state: 'done' };
    const reader = new TailReader(file, () => status, { pollMs: 5 });
    await assert.rejects(readAll(reader), /見つかりません/);
  });

  it('destroy でファイルを閉じてタイマーを止める', async () => {
    await fs.writeFile(file, 'abc');
    const status: WriterStatus = { state: 'running' };
    const reader = new TailReader(file, () => status, { pollMs: 5 });
    reader.resume();
    await sleep(20);
    reader.destroy();
    await sleep(20);
    assert.equal(reader.destroyed, true);
  });
});

describe('startDownload', () => {
  it('メタ情報がダウンロード完了より先に取れる', async () => {
    const fake = fakeChild();
    let spawnedArgs: string[] = [];
    const spawn: SpawnFn = (_file, args) => {
      spawnedArgs = args;
      return fake.child;
    };

    const handle = startDownload(ID, '/cache/x.dl', spawn);
    fake.stdout.write(JSON.stringify({ id: ID, title: 'T', ext: 'webm', acodec: 'opus', protocol: 'https' }) + '\n');
    const info = await handle.info;
    assert.equal(info.title, 'T');
    assert.equal(handle.status().state, 'running');

    fake.exit(0);
    await handle.done;
    assert.equal(handle.status().state, 'done');

    // 設計書 6.3 の主な引数
    assert.ok(spawnedArgs.includes('--no-part'));
    assert.ok(spawnedArgs.includes('--no-simulate'));
    assert.ok(spawnedArgs.includes('--no-playlist'));
    assert.equal(spawnedArgs[spawnedArgs.indexOf('-f') + 1], 'bestaudio[acodec=opus]/bestaudio/best');
    assert.equal(spawnedArgs[spawnedArgs.indexOf('-o') + 1], '/cache/x.dl');
    assert.equal(spawnedArgs.at(-1), `https://www.youtube.com/watch?v=${ID}`);
  });

  it('JSONが分割して届いても改行までつなげて解釈する', async () => {
    const fake = fakeChild();
    const handle = startDownload(ID, '/cache/x.dl', () => fake.child);
    const json = JSON.stringify({ id: ID, title: 'split' });
    fake.stdout.write(json.slice(0, 5));
    fake.stdout.write(json.slice(5) + '\n');
    assert.equal((await handle.info).title, 'split');
    fake.exit(0);
    await handle.done;
  });

  it('異常終了ではエラーメッセージを日本語にして、状態を failed にする', async () => {
    const fake = fakeChild();
    const handle = startDownload(ID, '/cache/x.dl', () => fake.child);
    fake.stderr.write('ERROR: [youtube] x: Private video\n');
    await sleep(5);
    fake.exit(1);
    await assert.rejects(handle.info, /非公開/);
    await assert.rejects(handle.done, /非公開/);
    assert.equal(handle.status().state, 'failed');
  });

  it('メタ情報を出さずに終了したら失敗', async () => {
    const fake = fakeChild();
    const handle = startDownload(ID, '/cache/x.dl', () => fake.child);
    fake.exit(0);
    await assert.rejects(handle.info, /メタ情報を出力しませんでした/);
  });

  it('abort で中止され、failed になる', async () => {
    const fake = fakeChild();
    const handle = startDownload(ID, '/cache/x.dl', () => fake.child);
    handle.abort();
    await assert.rejects(handle.done, /中止/);
    assert.equal(handle.status().state, 'failed');
  });

  it('abortActiveDownloads は実行中のダウンロードをすべて止める', async () => {
    const first = fakeChild();
    const second = fakeChild();
    const a = startDownload(ID, '/cache/a.dl', () => first.child);
    const b = startDownload('bbbbbbbbbbb', '/cache/b.dl', () => second.child);
    abortActiveDownloads();
    await assert.rejects(a.done, /中止/);
    await assert.rejects(b.done, /中止/);
  });

  it('不正な動画IDは起動前に拒否する', () => {
    assert.throws(() => startDownload('../evil', '/cache/x.dl', () => fakeChild().child), /不正な動画ID/);
  });
});

describe('メタ情報の取得', () => {
  function jsonSpawn(lines: string[], code = 0, stderr = ''): { spawn: SpawnFn; args: () => string[] } {
    let captured: string[] = [];
    const spawn: SpawnFn = (_file, args) => {
      captured = args;
      const fake = fakeChild();
      setImmediate(() => {
        if (stderr) fake.stderr.write(stderr);
        for (const line of lines) fake.stdout.write(line + '\n');
        fake.exit(code);
      });
      return fake.child;
    };
    return { spawn, args: () => captured };
  }

  it('fetchVideoInfo: 動画1本のメタ情報', async () => {
    const { spawn, args } = jsonSpawn([JSON.stringify({ id: ID, title: 'T', duration: 100 })]);
    const info = await fetchVideoInfo(ID, spawn);
    assert.equal(info.title, 'T');
    assert.ok(args().includes('--no-playlist'));
    assert.ok(args().includes('--js-runtimes'));
  });

  it('fetchVideoInfo: 失敗は日本語のエラーになる', async () => {
    const { spawn } = jsonSpawn([], 1, 'ERROR: Private video');
    await assert.rejects(fetchVideoInfo(ID, spawn), /非公開/);
  });

  it('fetchSearchInfo: 検索語は ytsearch1: 付きの1引数として渡す', async () => {
    const { spawn, args } = jsonSpawn([JSON.stringify({ id: ID, title: 'hit' })]);
    const info = await fetchSearchInfo('--exec evil', spawn);
    assert.equal(info.id, ID);
    assert.equal(args().at(-1), 'ytsearch1:--exec evil');
  });

  it('fetchSearchInfo: 結果が無ければエラー', async () => {
    const { spawn } = jsonSpawn([]);
    await assert.rejects(fetchSearchInfo('nothing', spawn), /見つかりません/);
  });

  it('fetchRelated・fetchSearchList: 動画以外を除き、件数を指定する', async () => {
    const lines = [JSON.stringify({ id: ID }), JSON.stringify({ id: 'UCchannel' })];
    const related = jsonSpawn(lines);
    assert.deepEqual(await fetchRelated(ID, 25, related.spawn), [{ id: ID }]);
    assert.equal(related.args().at(-1), `https://www.youtube.com/watch?v=${ID}&list=RD${ID}`);
    await assert.rejects(fetchRelated('../evil', 25, related.spawn), /不正な動画ID/);
    const search = jsonSpawn(lines);
    assert.equal((await fetchSearchList('曲', 5, search.spawn)).length, 1);
    assert.equal(search.args().at(-1), 'ytsearch5:曲');
  });

  it('fetchPlaylistInfo: 削除済み・非公開・不正なIDを除く', async () => {
    const { spawn, args } = jsonSpawn([
      JSON.stringify({ id: 'aaaaaaaaaaa', title: 'ok' }),
      JSON.stringify({ id: 'bbbbbbbbbbb', title: '[Deleted video]' }),
      JSON.stringify({ id: 'ccccccccccc', title: '[Private video]' }),
      JSON.stringify({ id: 'bad', title: 'x' }),
      JSON.stringify({ id: 'ddddddddddd', title: 'ok2' }),
    ]);
    const entries = await fetchPlaylistInfo('PLabc_1', 50, spawn);
    assert.deepEqual(
      entries.map((e) => e.id),
      ['aaaaaaaaaaa', 'ddddddddddd']
    );
    assert.equal(args()[args().indexOf('--playlist-end') + 1], '50');
  });

  it('fetchPlaylistInfo: 不正なプレイリストIDは拒否する', async () => {
    await assert.rejects(fetchPlaylistInfo('a b;c', 10), /不正なプレイリストID/);
  });
});

function ffmpegAvailable(): boolean {
  try {
    const encoders = execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' });
    return /libopus/.test(encoders);
  } catch {
    return false;
  }
}

describe('spawnFfmpeg（ffmpegとlibopusがある環境のみ）', { skip: !ffmpegAvailable() }, () => {
  let dir: string;
  let source: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(join(tmpdir(), 'tj-ffmpeg-'));
    source = join(dir, 'tone.webm');
    execFileSync(
      'ffmpeg',
      ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'libopus', source],
      { stdio: 'ignore' }
    );
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('ファイルを Ogg/Opus に変換する', async () => {
    const ffmpeg = spawnFfmpeg(source);
    const output = await readAll(ffmpeg.stream);
    assert.equal(output.subarray(0, 4).toString(), 'OggS');
    assert.ok(output.length > 1000);
    assert.equal(ffmpeg.failure(), null);
  });

  it('標準入力（追いかけ再生と同じ経路）からも変換できる', async () => {
    const ffmpeg = spawnFfmpeg(Readable.from([await fs.readFile(source)]));
    const output = await readAll(ffmpeg.stream);
    assert.equal(output.subarray(0, 4).toString(), 'OggS');
    assert.equal(ffmpeg.failure(), null);
  });

  it('開始位置を指定すると、その分だけ短くなる（ファイル・標準入力とも）', async () => {
    const size = async (input: string | Readable, startSec: number) =>
      (await readAll(spawnFfmpeg(input, startSec).stream)).length;
    const full = await size(source, 0);
    assert.ok((await size(source, 0.8)) < full * 0.5);
    assert.ok((await size(Readable.from([await fs.readFile(source)]), 0.8)) < full * 0.5);
  });

  it('入力が壊れていれば失敗として記録される', async () => {
    await fs.writeFile(join(dir, 'bad.webm'), 'not audio');
    const ffmpeg = spawnFfmpeg(join(dir, 'bad.webm'));
    await readAll(ffmpeg.stream);
    await sleep(100);
    assert.ok(ffmpeg.failure());
  });

  it('kill で止められる', async () => {
    const ffmpeg = spawnFfmpeg(source);
    ffmpeg.kill();
    await readAll(ffmpeg.stream).catch(() => {});
    assert.equal(ffmpeg.failure(), null);
  });
});
