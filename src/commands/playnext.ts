import type { ChatInputCommandInteraction } from 'discord.js';
import { runPlay } from '../music/guards.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'playnext',
  description: '再生中の曲の次に曲を追加',
  ...GUILD_ONLY,
  options: [
    {
      name: 'query',
      type: 3, // STRING
      description: '曲名・YouTubeのURL・プレイリストのURL',
      required: true,
    },
  ],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await runPlay(interaction, 'next');
}
