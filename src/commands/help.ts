import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { EVERYWHERE } from '../utils/commandScope.js';

export const data = {
  name: 'help',
  description: 'TubeJelly Botの使い方を表示',
  ...EVERYWHERE,
};

/**
 * サーバーではVC再生、BotとのDMではライブラリの操作を説明する（コマンドの表示先と同じ。S-03）
 */

const GUILD_HELP = `
🎵 **TubeJelly Bot - ヘルプ（サーバー）**

**🔊 VC再生コマンド**（VCに参加して使用）

\`/play\` - 曲・プレイリスト・検索語をVCで再生
  • \`query\`: YouTubeのURL、プレイリストのURL、または曲名（必須）
  • \`shuffle\`: プレイリストをシャッフルして追加（省略可）
\`/playnext\` - 再生中の曲の次に追加
\`/search\` - 検索結果の上位5件から選んで再生
\`/skip\` \`/previous\` - 次の曲・前の曲へ（\`/previous\` は再生から5秒以上なら曲の最初から）
\`/pause\` \`/resume\` \`/stop\` \`/leave\` - 再生の操作
\`/seek\` - 再生中の曲の指定位置へ（\`/seek position:1:30\`）
\`/autoplay\` - キューの終了後に関連する曲を続ける
\`/loop\` - ループ（なし／キュー全体／1曲）
\`/shuffle\` - 未再生分をシャッフル
\`/queue\` \`/nowplaying\` - キューと再生中の曲を表示（\`/queue page:2\` で続き）
\`/remove\` \`/jump\` - 番号でキューの曲を削除・移動
\`/clear\` - 再生中の曲以外をキューから削除
\`/save\` - 再生中の曲をJellyfinにMP3で保存

**🎛 再生中の表示のボタン**
⏮ 前へ ／ ⏯ 一時停止・再開 ／ ⏭ スキップ ／ ⏹ 停止
🔁 ループ切替 ／ 🔀 シャッフル ／ 📜 キュー（自分だけに表示） ／ 💾 保存

💡 Botと同じVCに参加している登録済みユーザーだけが操作できます（📜・💾 と \`/queue\` \`/nowplaying\` \`/save\` は同じサーバーにいれば使えます）。再生した曲は7日間キャッシュされます。

📥 ライブラリへの保存・編集（\`/add\` \`/list\` など）は、**BotとのDM**で使えます。
`.trim();

const DM_HELP_DOWNLOAD = `
🎵 **TubeJelly Bot - ヘルプ（DM）**

YouTubeの音楽をMP3、MusicVideoをMP4としてJellyfinのライブラリに保存します。

**📥 ダウンロードコマンド**

\`/add\` - YouTube動画を1曲ダウンロード
  • \`url\`: YouTubeのURL（必須）
  • \`title\` \`artist\` \`album\`: 曲名・アーティスト名・アルバム名（省略可）
  • \`video\`: MusicVideoとして保存（省略時はいいえ）
  **例:** \`/add url:https://youtube.com/watch?v=xxx title:素晴らしい曲 artist:歌手A album:アルバムB\`
  💡 \`youtube.com/...\` \`youtu.be/...\` \`music.youtube.com/...\` とLiveアーカイブ（\`/live/\`）に対応しています。

\`/add_list\` - YouTubeプレイリストを一括ダウンロード
  • \`url\`: プレイリストのURL（必須）
  • \`artist\` \`album\`: 全曲に適用（省略可）
  • \`max\`: 最大ダウンロード数（省略可）
  • \`video\`: MusicVideoとして保存（省略時はいいえ）

\`/video\` - MusicVideoを単体ダウンロード（最大1080p、MP4）
\`/video_list\` - 保存済みMusicVideoを表示（\`page\` で続き）
\`/video_delete index:3\` - 保存済みMusicVideoを削除

💡 URLをそのまま送っても保存できます（本文に「動画」を含めるとMusicVideo）。
`.trim();

const DM_HELP_MANAGE = `
**📚 管理コマンド**

\`/list\` - ライブラリ内の曲を10曲ずつ表示（\`/list page:2\` で続き）
\`/edit\` - 曲のメタデータを編集
  • \`index\`: 曲の番号（必須、/listで確認）
  • \`title\` \`artist\` \`album\`: 新しい値（省略可）
  **例:** \`/edit index:5 title:新しいタイトル artist:新アーティスト\`
\`/delete index:3\` - 曲を削除

\`/artists list\` - アーティスト一覧と曲数
\`/artists rename old:旧名 new:新名\` - アーティスト名を一括変更
  💡 YouTubeのチャンネル名がアーティスト名になっている場合に便利です。

\`/link code:TJ-XXXX-XXXX\` - Chrome拡張機能を連携（コードをそのまま送ってもOK）

**💡 Tips**
• アーティスト名とアルバム名を指定すると、Jellyfinで整理されやすくなります（アーティスト/アルバム/曲名.mp3）
• ダウンロード済みの曲は自動的にスキップされます
• このBotは登録済みユーザーのみ使用できます

🔊 VCでの再生（\`/play\` など）は、Botがいる**サーバー**で使えます。
`.trim();

/**
 * 表示するメッセージ（Discordの1メッセージは2000文字までのため分ける）
 */
export function buildHelpMessages(inGuild: boolean): string[] {
  return inGuild ? [GUILD_HELP] : [DM_HELP_DOWNLOAD, DM_HELP_MANAGE];
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const inGuild = interaction.inGuild();
  // サーバーではチャンネルを埋めないよう、本人にだけ表示する
  const flags = inGuild ? MessageFlags.Ephemeral : undefined;
  const [first, ...rest] = buildHelpMessages(inGuild);
  await interaction.reply({ content: first, flags });
  for (const content of rest) {
    await interaction.followUp({ content, flags });
  }
}
