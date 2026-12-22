import type { ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { formatQueue } from '../music/queueView.js';

export const data = {
  name: 'queue',
  description: '再生キューを表示',
  contexts: [0], // サーバー内のみ
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;
  await interaction.reply({ content: formatQueue(session.queue), allowedMentions: { parse: [] } });
}
