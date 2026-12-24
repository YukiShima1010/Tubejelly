import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { RESTART_THRESHOLD_SEC } from '../music/queue.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'previous',
  description: `前の曲へ（再生から${RESTART_THRESHOLD_SEC}秒以上なら今の曲を最初から）`,
  ...GUILD_ONLY,
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;

  const current = session.queue.current;
  const target = await session.previous();
  if (!target) {
    await interaction.reply({ content: '❌ 戻れる曲がありません。', flags: MessageFlags.Ephemeral });
    return;
  }
  const verb = current && target.id === current.id ? '最初から再生します' : '前の曲へ戻ります';
  await interaction.reply({
    content: `⏮ ${verb}: **${target.title ?? target.query}**`,
    allowedMentions: { parse: [] },
  });
}
