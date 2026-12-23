import type { ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { LOOP_LABELS } from '../music/nowPlaying.js';
import type { LoopMode } from '../music/queue.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'loop',
  description: 'ループの設定を変更',
  ...GUILD_ONLY,
  options: [
    {
      name: 'mode',
      type: 3, // STRING
      description: 'ループの種類',
      required: true,
      choices: [
        { name: 'なし', value: 'off' },
        { name: 'キュー全体', value: 'queue' },
        { name: '1曲', value: 'track' },
      ],
    },
  ],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;
  const mode = interaction.options.getString('mode', true) as LoopMode;
  await session.setLoop(mode);
  await interaction.reply(`🔁 ループ: **${LOOP_LABELS[mode]}**`);
}
