import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'skip',
  description: '再生中の曲をスキップ',
  ...GUILD_ONLY,
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;
  const track = session.queue.current;
  if (!track || !session.engine.isActive) {
    await interaction.reply({ content: '❌ 再生中の曲がありません。', flags: MessageFlags.Ephemeral });
    return;
  }
  await session.engine.skip();
  await interaction.reply(`⏭ スキップしました: **${track.title ?? track.query}**`);
}
