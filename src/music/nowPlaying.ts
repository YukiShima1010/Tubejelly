import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import type { LoopMode, Track } from './queue.js';

/**
 * Now Playing の Embed とボタン（設計書 10章）。組み立ては純粋関数
 */

export const BUTTON_ACTIONS = ['previous', 'toggle', 'skip', 'stop', 'loop', 'shuffle', 'queue', 'save'] as const;
export type ButtonAction = (typeof BUTTON_ACTIONS)[number];

const CUSTOM_ID_PREFIX = 'vc';
const SESSION_ID_REGEX = /^[0-9a-f]{6}$/;

export function buildCustomId(sessionId: string, action: ButtonAction): string {
  return `${CUSTOM_ID_PREFIX}:${sessionId}:${action}`;
}

/**
 * ボタンの customId を解釈する。形式が違う・未知の操作なら null
 */
export function parseCustomId(customId: string): { sessionId: string; action: ButtonAction } | null {
  const parts = customId.split(':');
  if (parts.length !== 3 || parts[0] !== CUSTOM_ID_PREFIX) return null;
  const [, sessionId, action] = parts;
  if (!SESSION_ID_REGEX.test(sessionId)) return null;
  if (!(BUTTON_ACTIONS as readonly string[]).includes(action)) return null;
  return { sessionId, action: action as ButtonAction };
}

export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(Math.floor(totalSeconds), 0);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function progressBar(position: number, duration: number, width = 10): string {
  if (duration <= 0) return '';
  const filled = Math.min(Math.max(Math.round((position / duration) * width), 0), width);
  return '▰'.repeat(filled) + '▱'.repeat(width - filled);
}

export const LOOP_LABELS: Record<LoopMode, string> = {
  off: 'なし',
  queue: 'キュー全体',
  track: '1曲',
};

export type PlaybackStatus = 'playing' | 'paused' | 'ended';

export interface NowPlayingState {
  sessionId: string;
  track: Track;
  status: PlaybackStatus;
  /** status が ended のときの表示（例: 「再生終了」「全員退出のため終了」） */
  endedReason?: string;
  positionSec: number;
  loop: LoopMode;
  /** 通し番号（1始まり） */
  queueIndex: number;
  queueSize: number;
  nextTitle?: string;
  fromCache: boolean;
  autoplay?: boolean;
}

export interface NowPlayingMessage {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
  /** 通知を飛ばさない */
  allowedMentions: { parse: [] };
}

const COLORS: Record<PlaybackStatus, number> = {
  playing: 0x57f287,
  paused: 0xfee75c,
  ended: 0x747f8d,
};

function statusLine(state: NowPlayingState): string {
  switch (state.status) {
    case 'playing':
      return '▶ 再生中';
    case 'paused':
      return '⏸ 一時停止中';
    default:
      return `⏹ ${state.endedReason ?? '再生終了'}`;
  }
}

export function buildNowPlaying(state: NowPlayingState): NowPlayingMessage {
  const { track } = state;
  const duration = track.duration;
  const clock =
    duration > 0
      ? `${formatClock(state.positionSec)} / ${formatClock(duration)}  ${progressBar(state.positionSec, duration)}`
      : formatClock(state.positionSec);

  const embed = new EmbedBuilder()
    .setColor(COLORS[state.status])
    .setAuthor({ name: statusLine(state) })
    .setTitle((track.title ?? track.query).slice(0, 256))
    .setDescription(track.author ?? null)
    .addFields(
      { name: '⏱ 再生位置', value: clock, inline: false },
      { name: '🔁 ループ', value: LOOP_LABELS[state.loop], inline: true },
      { name: '📦 再生元', value: state.fromCache ? '💾 キャッシュ' : '🌐 ストリーム', inline: true },
      { name: '⏭ 次の曲', value: (state.nextTitle ?? 'なし').slice(0, 256), inline: false },
      { name: '👤 リクエスト', value: track.auto ? '📻 自動再生' : `<@${track.requestedBy}>`, inline: true }
    )
    .setFooter({ text: `キュー ${state.queueIndex} / ${state.queueSize}${state.autoplay ? ' ・ 自動再生: オン' : ''}` });

  if (track.videoId) {
    embed.setURL(`https://www.youtube.com/watch?v=${track.videoId}`);
  }
  if (track.thumbnail) {
    embed.setThumbnail(track.thumbnail);
  }

  return {
    embeds: [embed],
    components: state.status === 'ended' ? [] : buildButtons(state),
    allowedMentions: { parse: [] },
  };
}

/**
 * 1行に置けるボタンは5個まで。8個なので4個ずつ2行に分ける（S-05）
 * 1行目: 再生の操作 / 2行目: キューの操作
 */
function buildButtons(state: NowPlayingState): ActionRowBuilder<ButtonBuilder>[] {
  const button = (action: ButtonAction, emoji: string, label: string, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(buildCustomId(state.sessionId, action)).setEmoji(emoji).setLabel(label).setStyle(style);

  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      button('previous', '⏮', '前へ'),
      button('toggle', '⏯', state.status === 'paused' ? '再開' : '一時停止', ButtonStyle.Primary),
      button('skip', '⏭', 'スキップ'),
      button('stop', '⏹', '停止', ButtonStyle.Danger)
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      button('loop', '🔁', `ループ: ${LOOP_LABELS[state.loop]}`),
      button('shuffle', '🔀', 'シャッフル'),
      button('queue', '📜', 'キュー'),
      button('save', '💾', '保存')
    ),
  ];
}

/**
 * 同じVCにいなくても（同じサーバーにいれば）使えるボタン。表示と保存だけで、再生は変えない
 */
export const SAME_GUILD_ACTIONS: readonly ButtonAction[] = ['queue', 'save'];

/**
 * ボタンの「ループ」を押したときの次のモード
 */
export function nextLoopMode(mode: LoopMode): LoopMode {
  return mode === 'off' ? 'queue' : mode === 'queue' ? 'track' : 'off';
}
