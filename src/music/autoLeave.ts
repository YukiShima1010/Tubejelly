/**
 * 自動退出とVC移動の判定（純粋関数。設計書 6.9）
 */

export interface MemberLike {
  user: { bot: boolean };
}

/**
 * チャンネルにいる人間（Bot以外）の数
 */
export function countHumans(members: Iterable<MemberLike>): number {
  let count = 0;
  for (const member of members) {
    if (!member.user.bot) count++;
  }
  return count;
}

export type EmptyLeaveDecision = 'stay' | 'leave-now' | 'wait';

/**
 * 人間がいなくなったときの動作を決める
 * - 人間が残っている: 'stay'
 * - 全員いなくなり、猶予が0: 'leave-now'（すぐ退出）
 * - 全員いなくなり、猶予がある: 'wait'（猶予の間に戻れば取り消す）
 */
export function decideEmptyLeave(humanCount: number, graceMs: number): EmptyLeaveDecision {
  if (humanCount > 0) return 'stay';
  return graceMs > 0 ? 'wait' : 'leave-now';
}

export interface VoiceUpdate {
  guildId: string;
  /** 状態が変わったユーザー */
  userId: string;
  oldChannelId: string | null;
  newChannelId: string | null;
}

export interface SessionPlace {
  guildId: string;
  channelId: string;
  /** このBot自身のユーザーID */
  botId: string;
}

export type VoiceUpdateAction = 'ignore' | 'recount' | 'follow';

/**
 * voiceStateUpdate を受けてセッションがすることを決める
 * - このBotがセッションと違うVCにいる: 'follow'（移動先へ追従し、人数を数え直す）
 * - セッションのVCへの出入り: 'recount'（人数を数え直す）
 * - それ以外（別サーバー・別のVC）: 'ignore'
 *
 * Botの切断（移動先なし）は 'follow' にしない。終了は接続状態の通知（4014）の側で行う
 */
export function decideVoiceUpdate(update: VoiceUpdate, session: SessionPlace): VoiceUpdateAction {
  if (update.guildId !== session.guildId) return 'ignore';
  if (
    update.userId === session.botId &&
    update.newChannelId !== null &&
    update.newChannelId !== session.channelId
  ) {
    return 'follow';
  }
  if (update.oldChannelId === session.channelId || update.newChannelId === session.channelId) return 'recount';
  return 'ignore';
}
