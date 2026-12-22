import type { ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { getMusicManager } from '../music/manager.js';
import { saveTrack } from '../music/save.js';

export const data = {
  name: 'save',
  description: '再生中の曲をJellyfinのライブラリにMP3として保存',
  contexts: [0], // サーバー内のみ
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;

  const track = session.queue.current;
  if (!track || !session.engine.isActive) {
    await interaction.reply({ content: '❌ 再生中の曲がありません。', ephemeral: true });
    return;
  }

  await interaction.deferReply({ ephemeral: true });
  await getMusicManager().runHeavy(() =>
    saveTrack(track, interaction.user.id, (content) => interaction.editReply({ content }))
  );
}
