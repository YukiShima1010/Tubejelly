import type { ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { LOOP_LABELS } from '../music/nowPlaying.js';
import type { LoopMode } from '../music/queue.js';

export const data = {
  name: 'loop',
  description: 'ループの設定を変更',
  contexts: [0], // サーバー内のみ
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
