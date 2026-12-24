import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import chalk from 'chalk';
import {
  getVideoInfo,
  downloadAsMP3,
  downloadAsVideo,
  normalizeYouTubeVideoUrl,
} from '../utils/download.js';
import { DM_ONLY } from '../utils/commandScope.js';
import { createProgressAdapter, finishReply } from '../utils/interactionProgress.js';
import { errorText, requireLibraryPath } from '../utils/libraryAccess.js';

export const data = {
  name: 'add',
  description: 'YouTube動画をMP3としてダウンロード',
  ...DM_ONLY,
  options: [
    {
      name: 'url',
      type: 3, // STRING
      description: 'YouTubeのURL',
      required: true,
    },
    {
      name: 'title',
      type: 3, // STRING
      description: '曲名（省略可）',
      required: false,
    },
    {
      name: 'artist',
      type: 3, // STRING
      description: 'アーティスト名（省略可）',
      required: false,
    },
    {
      name: 'album',
      type: 3, // STRING
      description: 'アルバム名（省略可）',
      required: false,
    },
    {
      name: 'video',
      type: 5, // BOOLEAN
      description: 'ミュージックビデオとして保存する（初期値: いいえ）',
      required: false,
    },
  ],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const userId = interaction.user.id;
  const url = interaction.options.getString('url', true);
  const downloadVideo = interaction.options.getBoolean('video') ?? false;
  const downloadPath = await requireLibraryPath(interaction, downloadVideo ? 'video' : 'music');
  if (!downloadPath) return;

  const customTitle = interaction.options.getString('title') || undefined;
  const customArtist = interaction.options.getString('artist') || undefined;
  const customAlbum = interaction.options.getString('album') || undefined;
  const normalizedUrl = normalizeYouTubeVideoUrl(url);
  if (!normalizedUrl) {
    await interaction.reply({ content: '❌ 無効なYouTube動画URLです。', flags: MessageFlags.Ephemeral });
    return;
  }

  await interaction.deferReply();

  try {
    console.log(chalk.blue(`📥 ダウンロード開始: ${normalizedUrl} (ユーザー: ${userId})`));
    const videoInfo = await getVideoInfo(normalizedUrl);
    const progress = createProgressAdapter(interaction);

    const result = downloadVideo
      ? await downloadAsVideo(normalizedUrl, videoInfo, progress, downloadPath)
      : await downloadAsMP3(normalizedUrl, videoInfo, progress, downloadPath, {
          title: customTitle,
          artist: customArtist,
          album: customAlbum,
        });

    if (result.skipped) {
      await finishReply(
        interaction,
        `⏭️ **スキップ**\nこの曲は既にダウンロード済みです。\n📁 ${result.filename}`
      );
    } else {
      const metadataInfo = [];
      if (customTitle) metadataInfo.push(`🎵 ${customTitle}`);
      if (customArtist) metadataInfo.push(`👤 ${customArtist}`);
      if (customAlbum) metadataInfo.push(`💿 ${customAlbum}`);

      await finishReply(
        interaction,
        `✅ **ダウンロード完了！**\n` +
          `📁 ${result.filename}\n` +
          (metadataInfo.length > 0 ? metadataInfo.join('\n') + '\n' : '') +
          `💾 サイズ: ${(result.size / 1024 / 1024).toFixed(2)} MB`
      );
    }

    console.log(chalk.green(`✓ ダウンロード完了: ${result.filename}`));
  } catch (error) {
    console.error(chalk.red('✗ ダウンロードエラー:'), error);
    await finishReply(interaction, `❌ **ダウンロード失敗**\nエラー: ${errorText(error)}`);
  }
}
