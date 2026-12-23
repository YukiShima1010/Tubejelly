import type { ChatInputCommandInteraction } from 'discord.js';
import chalk from 'chalk';
import { formatFileSize, getAllVideoFiles } from '../utils/fileManager.js';
import { DM_ONLY } from '../utils/commandScope.js';
import { paginate } from '../utils/library.js';
import { errorText, requireLibraryPath } from '../utils/libraryAccess.js';

export const data = {
  name: 'video_list',
  description: 'MusicVideoの一覧を表示（20件ずつ）',
  ...DM_ONLY,
  options: [
    {
      name: 'page',
      type: 4, // INTEGER
      description: 'ページ番号（省略時は1）',
      required: false,
      min_value: 1,
    },
  ],
};

const PAGE_SIZE = 20;

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const videoPath = await requireLibraryPath(interaction, 'video');
  if (!videoPath) return;

  const page = interaction.options.getInteger('page') ?? 1;
  await interaction.deferReply();
  try {
    const files = await getAllVideoFiles(videoPath);
    if (files.length === 0) {
      await interaction.editReply('📂 MusicVideoライブラリは空です。');
      return;
    }

    const view = paginate(files, page, PAGE_SIZE);
    const lines = view.items.map((file) => `${file.index}. ${file.filename} (${formatFileSize(file.size)})`);
    let message =
      `🎬 **MusicVideoライブラリ** (全 ${files.length} 件) ページ ${view.page}/${view.totalPages}\n\n` +
      lines.join('\n');
    if (view.page < view.totalPages) {
      message += `\n\n次のページ: \`/video_list page:${view.page + 1}\``;
    }
    if (message.length > 2000) {
      message = `${message.slice(0, 1998)}…`;
    }
    await interaction.editReply(message);
  } catch (error) {
    console.error(chalk.red('✗ MusicVideo一覧取得エラー:'), error);
    await interaction.editReply(`❌ 一覧の取得に失敗しました: ${errorText(error)}`);
  }
}
