import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'pause',
  description: '再生を一時停止',
  ...GUILD_ONLY,
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;
  if (!session.pause()) {
    await interaction.reply({ content: '❌ 再生中の曲がありません。', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.reply('⏸ 一時停止しました。');
}
