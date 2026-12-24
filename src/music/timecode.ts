/**
 * 再生位置の入力（「90」「1:30」「1:02:03」）を秒にする。解釈できなければ null
 */
export function parsePosition(input: string): number | null {
  const match = /^(?:(?:(\d{1,2}):)?(\d{1,3}):)?(\d{1,5})$/.exec(input.trim());
  if (!match) return null;
  const [, hours, minutes, seconds] = match;
  // 「:」で区切ったときは、下の桁を60未満に限る
  if (minutes !== undefined && Number(seconds) >= 60) return null;
  if (hours !== undefined && Number(minutes) >= 60) return null;
  return Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds);
}
