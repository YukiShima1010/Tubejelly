import type { ChatInputCommandInteraction, Message } from 'discord.js';

/**
 * スラッシュコマンドからダウンロード処理（download.ts）へ渡す、進捗の送信先
 *
 * - インタラクションのトークンは15分で失効する。プレイリストの一括ダウンロードは15分を超えるため、
 *   進捗はチャンネル（DMなど）へ直接送り、送れない場合だけ followUp を使う
 * - send は「送ったメッセージ」を返す。download.ts はそれを edit して進捗を更新する
 */

export type ProgressInteraction = Pick<ChatInputCommandInteraction, 'channel' | 'followUp' | 'editReply'>;

const NO_MENTIONS = { parse: [] as [] };

async function send(interaction: ProgressInteraction, content: string): Promise<Message> {
  const channel = interaction.channel;
  if (channel?.isSendable()) {
    return channel.send({ content, allowedMentions: NO_MENTIONS });
  }
  return interaction.followUp({ content, allowedMentions: NO_MENTIONS });
}

/**
 * download.ts の関数が受け取る `Message` 互換のアダプター（`message.channel.send` だけを使う）
 */
export function createProgressAdapter(interaction: ProgressInteraction): Message {
  return {
    channel: { send: (content: string) => send(interaction, content) },
  } as unknown as Message;
}

/**
 * 最初の返信（deferReply）を結果で書き換える。トークンが失効していたらチャンネルへ送る
 */
export async function finishReply(interaction: ProgressInteraction, content: string): Promise<void> {
  try {
    await interaction.editReply({ content, allowedMentions: NO_MENTIONS });
  } catch (error) {
    const channel = interaction.channel;
    if (!channel?.isSendable()) throw error;
    await channel.send({ content, allowedMentions: NO_MENTIONS });
  }
}

/**
 * 追加のメッセージを送る（followUp）。トークンが失効していたらチャンネルへ送る
 */
export async function sendFollowUp(interaction: ProgressInteraction, content: string): Promise<void> {
  try {
    await interaction.followUp({ content, allowedMentions: NO_MENTIONS });
  } catch (error) {
    const channel = interaction.channel;
    if (!channel?.isSendable()) throw error;
    await channel.send({ content, allowedMentions: NO_MENTIONS });
  }
}
