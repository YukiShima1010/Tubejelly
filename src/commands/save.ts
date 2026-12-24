import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { getMusicManager } from '../music/manager.js';
import { saveTrack } from '../music/save.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'save',
  description: '再生中の曲をJellyfinのライブラリにMP3として保存',
  ...GUILD_ONLY,
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  // 同じサーバーにいればよい（設計書9章）
  const session = await requireSession(interaction, { sameVoice: false });
  if (!session) return;

  const track = session.queue.current;
  if (!track || !session.engine.isActive) {
    await interaction.reply({ content: '❌ 再生中の曲がありません。', flags: MessageFlags.Ephemeral });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const manager = getMusicManager();
  await manager.runHeavy(() =>
    saveTrack(manager.cache, track, interaction.user.id, (content) => interaction.editReply({ content }))
  );
}
