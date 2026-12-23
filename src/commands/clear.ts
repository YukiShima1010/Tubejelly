import type { ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'clear',
  description: '再生中の曲以外をキューから削除',
  ...GUILD_ONLY,
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;
  await session.engine.clear();
  await interaction.reply('🗑 再生中の曲以外をキューから削除しました。');
}
