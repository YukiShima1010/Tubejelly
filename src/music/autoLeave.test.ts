import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { countHumans, decideEmptyLeave, decideVoiceUpdate } from './autoLeave.js';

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

describe('decideVoiceUpdate', () => {
  const session = { guildId: 'g', channelId: 'A', botId: 'me' };
  const decide = (userId: string, oldChannelId: string | null, newChannelId: string | null, guildId = 'g') =>
    decideVoiceUpdate({ guildId, userId, oldChannelId, newChannelId }, session);

  it('このBotが別のVCへ移ったら追従する', () => {
    assert.equal(decide('me', 'A', 'B'), 'follow');
    // 途中の通知を受け取れていなくても、今いる場所で判定する
    assert.equal(decide('me', 'X', 'B'), 'follow');
    assert.equal(decide('me', null, 'B'), 'follow');
  });

  it('このBotの切断や、同じVCでの状態変化では追従しない', () => {
    assert.equal(decide('me', 'A', null), 'recount');
    assert.equal(decide('me', 'A', 'A'), 'recount');
  });

  it('他のBotや人の移動では追従せず、セッションのVCに関わるときだけ数え直す', () => {
    assert.equal(decide('other', 'A', 'B'), 'recount');
    assert.equal(decide('other', 'B', 'A'), 'recount');
    assert.equal(decide('other', 'B', 'C'), 'ignore');
  });

  it('別サーバーの出来事は無視する', () => {
    assert.equal(decide('me', null, 'B', 'g2'), 'ignore');
    assert.equal(decide('other', 'B', null, 'g2'), 'ignore');
  });
});
