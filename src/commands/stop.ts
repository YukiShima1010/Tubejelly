import type { ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'stop',
  description: '再生を止めて、キューを空にする（VCには残る）',
  ...GUILD_ONLY,
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;
  await session.stop();
  await interaction.reply('⏹ 再生を停止し、キューを空にしました。');
}
