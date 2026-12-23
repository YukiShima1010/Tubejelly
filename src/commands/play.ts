import type { ChatInputCommandInteraction } from 'discord.js';
import { runPlay } from '../music/guards.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'play',
  description: 'YouTube / YouTube Musicの曲・プレイリストをVCで再生',
  ...GUILD_ONLY,
  options: [
    {
      name: 'query',
      type: 3, // STRING
      description: '曲名・YouTubeのURL・プレイリストのURL',
      required: true,
    },
    {
      name: 'shuffle',
      type: 5, // BOOLEAN
      description: 'プレイリストをシャッフルして追加する（初期値: いいえ）',
      required: false,
    },
  ],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await runPlay(interaction, 'end');
}
