import type { ChatInputCommandInteraction } from 'discord.js';
import { requireSession } from '../music/guards.js';
import { GUILD_ONLY } from '../utils/commandScope.js';

export const data = {
  name: 'autoplay',
  description: 'キューの最後まで再生したら、関連する曲を自動で続けるか設定',
  ...GUILD_ONLY,
  options: [
    {
      name: 'enabled',
      type: 5, // BOOLEAN
      description: '自動再生する（VCから退出するとオフに戻る）',
      required: true,
    },
  ],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const session = await requireSession(interaction);
  if (!session) return;
  const enabled = interaction.options.getBoolean('enabled', true);
  session.setAutoplay(enabled);
  await interaction.reply(`📻 自動再生: **${enabled ? 'オン' : 'オフ'}**`);
}
