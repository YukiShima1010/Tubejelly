import type { ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'leave',
  description: 'VCから退出する',
  ...GUILD_ONLY,
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;
  await interaction.reply('👋 VCから退出します。');
  await session.destroy(undefined, { silent: true });
}
