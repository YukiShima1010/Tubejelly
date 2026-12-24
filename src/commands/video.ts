import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import chalk from 'chalk';
import { downloadAsVideo, getVideoInfo, normalizeYouTubeVideoUrl } from '../utils/download.js';
import { DM_ONLY } from '../utils/commandScope.js';
import { createProgressAdapter, finishReply } from '../utils/interactionProgress.js';
import { errorText, requireLibraryPath } from '../utils/libraryAccess.js';

export const data = {
  name: 'video',
  description: 'YouTube動画をMusicVideoとしてダウンロード',
  ...DM_ONLY,
  options: [
    {
      name: 'url',
      type: 3,
      description: 'YouTube動画のURL',
      required: true,
    },
  ],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const videoPath = await requireLibraryPath(interaction, 'video');
  if (!videoPath) return;

  const inputUrl = interaction.options.getString('url', true);
  const normalizedUrl = normalizeYouTubeVideoUrl(inputUrl);
  if (!normalizedUrl) {
    await interaction.reply({ content: '❌ 無効なYouTube動画URLです。', flags: MessageFlags.Ephemeral });
    return;
  }

  await interaction.deferReply();

  try {
    const videoInfo = await getVideoInfo(normalizedUrl);
    const result = await downloadAsVideo(
      normalizedUrl,
      videoInfo,
      createProgressAdapter(interaction),
      videoPath
    );

    await finishReply(
      interaction,
      result.skipped
        ? `⏭️ **スキップ**\n既にダウンロード済みです。\n📁 ${result.filename}`
        : `✅ **ダウンロード完了**\n📁 ${result.filename}\n💾 ${(result.size / 1024 / 1024).toFixed(2)} MB`
    );
  } catch (error) {
    console.error(chalk.red('✗ MusicVideoダウンロードエラー:'), error);
    await finishReply(interaction, `❌ **ダウンロード失敗**\nエラー: ${errorText(error)}`);
  }
}
