import type { ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';

export const data = {
  name: 'clear',
  description: '再生中の曲以外をキューから削除',
  contexts: [0], // サーバー内のみ
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;
  await session.engine.clear();
  await interaction.reply('🗑 再生中の曲以外をキューから削除しました。');
}
