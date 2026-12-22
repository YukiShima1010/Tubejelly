import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { countHumans, decideEmptyLeave } from './autoLeave.js';

const human = { user: { bot: false } };
const bot = { user: { bot: true } };

describe('countHumans', () => {
  it('Bot以外の人数を数える', () => {
    assert.equal(countHumans([human, bot, human]), 2);
  });

  it('Botだけなら0', () => {
    assert.equal(countHumans([bot]), 0);
    assert.equal(countHumans([]), 0);
  });

  it('Map の values のような反復可能なものも受け付ける', () => {
    const members = new Map([
      ['1', human],
      ['2', bot],
    ]);
    assert.equal(countHumans(members.values()), 1);
  });
});

describe('decideEmptyLeave', () => {
  it('人間が残っていれば退出しない', () => {
    assert.equal(decideEmptyLeave(1, 0), 'stay');
    assert.equal(decideEmptyLeave(3, 10_000), 'stay');
  });

  it('全員いなくなり、猶予が0ならすぐ退出する', () => {
    assert.equal(decideEmptyLeave(0, 0), 'leave-now');
  });

  it('全員いなくなり、猶予があれば待つ', () => {
    assert.equal(decideEmptyLeave(0, 10_000), 'wait');
  });
});
