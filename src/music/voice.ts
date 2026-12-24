import type { Guild, VoiceBasedChannel } from 'discord.js';

/**
 * ユーザーが参加しているVC（GuildVoiceStates インテントで保たれるキャッシュから引く）
 */
export function voiceChannelOf(guild: Guild | null, userId: string): VoiceBasedChannel | null {
  return guild?.voiceStates.cache.get(userId)?.channel ?? null;
}

/**
 * ユーザーがセッションと同じVCにいるか（Botが移動された後は、移動先のVCで判定する）
 */
export function isInSessionChannel(
  session: { channel: { id: string } },
  guild: Guild | null,
  userId: string
): boolean {
  return voiceChannelOf(guild, userId)?.id === session.channel.id;
}
