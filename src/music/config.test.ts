import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'path';
import { loadMusicConfig } from './config.js';

describe('loadMusicConfig', () => {
  it('未設定なら既定値になる', () => {
    const warnings: string[] = [];
    const config = loadMusicConfig({}, (m) => warnings.push(m));
    assert.equal(config.cacheDir, join(process.cwd(), 'cache'));
    assert.equal(config.cacheMaxBytes, 2 * 1024 ** 3);
    assert.equal(config.cacheTtlMs, 7 * 24 * 3600 * 1000);
    assert.equal(config.cleanupIntervalMs, 24 * 3600 * 1000);
    assert.equal(config.maxDurationSec, 120 * 60);
    assert.equal(config.queueMax, 200);
    assert.equal(config.playlistMax, 100);
    assert.equal(config.idleLeaveMs, 300_000);
    assert.equal(config.emptyLeaveGraceMs, 0);
    assert.equal(config.debugStats, false);
    assert.deepEqual(warnings, []);
  });

  it('指定した値が反映される（容量は小数のGBも可）', () => {
    const config = loadMusicConfig(
      {
        VC_CACHE_DIR: '/app/cache',
        VC_CACHE_MAX_GB: '0.5',
        VC_CACHE_TTL_DAYS: '3',
        VC_EMPTY_LEAVE_GRACE_SECONDS: '10',
        VC_DEBUG_STATS: 'TRUE',
      },
      () => {}
    );
    assert.equal(config.cacheDir, '/app/cache');
    assert.equal(config.cacheMaxBytes, 512 * 1024 ** 2);
    assert.equal(config.cacheTtlMs, 3 * 24 * 3600 * 1000);
    assert.equal(config.emptyLeaveGraceMs, 10_000);
    assert.equal(loadMusicConfig({}).restoreMs, 600_000);
    assert.equal(loadMusicConfig({ VC_RESTORE_MINUTES: '0' }).restoreMs, 0);
    assert.equal(config.debugStats, true);
  });

  it('数値でない・0以下の値は既定値に戻して警告する', () => {
    const warnings: string[] = [];
    const config = loadMusicConfig(
      {
        VC_CACHE_MAX_GB: 'abc',
        VC_CACHE_TTL_DAYS: '0',
        VC_QUEUE_MAX: '-5',
        VC_PLAYLIST_MAX: '1.5',
        VC_EMPTY_LEAVE_GRACE_SECONDS: '-1',
      },
      (m) => warnings.push(m)
    );
    assert.equal(config.cacheMaxBytes, 2 * 1024 ** 3);
    assert.equal(config.cacheTtlMs, 7 * 24 * 3600 * 1000);
    assert.equal(config.queueMax, 200);
    assert.equal(config.playlistMax, 100);
    assert.equal(config.emptyLeaveGraceMs, 0);
    assert.equal(warnings.length, 5);
  });

  it('空文字は未設定として扱う', () => {
    const warnings: string[] = [];
    const config = loadMusicConfig({ VC_CACHE_MAX_GB: '', VC_CACHE_DIR: '  ' }, (m) => warnings.push(m));
    assert.equal(config.cacheMaxBytes, 2 * 1024 ** 3);
    assert.equal(config.cacheDir, join(process.cwd(), 'cache'));
    assert.deepEqual(warnings, []);
  });
});
