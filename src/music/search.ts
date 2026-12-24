import {
  ActionRowBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { YOUTUBE_WATCH_URL, checkRejection, type YtInfo } from './fetcher.js';
import { enqueue, requirePlayTarget } from './guards.js';
import { formatClock } from './nowPlaying.js';
import { isValidVideoId } from './resolver.js';

/**
 * /search の結果の選択メニュー。選んだ動画IDはメニューの値に入るため、Bot側では状態を持たない
 */

export const SEARCH_PREFIX = 'vcsearch:';
export const SEARCH_COUNT = 5;
const MAX_TEXT = 100;

function truncate(text: string): string {
  if (text.length <= MAX_TEXT) return text;
  let result = '';
  // 絵文字などの途中で切らない
  for (const char of text) {
    if (result.length + char.length > MAX_TEXT - 1) break;
    result += char;
  }
  return `${result}…`;
}

/** 再生できる候補だけの選択メニュー。候補が無ければ null */
export function buildSearchMenu(
  ownerId: string,
  entries: YtInfo[],
  maxDurationSec: number
): ActionRowBuilder<StringSelectMenuBuilder> | null {
  const playable = new Map<string, YtInfo>();
  for (const entry of entries) {
    if (!checkRejection(entry, maxDurationSec) && !playable.has(entry.id)) playable.set(entry.id, entry);
  }
  if (playable.size === 0) return null;

  const options = [...playable.values()].slice(0, SEARCH_COUNT).map((entry) => {
    const clock = entry.duration ? formatClock(entry.duration) : '--:--';
    return {
      label: truncate(entry.title?.trim() || entry.id),
      description: truncate(`${clock} ・ ${entry.uploader || entry.channel || '投稿者不明'}`),
      value: entry.id,
    };
  });
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`${SEARCH_PREFIX}${ownerId}`)
      .setPlaceholder('再生する曲を選んでください')
      .addOptions(options)
  );
}

export async function handleSearchSelect(interaction: StringSelectMenuInteraction): Promise<void> {
  if (interaction.customId.slice(SEARCH_PREFIX.length) !== interaction.user.id) {
    await interaction.reply({
      content: '❌ 検索した人だけが選べます。',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const target = await requirePlayTarget(interaction);
  if (!target) return;
  const [videoId] = interaction.values;
  if (!videoId || !isValidVideoId(videoId)) return;

  // 二重に選ばれないよう、先にメニューを外す
  await interaction.update({ content: '⏳ 追加しています...', components: [] });
  await enqueue(interaction, target, YOUTUBE_WATCH_URL(videoId), 'end', false);
}
