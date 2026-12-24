import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { formatClock } from '../music/nowPlaying.js';
import { parsePosition } from '../music/timecode.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'seek',
  description: '再生中の曲の、指定した位置へ移動',
  ...GUILD_ONLY,
  options: [
    {
      name: 'position',
      type: 3, // STRING
      description: '移動先（例: 90 / 1:30 / 1:02:03）',
      required: true,
    },
  ],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;

  const seconds = parsePosition(interaction.options.getString('position', true));
  const error =
    seconds === null ? '位置は `90`（秒）か `1:30` の形で指定してください。' : await session.seek(seconds);
  if (seconds === null || error) {
    await interaction.reply({ content: `❌ ${error}`, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.reply(`⏩ **${formatClock(seconds)}** から再生します。`);
}
