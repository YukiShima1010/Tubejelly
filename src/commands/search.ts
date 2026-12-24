import type { ChatInputCommandInteraction } from 'discord.js';
import { fetchSearchList } from '../music/fetcher.js';
import { requirePlayTarget } from '../music/guards.js';
import { getMusicManager } from '../music/manager.js';
import { classifyInput } from '../music/resolver.js';
import { SEARCH_COUNT, buildSearchMenu } from '../music/search.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'search',
  description: `YouTubeを検索し、上位${SEARCH_COUNT}件から選んでVCで再生`,
  ...GUILD_ONLY,
  options: [
    {
      name: 'query',
      type: 3, // STRING
      description: '検索語（曲名など）',
      required: true,
    },
  ],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!(await requirePlayTarget(interaction))) return;

  const query = interaction.options.getString('query', true);
  await interaction.deferReply();
  if (classifyInput(query).kind !== 'search') {
    await interaction.editReply('❌ 検索語を指定してください（URLは `/play` で再生できます）。');
    return;
  }

  try {
    const entries = await fetchSearchList(query.trim(), SEARCH_COUNT);
    const menu = buildSearchMenu(interaction.user.id, entries, getMusicManager().config.maxDurationSec);
    await interaction.editReply({
      content: menu ? `🔎 **${query.trim().slice(0, 200)}** の検索結果` : '❌ 再生できる検索結果が見つかりませんでした。',
      components: menu ? [menu] : [],
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    await interaction.editReply(`❌ ${error instanceof Error ? error.message : String(error)}`);
  }
}
