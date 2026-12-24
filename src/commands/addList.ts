import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import chalk from 'chalk';
import {
  getPlaylistInfo,
  downloadPlaylist,
  downloadVideoPlaylist,
  normalizeYouTubePlaylistUrl,
} from '../utils/download.js';
import { formatFileSize } from '../utils/fileManager.js';
import { DM_ONLY } from '../utils/commandScope.js';
import { createProgressAdapter, finishReply, sendFollowUp } from '../utils/interactionProgress.js';
import { errorText, requireLibraryPath } from '../utils/libraryAccess.js';

export const data = {
  name: 'add_list',
  description: 'YouTubeプレイリストを一括ダウンロード',
  ...DM_ONLY,
  options: [
    {
      name: 'url',
      type: 3, // STRING
      description: 'YouTubeプレイリストのURL',
      required: true,
    },
    {
      name: 'artist',
      type: 3, // STRING
      description: 'アーティスト名（省略可、すべての曲に適用されます）',
      required: false,
    },
    {
      name: 'album',
      type: 3, // STRING
      description: 'アルバム名（省略可、すべての曲に適用されます）',
      required: false,
    },
    {
      name: 'max',
      type: 4, // INTEGER
      description: '最大ダウンロード数（省略可）',
      required: false,
      min_value: 1,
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

  const customArtist = interaction.options.getString('artist') || undefined;
  const customAlbum = interaction.options.getString('album') || undefined;
  const maxVideos = interaction.options.getInteger('max') || undefined;
  const normalizedUrl = normalizeYouTubePlaylistUrl(url);
  if (!normalizedUrl) {
    await interaction.reply({ content: '❌ 無効なYouTubeプレイリストURLです。', flags: MessageFlags.Ephemeral });
    return;
  }

  await interaction.deferReply();

  try {
    console.log(chalk.blue(`📋 プレイリスト情報取得中: ${normalizedUrl} (ユーザー: ${userId})`));
    const playlistInfo = await getPlaylistInfo(normalizedUrl, maxVideos);

    if (playlistInfo.videos.length === 0) {
      await finishReply(interaction, '❌ プレイリストに動画が見つかりませんでした。');
      return;
    }

    await finishReply(
      interaction,
      `📋 **プレイリスト: ${playlistInfo.title}**\n` +
        `🎵 動画数: ${playlistInfo.videos.length}件\n` +
        (customArtist ? `👤 アーティスト: ${customArtist}\n` : '') +
        (customAlbum ? `💿 アルバム: ${customAlbum}\n` : '') +
        `📥 ダウンロードを開始します...`
    );

    console.log(chalk.blue(`📥 一括ダウンロード開始: ${playlistInfo.videos.length}件`));

    // 15分を超えてもよいよう、進捗はチャンネルへ直接送る
    const progress = createProgressAdapter(interaction);
    const result = downloadVideo
      ? await downloadVideoPlaylist(playlistInfo, progress, downloadPath)
      : await downloadPlaylist(playlistInfo, progress, downloadPath, customAlbum, customArtist);

    const successCount = result.successful.length;
    const skippedCount = result.skipped.length;
    const failedCount = result.failed.length;

    let resultMessage = `📊 **ダウンロード結果**\n\n`;
    resultMessage += `✅ 成功: ${successCount}件\n`;
    if (skippedCount > 0) resultMessage += `⏭️ スキップ: ${skippedCount}件\n`;
    if (failedCount > 0) resultMessage += `❌ 失敗: ${failedCount}件\n`;
    resultMessage += `💾 合計サイズ: ${formatFileSize(result.totalSize)}`;

    if (failedCount > 0) {
      resultMessage += `\n\n**失敗した動画:**\n`;
      for (const fail of result.failed.slice(0, 5)) {
        resultMessage += `• ${fail.video.title}\n`;
      }
      if (failedCount > 5) resultMessage += `...他 ${failedCount - 5}件\n`;
    }

    await sendFollowUp(interaction, resultMessage);

    console.log(
      chalk.green(
        `✓ 一括ダウンロード完了: 成功=${successCount}, スキップ=${skippedCount}, 失敗=${failedCount}`
      )
    );
  } catch (error) {
    console.error(chalk.red('✗ プレイリストダウンロードエラー:'), error);
    await finishReply(interaction, `❌ **ダウンロード失敗**\nエラー: ${errorText(error)}`);
  }
}
