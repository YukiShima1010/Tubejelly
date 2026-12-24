import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'nowplaying',
  description: '再生中の曲を表示',
  ...GUILD_ONLY,
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  // 同じサーバーにいればよい（設計書9章）
  const session = await requireSession(interaction, { sameVoice: false });
  if (!session) return;
  const message = session.snapshot();
  if (!message) {
    await interaction.reply({ content: '❌ 再生中の曲がありません。', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.reply(message);
}
