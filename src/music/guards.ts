import {
  MessageFlags,
  type ChatInputCommandInteraction,
  type RepliableInteraction,
  type SendableChannels,
  type StringSelectMenuInteraction,
  type VoiceBasedChannel,
} from 'discord.js';
import { isRegisteredUser } from '../utils/userConfig.js';
import { getMusicManager } from './manager.js';
import type { AddResult, VoiceSession } from './session.js';
import { isInSessionChannel, voiceChannelOf } from './voice.js';

/**
 * VC系コマンド共通の確認（登録ユーザー・サーバー内・同じVC）
 */

const deny = (interaction: RepliableInteraction, content: string) =>
  interaction.reply({ content: `❌ ${content}`, flags: MessageFlags.Ephemeral });

/**
 * 登録ユーザーかつサーバー内での実行かを確認する。満たさなければ返信して false
 */
export async function checkBasics(interaction: RepliableInteraction): Promise<boolean> {
  if (!interaction.inGuild()) {
    await deny(interaction, 'このコマンドはサーバー内でのみ使用できます。');
    return false;
  }
  if (!(await isRegisteredUser(interaction.user.id))) {
    await deny(interaction, 'このBotを使用する権限がありません。');
    return false;
  }
  return true;
}

export interface SessionRequirement {
  /**
   * Botと同じVCにいる必要がある（既定 true）。
   * false なら同じサーバーにいればよい（/queue・/nowplaying・/save。設計書9章）
   */
  sameVoice?: boolean;
}

/**
 * 再生中のセッションを返す。無い・条件を満たさない場合は返信して null
 */
export async function requireSession(
  interaction: ChatInputCommandInteraction,
  requirement: SessionRequirement = {}
): Promise<VoiceSession | null> {
  if (!(await checkBasics(interaction))) return null;

  const session = getMusicManager().getSession();
  if (!session) {
    await deny(interaction, 'Botは再生していません。`/play` で曲を追加してください。');
    return null;
  }
  if (interaction.guildId !== session.channel.guild.id) {
    await deny(interaction, 'Botは別のサーバーで再生中です。');
    return null;
  }
  const sameVoice = requirement.sameVoice ?? true;
  if (sameVoice && !isInSessionChannel(session, interaction.guild, interaction.user.id)) {
    await deny(interaction, 'Botと同じVCに参加している必要があります。');
    return null;
  }
  return session;
}

export interface PlayTarget {
  voice: VoiceBasedChannel;
  text: SendableChannels;
}

/**
 * 実行者のVCと、表示を送るチャンネルを返す。再生を始められない場合は返信して null
 */
export async function requirePlayTarget(interaction: RepliableInteraction): Promise<PlayTarget | null> {
  if (!(await checkBasics(interaction))) return null;

  const channel = voiceChannelOf(interaction.guild, interaction.user.id);
  if (!channel) {
    await deny(interaction, '先にVCへ参加してください。');
    return null;
  }
  if (!channel.joinable) {
    await deny(interaction, 'このVCに参加する権限がBotにありません（接続・発言の権限を確認してください）。');
    return null;
  }
  if (!interaction.channel?.isSendable()) {
    await deny(interaction, 'このチャンネルにはメッセージを送れません。');
    return null;
  }
  return { voice: channel, text: interaction.channel };
}

/**
 * /play と /playnext の共通処理
 */
export async function runPlay(interaction: ChatInputCommandInteraction, where: 'end' | 'next'): Promise<void> {
  const target = await requirePlayTarget(interaction);
  if (!target) return;

  const query = interaction.options.getString('query', true);
  const shuffle = interaction.options.getBoolean('shuffle') ?? false;

  await interaction.deferReply();
  await enqueue(interaction, target, query, where, shuffle);
}

/**
 * VCに接続してキューに追加し、結果を返信する（返信の準備ができたインタラクションで呼ぶ）
 */
export async function enqueue(
  interaction: ChatInputCommandInteraction | StringSelectMenuInteraction,
  target: PlayTarget,
  query: string,
  where: 'end' | 'next',
  shuffle: boolean
): Promise<void> {
  let session: VoiceSession;
  try {
    session = await getMusicManager().getOrCreate(target.voice, target.text);
  } catch (error) {
    await interaction.editReply(`❌ ${error instanceof Error ? error.message : String(error)}`);
    return;
  }

  const result = await session.addInput(query, interaction.user.id, where, shuffle);
  await interaction.editReply({ content: describeAddResult(result, where), allowedMentions: { parse: [] } });
}

export function describeAddResult(result: AddResult, where: 'end' | 'next'): string {
  if (!result.ok) return `❌ ${result.message}`;

  const place = where === 'next' ? '次に再生します' : `${result.position}番目に追加しました`;
  if (result.kind === 'playlist') {
    const skipped = result.skipped > 0 ? `（${result.skipped}曲は再生できないため除外）` : '';
    return `📃 プレイリストから **${result.added}曲** を追加しました${skipped}`;
  }
  return result.startsNow ? `▶ **${result.title}** を再生します` : `➕ **${result.title}** を${place}`;
}
