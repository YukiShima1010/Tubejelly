/**
 * スラッシュコマンドの表示先（どこでコマンド一覧に出すか）
 *
 * - contexts: 0=サーバー / 1=BotとのDM / 2=グループDM（Discordの InteractionContextType）
 * - integration_types: 0=サーバーにインストールしたBot（ユーザーインストールは使わない）
 *
 * 各コマンドの data に展開して使う（例: `{ name, description, ...DM_ONLY }`）。
 * 非推奨の dm_permission は使わない
 */

export const CONTEXT_GUILD = 0;
export const CONTEXT_BOT_DM = 1;

export interface CommandScope {
  contexts: number[];
  integration_types: number[];
}

/** サーバー内のみ（VC再生） */
export const GUILD_ONLY: CommandScope = { contexts: [CONTEXT_GUILD], integration_types: [0] };

/** BotとのDMのみ（ライブラリの操作・連携） */
export const DM_ONLY: CommandScope = { contexts: [CONTEXT_BOT_DM], integration_types: [0] };

/** どちらでも（/help） */
export const EVERYWHERE: CommandScope = {
  contexts: [CONTEXT_GUILD, CONTEXT_BOT_DM],
  integration_types: [0],
};

/**
 * 実行された場所がコマンドの表示先と合っているかを確かめる。
 * コマンド一覧の反映はDiscord側で遅れることがあるため、古い一覧から実行された場合に案内を返す
 * @returns 合っていれば null、合わなければ利用者への案内
 */
export function checkCommandScope(
  contexts: readonly number[] | undefined,
  inGuild: boolean
): string | null {
  if (!contexts || contexts.length === 0) return null;
  const where = inGuild ? CONTEXT_GUILD : CONTEXT_BOT_DM;
  if (contexts.includes(where)) return null;
  return inGuild
    ? '❌ このコマンドはBotとのDMで使用してください。'
    : '❌ このコマンドはサーバー内でのみ使用できます。';
}
