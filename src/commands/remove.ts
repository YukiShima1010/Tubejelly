import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'remove',
  description: 'キューの曲を番号で削除',
  ...GUILD_ONLY,
  options: [
    {
      name: 'position',
      type: 4, // INTEGER
      description: 'キューの番号（/queue で確認）',
      required: true,
      min_value: 1,
    },
  ],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;
  const position = interaction.options.getInteger('position', true);
  const removed = await session.engine.remove(position);
  if (!removed) {
    await interaction.reply({ content: '❌ その番号の曲はありません。', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.reply({
    content: `🗑 削除しました: **${removed.title ?? removed.query}**`,
    allowedMentions: { parse: [] },
  });
}
