import type { ChatInputCommandInteraction } from 'discord.js';
import { getVideoFileByIndex } from '../utils/fileManager.js';
import { requireLibraryPath } from '../utils/libraryAccess.js';
import { promises as fs } from 'fs';
import chalk from 'chalk';
import { DM_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'video_delete',
  description: 'MusicVideoを削除',
  ...DM_ONLY,
  options: [
    {
      name: 'index',
      type: 4,
      description: '削除する動画の番号（/video_listで確認）',
      required: true,
      min_value: 1,
    },
  ],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const videoPath = await requireLibraryPath(interaction, 'video');
  if (!videoPath) return;

  const index = interaction.options.getInteger('index', true);
  await interaction.deferReply();

  try {
    const file = await getVideoFileByIndex(index, videoPath);
    if (!file) {
      await interaction.editReply(`❌ 番号 ${index} のMusicVideoが見つかりません。`);
      return;
    }

    await fs.unlink(file.path);
    await interaction.editReply(`✅ 削除完了\n📁 ${file.filename}`);
  } catch (error) {
    console.error(chalk.red('✗ MusicVideo削除エラー:'), error);
    await interaction.editReply(
      `❌ 削除に失敗しました: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}