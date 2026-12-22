import type { ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';

export const data = {
  name: 'shuffle',
  description: 'キューの未再生分をシャッフル（1回だけ並べ替え）',
  contexts: [0], // サーバー内のみ
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;
  if (session.queue.size < 2) {
    await interaction.reply({ content: '❌ シャッフルする曲がありません。', ephemeral: true });
    return;
  }
  await session.engine.shuffle();
  await interaction.reply('🔀 キューをシャッフルしました。');
}
