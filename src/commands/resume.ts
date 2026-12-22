import type { ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';

export const data = {
  name: 'resume',
  description: '一時停止を解除して再生を再開',
  contexts: [0], // サーバー内のみ
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;
  if (!session.resume()) {
    await interaction.reply({ content: '❌ 一時停止中ではありません。', ephemeral: true });
    return;
  }
  await interaction.reply('▶ 再生を再開しました。');
}
