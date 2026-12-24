import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags, type StringSelectMenuInteraction } from 'discord.js';
import { SEARCH_PREFIX, buildSearchMenu, handleSearchSelect } from './search.js';

const id = (n: number) => String(n).padStart(11, '0');

describe('検索結果の選択メニュー', () => {
  it('ライブ・長さ超過・重複を除き、Discordの文字数制限に収める', () => {
    const menu = buildSearchMenu(
      'user',
      [
        { id: id(1), title: '🎵'.repeat(80), uploader: 'u'.repeat(200), duration: 65 },
        { id: id(1), title: '重複' },
        { id: id(2), title: 'live', live_status: 'is_live' },
        { id: id(3), title: '長い', duration: 9999 },
        { id: id(4) },
      ],
      600
    );
    const [select] = menu!.toJSON().components;
    assert.equal(select.custom_id, `${SEARCH_PREFIX}user`);
    assert.deepEqual(select.options.map((option) => option.value), [id(1), id(4)]);
    for (const option of select.options) {
      assert.ok(option.label.length > 0 && option.label.length <= 100);
      assert.ok(option.description!.length <= 100);
      assert.equal(Buffer.from(option.label).toString(), option.label, '絵文字の途中で切れていない');
    }
    assert.match(select.options[0].description!, /^1:05/);
  });

  it('候補が無ければ null', () => {
    assert.equal(buildSearchMenu('user', [], 600), null);
  });

  it('検索した人以外は選べない', async () => {
    const replies: Array<{ flags?: number }> = [];
    await handleSearchSelect({
      customId: `${SEARCH_PREFIX}owner`,
      user: { id: 'other' },
      values: [id(1)],
      reply: async (message: { flags?: number }) => replies.push(message),
    } as unknown as StringSelectMenuInteraction);
    assert.equal(replies.length, 1);
    assert.equal(replies[0].flags, MessageFlags.Ephemeral);
  });
});
