import type { ChatInputCommandInteraction } from 'discord.js';
import { runPlay } from '../music/guards.js';

export const data = {
  name: 'play',
  description: 'YouTube / YouTube Musicの曲・プレイリストをVCで再生',
  contexts: [0], // サーバー内のみ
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
