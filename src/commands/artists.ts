import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import chalk from 'chalk';
import { getAllMusicFiles } from '../utils/fileManager.js';
import { DM_ONLY } from '../utils/commandScope.js';
import { chunkLines, countArtists, renameArtist } from '../utils/library.js';
import { errorText, requireLibraryPath } from '../utils/libraryAccess.js';
import { getUserMusicPath } from '../utils/userConfig.js';

export const data = {
  name: 'artists',
  description: 'アーティスト一覧の表示・アーティスト名の一括変更',
  ...DM_ONLY,
  options: [
    {
      name: 'list',
      type: 1, // SUB_COMMAND
      description: 'アーティスト一覧を表示',
    },
    {
      name: 'rename',
      type: 1, // SUB_COMMAND
      description: 'アーティスト名を一括変更',
      options: [
        {
          name: 'old',
          type: 3, // STRING
          description: '現在のアーティスト名',
          required: true,
        },
        {
          name: 'new',
          type: 3, // STRING
          description: '新しいアーティスト名',
          required: true,
        },
      ],
    },
  ],
};

/** 一覧で最初に表示するアーティスト数（それ以上は「全て表示」ボタン） */
const LIST_PREVIEW = 30;
export const ALL_ARTISTS_PREFIX = 'artists_all:';

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const musicPath = await requireLibraryPath(interaction, 'music');
  if (!musicPath) return;

  const subCommand = interaction.options.getSubcommand();
  if (subCommand === 'list') {
    await handleList(interaction, musicPath);
  } else if (subCommand === 'rename') {
    await handleRename(interaction, musicPath);
  }
}

/**
 * アーティスト一覧を表示
 */
async function handleList(interaction: ChatInputCommandInteraction, musicPath: string): Promise<void> {
  await interaction.deferReply();

  try {
    const files = await getAllMusicFiles(musicPath);
    if (files.length === 0) {
      await interaction.editReply('📂 音楽ライブラリは空です。');
      return;
    }

    const artists = countArtists(files);
    let message = `🎤 **アーティスト一覧** (全 ${artists.length} アーティスト)\n\n`;
    message += artists
      .slice(0, LIST_PREVIEW)
      .map(([artist, count], i) => `**${i + 1}.** ${artist} — ${count}曲`)
      .join('\n');
    if (artists.length > LIST_PREVIEW) {
      message += `\n\n...他 ${artists.length - LIST_PREVIEW} アーティスト`;
    }
    message += `\n\n💡 アーティスト名を変更するには:\n\`/artists rename old:旧名 new:新名\``;
    if (message.length > 2000) {
      message = `${message.slice(0, 1998)}…`;
    }

    const components =
      artists.length > LIST_PREVIEW
        ? [
            new ActionRowBuilder<ButtonBuilder>().addComponents(
              new ButtonBuilder()
                .setCustomId(`${ALL_ARTISTS_PREFIX}${interaction.user.id}`)
                .setLabel('全て表示')
                .setStyle(ButtonStyle.Secondary)
            ),
          ]
        : [];

    await interaction.editReply({ content: message, components });
    console.log(chalk.green(`✓ アーティスト一覧表示: ${artists.length}件`));
  } catch (error) {
    console.error(chalk.red('✗ アーティスト一覧取得エラー:'), error);
    await interaction.editReply(`❌ **エラー**\nアーティスト一覧の取得に失敗しました: ${errorText(error)}`);
  }
}

/**
 * 「全て表示」ボタン。押せるのは一覧を表示した本人だけ
 */
export async function handleAllArtistsButton(interaction: ButtonInteraction): Promise<void> {
  const ownerId = interaction.customId.slice(ALL_ARTISTS_PREFIX.length);
  if (ownerId !== interaction.user.id) {
    await interaction.reply({ content: '❌ このボタンは実行できません。', flags: MessageFlags.Ephemeral });
    return;
  }

  const musicPath = await getUserMusicPath(interaction.user.id);
  if (!musicPath) {
    await interaction.reply({ content: '❌ 音楽保存先が未設定です。', flags: MessageFlags.Ephemeral });
    return;
  }

  await interaction.deferUpdate();
  const artists = countArtists(await getAllMusicFiles(musicPath));
  const header = `🎤 アーティスト一覧 (全 ${artists.length} アーティスト)\n\n`;
  const chunks = chunkLines(
    header,
    artists.map(([artist, count], i) => `${i + 1}. ${artist} (${count}曲)`)
  );

  await interaction.editReply({ content: chunks[0] ?? header, components: [] });
  for (const chunk of chunks.slice(1)) {
    await interaction.followUp(chunk);
  }
}

/**
 * アーティスト名を一括変更
 */
async function handleRename(interaction: ChatInputCommandInteraction, musicPath: string): Promise<void> {
  const oldName = interaction.options.getString('old', true);
  const newName = interaction.options.getString('new', true);

  await interaction.deferReply();

  try {
    console.log(chalk.blue(`✏️ アーティスト名変更: "${oldName}" → "${newName}"`));
    const result = await renameArtist(musicPath, oldName, newName);

    if (result.targets === 0) {
      await interaction.editReply(
        `❌ アーティスト「${oldName}」の曲が見つかりませんでした。\n` +
          `\`/artists list\` コマンドでアーティスト一覧を確認してください。`
      );
      return;
    }

    let resultMessage = `✅ **アーティスト名変更完了**\n\n`;
    resultMessage += `🎤 「${oldName}」→「${newName}」\n`;
    resultMessage += `✅ 成功: ${result.success}曲\n`;
    if (result.failed > 0) resultMessage += `❌ 失敗: ${result.failed}曲\n`;
    await interaction.editReply(resultMessage);

    console.log(
      chalk.green(
        `✓ アーティスト名変更完了: "${oldName}" → "${newName}" (成功=${result.success}, 失敗=${result.failed})`
      )
    );
  } catch (error) {
    console.error(chalk.red('✗ アーティスト名変更エラー:'), error);
    await interaction.editReply(`❌ **エラー**\nアーティスト名の変更に失敗しました: ${errorText(error)}`);
  }
}
