/**
 * 自動退出の判定（純粋関数。設計書 6.9）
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
