import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'resume',
  description: '一時停止を解除して再生を再開',
  ...GUILD_ONLY,
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;
  if (!session.resume()) {
    await interaction.reply({ content: '❌ 一時停止中ではありません。', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.reply('▶ 再生を再開しました。');
}
