import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { isRegisteredUser } from '../utils/userConfig.js';
import { getMusicManager } from './manager.js';
import type { AddResult, VoiceSession } from './session.js';
import { isInSessionChannel, voiceChannelOf } from './voice.js';

/**
 * VC系コマンド共通の確認（登録ユーザー・サーバー内・同じVC）
 */

const deny = (interaction: ChatInputCommandInteraction, content: string) =>
  interaction.reply({ content: `❌ ${content}`, flags: MessageFlags.Ephemeral });

/**
 * 登録ユーザーかつサーバー内での実行かを確認する。満たさなければ返信して false
 */
export async function checkBasics(interaction: ChatInputCommandInteraction): Promise<boolean> {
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

/**
 * /play と /playnext の共通処理
 */
export async function runPlay(interaction: ChatInputCommandInteraction, where: 'end' | 'next'): Promise<void> {
  if (!(await checkBasics(interaction))) return;

  const channel = voiceChannelOf(interaction.guild, interaction.user.id);
  if (!channel) {
    await deny(interaction, '先にVCへ参加してください。');
    return;
  }
  if (!channel.joinable) {
    await deny(interaction, 'このVCに参加する権限がBotにありません（接続・発言の権限を確認してください）。');
    return;
  }
  if (!interaction.channel?.isSendable()) {
    await deny(interaction, 'このチャンネルにはメッセージを送れません。');
    return;
  }

  const query = interaction.options.getString('query', true);
  const shuffle = interaction.options.getBoolean('shuffle') ?? false;

  await interaction.deferReply();
  let session: VoiceSession;
  try {
    session = await getMusicManager().getOrCreate(channel, interaction.channel);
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
