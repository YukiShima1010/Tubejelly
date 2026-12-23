import type { ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { formatQueue } from '../music/queueView.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'queue',
  description: '再生キューを表示',
  ...GUILD_ONLY,
  options: [
    {
      name: 'page',
      type: 4, // INTEGER
      description: 'ページ番号（10曲ずつ。省略時は再生中の曲の周り）',
      required: false,
      min_value: 1,
    },
  ],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  // 表示だけなので、同じサーバーにいればよい（設計書9章）
  const session = await requireSession(interaction, { sameVoice: false });
  if (!session) return;
  const page = interaction.options.getInteger('page') ?? undefined;
  await interaction.reply({ content: formatQueue(session.queue, page), allowedMentions: { parse: [] } });
}
