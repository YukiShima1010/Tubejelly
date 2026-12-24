import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { getUserMusicPath, getUserVideoPath } from './userConfig.js';

/**
 * ライブラリ系コマンド共通: 実行者の保存先を users.json から引く。
 * 未登録・保存先が未設定なら、本人にだけ見える返信をして null を返す
 */

export type LibraryKind = 'music' | 'video';

const DENIED: Record<LibraryKind, string> = {
  music: '❌ このBotの使用が許可されていないか、音楽の保存先が未設定です。管理者に連絡してください。',
  video: '❌ このBotの使用が許可されていないか、MusicVideoの保存先が未設定です。管理者に連絡してください。',
};

export async function requireLibraryPath(
  interaction: Pick<ChatInputCommandInteraction, 'user' | 'reply'>,
  kind: LibraryKind
): Promise<string | null> {
  const userId = interaction.user.id;
  const path = kind === 'video' ? await getUserVideoPath(userId) : await getUserMusicPath(userId);
  if (!path) {
    await interaction.reply({ content: DENIED[kind], flags: MessageFlags.Ephemeral });
  }
  return path;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
