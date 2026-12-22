import type { ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';

export const data = {
  name: 'skip',
  description: '再生中の曲をスキップ',
  contexts: [0], // サーバー内のみ
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;
  const track = session.queue.current;
  if (!track || !session.engine.isActive) {
    await interaction.reply({ content: '❌ 再生中の曲がありません。', ephemeral: true });
    return;
  }
  await session.engine.skip();
  await interaction.reply(`⏭ スキップしました: **${track.title ?? track.query}**`);
}
