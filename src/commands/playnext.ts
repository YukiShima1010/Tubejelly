import type { ChatInputCommandInteraction } from 'discord.js';
import { runPlay } from '../music/guards.js';

export const data = {
  name: 'playnext',
  description: '再生中の曲の次に曲を追加',
  contexts: [0], // サーバー内のみ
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
