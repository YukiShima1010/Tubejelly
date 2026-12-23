import type { ChatInputCommandInteraction } from 'discord.js';
import chalk from 'chalk';
import { getAllMusicFiles } from '../utils/fileManager.js';
import { DM_ONLY } from '../utils/commandScope.js';
import { formatMusicPage } from '../utils/library.js';
import { errorText, requireLibraryPath } from '../utils/libraryAccess.js';

export const data = {
  name: 'list',
  description: '音楽ライブラリ内の曲を表示（10曲ずつ）',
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

const MAX_LENGTH = 2000;

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const musicPath = await requireLibraryPath(interaction, 'music');
  if (!musicPath) return;

  const page = interaction.options.getInteger('page') ?? 1;
  await interaction.deferReply();

  try {
    const files = await getAllMusicFiles(musicPath);
    if (files.length === 0) {
      await interaction.editReply('📂 音楽ライブラリは空です。');
      return;
    }

    let message = formatMusicPage(files, page, {
      markdown: true,
      nextHint: (next) => `\`/list page:${next}\``,
    });
    if (message.length > MAX_LENGTH) {
      message = `${message.slice(0, MAX_LENGTH - 2)}…`;
    }
    await interaction.editReply(message);
    console.log(chalk.green(`✓ 音楽ファイル一覧表示: ${files.length}件（${page}ページ目）`));
  } catch (error) {
    console.error(chalk.red('✗ 一覧取得エラー:'), error);
    await interaction.editReply(`❌ **エラー**\n一覧の取得に失敗しました: ${errorText(error)}`);
  }
}
