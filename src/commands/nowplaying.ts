import type { ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';

export const data = {
  name: 'nowplaying',
  description: '再生中の曲を表示',
  contexts: [0], // サーバー内のみ
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;
  const message = session.snapshot();
  if (!message) {
    await interaction.reply({ content: '❌ 再生中の曲がありません。', ephemeral: true });
    return;
  }
  await interaction.reply(message);
}
