import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createProgressAdapter,
  finishReply,
  sendFollowUp,
  type ProgressInteraction,
} from './interactionProgress.js';

interface Sent {
  via: 'channel' | 'followUp' | 'editReply';
  content: string;
}

/** download.ts と同じく、アダプターの channel.send だけを使う */
function sendVia(adapter: unknown, content: string) {
  return (adapter as { channel: { send(c: string): Promise<{ edit(s: string): Promise<void> }> } }).channel.send(
    content
  );
}

function fakeInteraction(options: { sendable: boolean; tokenExpired?: boolean }) {
  const sent: Sent[] = [];
  const message = (via: Sent['via'], content: string) => {
    const record = { via, content };
    sent.push(record);
    return {
      edit: async (next: string) => {
        record.content = next;
      },
    };
  };
  const expired = async () => {
    throw new Error('Invalid Webhook Token');
  };
  const interaction = {
    channel: {
      isSendable: () => options.sendable,
      send: async ({ content }: { content: string }) => message('channel', content),
    },
    followUp: options.tokenExpired
      ? expired
      : async ({ content }: { content: string }) => message('followUp', content),
    editReply: options.tokenExpired
      ? expired
      : async ({ content }: { content: string }) => message('editReply', content),
  } as unknown as ProgressInteraction;
  return { interaction, sent };
}

describe('createProgressAdapter', () => {
  it('進捗はチャンネルへ直接送り、返したメッセージを編集できる（I-04 / I-05）', async () => {
    const { interaction, sent } = fakeInteraction({ sendable: true });
    const adapter = createProgressAdapter(interaction);
    const progress = await sendVia(adapter, '📥 開始');
    await progress.edit('✅ 完了');
    assert.deepEqual(sent, [{ via: 'channel', content: '✅ 完了' }]);
  });

  it('チャンネルへ送れない場合は followUp を使う', async () => {
    const { interaction, sent } = fakeInteraction({ sendable: false });
    await sendVia(createProgressAdapter(interaction), '📥 開始');
    assert.deepEqual(sent, [{ via: 'followUp', content: '📥 開始' }]);
  });
});

describe('finishReply / sendFollowUp', () => {
  it('トークンが有効なら返信を書き換える', async () => {
    const { interaction, sent } = fakeInteraction({ sendable: true });
    await finishReply(interaction, '結果');
    await sendFollowUp(interaction, '集計');
    assert.deepEqual(
      sent.map((s) => s.via),
      ['editReply', 'followUp']
    );
  });

  it('トークンが失効していたらチャンネルへ送る（15分を超えるプレイリスト）', async () => {
    const { interaction, sent } = fakeInteraction({ sendable: true, tokenExpired: true });
    await finishReply(interaction, '結果');
    await sendFollowUp(interaction, '集計');
    assert.deepEqual(sent, [
      { via: 'channel', content: '結果' },
      { via: 'channel', content: '集計' },
    ]);
  });

  it('失効していてチャンネルにも送れなければ、元のエラーを投げる', async () => {
    const { interaction } = fakeInteraction({ sendable: false, tokenExpired: true });
    await assert.rejects(finishReply(interaction, '結果'), /Invalid Webhook Token/);
  });
});
