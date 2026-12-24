import {
  Client,
  GatewayIntentBits,
  Events,
  REST,
  Routes,
  ActivityType,
  Collection,
  Partials,
  MessageFlags,
  type ChatInputCommandInteraction,
  type RepliableInteraction,
} from 'discord.js';
import { promises as fs } from 'fs';
import * as dotenv from 'dotenv';
import chalk from 'chalk';
import { fileURLToPath, pathToFileURL } from 'url';
import { dirname, join } from 'path';
import { loadUserConfig } from './utils/userConfig.js';
import { createLineWebhookHandler } from './line/webhook.js';
import { startHttpServer, type RouteHandler } from './http/server.js';
import { createExtensionApiHandler } from './extension/api.js';
import { getExtensionService, getExtensionTokenStorePath } from './extension/instance.js';
import {
  downloadAsMP3,
  downloadAsVideo,
  downloadPlaylist,
  downloadVideoPlaylist,
  getPlaylistInfo,
  getVideoInfo,
} from './utils/download.js';
import { getUserMusicPath, getUserVideoPath } from './utils/userConfig.js';
import { checkCommandScope } from './utils/commandScope.js';
import { findPastedYouTube, parseBooleanEnv } from './utils/urlPaste.js';
import { ALL_ARTISTS_PREFIX, handleAllArtistsButton } from './commands/artists.js';
import { getMusicManager } from './music/manager.js';
import { SEARCH_PREFIX, handleSearchSelect } from './music/search.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// 環境変数
const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const LINE_CHANNEL_SECRET = process.env.LINE_CHANNEL_SECRET;
const LINE_CHANNEL_ACCESS_TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN;
const LINE_WEBHOOK_PORT = Number(process.env.LINE_WEBHOOK_PORT ?? '3000');
/** サーバーのチャンネルに貼られたYouTubeのURLをダウンロードする（DMでは常に有効） */
const GUILD_URL_DOWNLOAD = parseBooleanEnv(process.env.DISCORD_GUILD_URL_DOWNLOAD, true);

if (!DISCORD_TOKEN) {
  console.error(chalk.red('❌ DISCORD_TOKEN が設定されていません'));
  process.exit(1);
}

// Discordクライアントの初期化
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.GuildVoiceStates, // VC内の人数の把握（全員退出で自動退出）
  ],
  partials: [Partials.Channel], // DMチャンネルのキャッシュを有効化
});

// コマンドコレクション
interface Command {
  data: {
    name: string;
    description: string;
    /** 表示先（src/utils/commandScope.ts） */
    contexts?: number[];
    options?: unknown[];
  };
  execute: (interaction: ChatInputCommandInteraction) => Promise<void>;
}

const commands = new Collection<string, Command>();

// ユーザーディレクトリの確認
async function ensureUserDirs(): Promise<void> {
  const config = await loadUserConfig();
  const userEntries = config.flatMap((entry) => [
    { userId: entry.DISCORD_USER_ID ?? entry.NAME ?? 'unknown', path: entry.MUSIC_DL_DIR },
    { userId: entry.DISCORD_USER_ID ?? entry.NAME ?? 'unknown', path: entry.VIDEO_DL_DIR },
  ]);

  for (const { userId, path } of userEntries) {
    try {
      await fs.access(path);
      console.log(chalk.green(`✓ ユーザー ${userId} のディレクトリにアクセス可能: ${path}`));
    } catch (error) {
      if (error instanceof Error && error.message.includes('ENOENT')) {
        try {
          await fs.mkdir(path, { recursive: true });
          console.log(chalk.green(`✓ ユーザー ${userId} のディレクトリを作成: ${path}`));
        } catch {
          console.warn(
            chalk.yellow(`⚠️ ユーザー ${userId} のディレクトリの作成に失敗しました: ${path}`)
          );
        }
      } else {
        console.warn(
          chalk.yellow(`⚠️ ユーザー ${userId} のディレクトリへのアクセスに問題があります: ${path}`)
        );
      }
    }
  }
}

// コマンドを動的にロード
async function loadCommands() {
  const commandsPath = join(__dirname, 'commands');
  // ビルド後は .js、開発時（tsx）は .ts を読む。テストと型定義は除く
  const commandFiles = (await fs.readdir(commandsPath)).filter(
    (file) => /\.(js|ts)$/.test(file) && !/\.(test|d)\.(js|ts)$/.test(file)
  );

  for (const file of commandFiles) {
    const filePath = join(commandsPath, file);
    // Windowsの絶対パスはそのまま import できないため、file:// URL にする
    const command = await import(pathToFileURL(filePath).href);

    if ('data' in command && 'execute' in command) {
      commands.set(command.data.name, command);
      console.log(chalk.green(`✓ コマンドをロード: ${command.data.name}`));
    } else {
      console.warn(
        chalk.yellow(`⚠️ ${file} は必要な "data" または "execute" プロパティがありません`)
      );
    }
  }
}

// スラッシュコマンドを登録
async function registerCommands() {
  const commandsData = Array.from(commands.values()).map((cmd) => cmd.data);

  const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN!);

  try {
    console.log(chalk.blue(`🔄 ${commandsData.length}個のスラッシュコマンドを登録中...`));

    // グローバルコマンドとして登録
    await rest.put(Routes.applicationCommands(client.user!.id), {
      body: commandsData,
    });

    console.log(chalk.green(`✓ スラッシュコマンドの登録完了`));
  } catch (error) {
    console.error(chalk.red('❌ スラッシュコマンドの登録に失敗:'), error);
  }
}

// Botの準備完了イベント
client.once(Events.ClientReady, async (c) => {
  console.log(chalk.green.bold(`\n✅ TubeJelly Bot が起動しました！`));
  console.log(chalk.cyan(`👤 ログイン: ${c.user.tag}`));

  // ステータスを設定
  client.user?.setActivity('YouTube Music 🎵', { type: ActivityType.Listening });

  // ユーザーディレクトリの確認
  await ensureUserDirs();

  // コマンドをロード
  await loadCommands();

  // スラッシュコマンドを登録
  await registerCommands();

  // VC音楽再生のキャッシュ（起動時の清掃と定期清掃）
  await getMusicManager()
    .start()
    .catch((error) => {
      console.error(chalk.red('❌ 音楽キャッシュの準備に失敗:'), error);
    });

  // 再起動の前まで再生していれば、続きから再生する
  await getMusicManager()
    .restoreSession(c)
    .catch((error) => {
      console.error(chalk.red('❌ 再起動前のキューの復元に失敗:'), error);
    });

  console.log(chalk.green.bold(`\n🚀 準備完了！コマンドを受け付けています。\n`));
});

/**
 * LINE Webhook と Chrome拡張機能API を共用HTTPサーバーで起動する
 */
function startHttpServerIfNeeded(): void {
  const routes: RouteHandler[] = [];
  const extensionService = getExtensionService();

  if (LINE_CHANNEL_SECRET && LINE_CHANNEL_ACCESS_TOKEN) {
    routes.push(
      createLineWebhookHandler({
        channelSecret: LINE_CHANNEL_SECRET,
        channelAccessToken: LINE_CHANNEL_ACCESS_TOKEN,
        extensionService,
      })
    );
    console.log(chalk.green('✓ LINE連携を有効化: /line/webhook'));
  } else {
    console.log(
      chalk.yellow(
        '⚠️ LINE連携は無効です（LINE_CHANNEL_SECRET / LINE_CHANNEL_ACCESS_TOKEN が未設定）'
      )
    );
  }

  if (extensionService) {
    routes.push(createExtensionApiHandler(extensionService));
    console.log(
      chalk.green(`✓ Chrome拡張機能APIを有効化: /ext/v1 (トークン保存先: ${getExtensionTokenStorePath()})`)
    );
  } else {
    console.log(chalk.yellow('⚠️ Chrome拡張機能APIは無効です（EXTENSION_API_ENABLED=true で有効化）'));
  }

  if (routes.length === 0) return;

  if (Number.isNaN(LINE_WEBHOOK_PORT) || LINE_WEBHOOK_PORT < 1 || LINE_WEBHOOK_PORT > 65535) {
    console.warn(
      chalk.yellow(
        `⚠️ LINE_WEBHOOK_PORT が不正です: ${process.env.LINE_WEBHOOK_PORT}（LINE連携・Chrome拡張機能APIとも起動しません）`
      )
    );
    return;
  }

  startHttpServer(LINE_WEBHOOK_PORT, routes).on('error', (error) => {
    console.error(chalk.red('❌ HTTPサーバーの起動に失敗:'), error);
  });
}

/**
 * エラー時の返信。返信自体の失敗（トークン失効など）は記録だけして握りつぶす
 */
async function replyError(interaction: RepliableInteraction, content: string): Promise<void> {
  try {
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
    } else {
      await interaction.reply({ content, flags: MessageFlags.Ephemeral });
    }
  } catch (error) {
    console.warn(chalk.yellow('⚠️ エラーの返信に失敗:'), error instanceof Error ? error.message : error);
  }
}

// インタラクション（スラッシュコマンド・ボタン）の処理
client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isButton()) {
    try {
      if (interaction.customId.startsWith('vc:')) {
        await getMusicManager().handleButton(interaction);
      } else if (interaction.customId.startsWith(ALL_ARTISTS_PREFIX)) {
        await handleAllArtistsButton(interaction);
      }
    } catch (error) {
      console.error(chalk.red(`❌ ボタンの処理エラー: ${interaction.customId}`), error);
      await replyError(interaction, '❌ ボタンの処理中にエラーが発生しました。');
    }
    return;
  }

  if (interaction.isStringSelectMenu()) {
    try {
      if (interaction.customId.startsWith(SEARCH_PREFIX)) await handleSearchSelect(interaction);
    } catch (error) {
      console.error(chalk.red(`❌ 選択メニューの処理エラー: ${interaction.customId}`), error);
      await replyError(interaction, '❌ 選択した曲の処理中にエラーが発生しました。');
    }
    return;
  }

  if (!interaction.isChatInputCommand()) return;

  const command = commands.get(interaction.commandName);
  if (!command) {
    console.warn(chalk.yellow(`⚠️ 不明なコマンド: ${interaction.commandName}`));
    return;
  }

  // コマンド一覧の反映が遅れて、表示先と違う場所から実行された場合（S-03）
  const scopeError = checkCommandScope(command.data.contexts, interaction.inGuild());
  if (scopeError) {
    await replyError(interaction, scopeError);
    return;
  }

  try {
    console.log(
      chalk.blue(
        `📨 コマンド実行: /${interaction.commandName} (ユーザー: ${interaction.user.tag}, ID: ${interaction.user.id})`
      )
    );
    await command.execute(interaction);
  } catch (error) {
    console.error(chalk.red(`❌ コマンド実行エラー: /${interaction.commandName}`), error);
    await replyError(interaction, '❌ コマンドの実行中にエラーが発生しました。');
  }
});

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot) return;
  const inDM = message.channel.isDMBased();

  // Chrome拡張機能の連携コード（コードが他人に見えないよう、DMのみ受け付ける）
  const extensionService = getExtensionService();
  if (extensionService && inDM) {
    try {
      const pairingReply = await extensionService.handlePairingMessage(
        message.content,
        message.author.id,
        'discord'
      );
      if (pairingReply) {
        await message.reply(pairingReply);
        return;
      }
    } catch (error) {
      console.error(chalk.red('❌ 連携コード処理エラー:'), error);
      return;
    }
  }

  // サーバーでの貼り付けは DISCORD_GUILD_URL_DOWNLOAD=false で無効にできる
  if (!inDM && !GUILD_URL_DOWNLOAD) return;

  const pasted = findPastedYouTube(message.content);
  if (!pasted) return;

  const { isVideo } = pasted;
  const downloadPath = isVideo
    ? await getUserVideoPath(message.author.id)
    : await getUserMusicPath(message.author.id);
  if (!downloadPath) {
    // サーバーでは未登録の人の貼り付けに反応しない（会話のURL共有を邪魔しない）
    if (inDM) {
      await message.channel.send(
        isVideo ? '❌ MusicVideoの保存先が未設定です。' : '❌ 音楽の保存先が未設定です。'
      );
    }
    return;
  }

  try {
    const { playlistUrl } = pasted;
    if (playlistUrl) {
      const playlistInfo = await getPlaylistInfo(playlistUrl);
      if (playlistInfo.videos.length === 0) {
        await message.channel.send('❌ プレイリストに動画が見つかりませんでした。');
        return;
      }
      const result = isVideo
        ? await downloadVideoPlaylist(playlistInfo, message, downloadPath)
        : await downloadPlaylist(playlistInfo, message, downloadPath);
      await message.channel.send(
        `📊 ${isVideo ? 'MusicVideo' : '音楽'}プレイリスト完了\n✅ 成功: ${result.successful.length}件\n` +
          `⏭️ スキップ: ${result.skipped.length}件\n❌ 失敗: ${result.failed.length}件`
      );
      return;
    }

    const { videoUrl } = pasted;
    if (!videoUrl) return;
    const videoInfo = await getVideoInfo(videoUrl);
    const result = isVideo
      ? await downloadAsVideo(videoUrl, videoInfo, message, downloadPath)
      : await downloadAsMP3(videoUrl, videoInfo, message, downloadPath);
    await message.channel.send(
      result.skipped
        ? `⏭️ 既存ファイルのためスキップ: ${result.filename}`
        : `✅ ダウンロード完了: ${result.filename}`
    );
  } catch (error) {
    console.error(chalk.red('❌ URL貼り付けダウンロードエラー:'), error);
    await message.channel
      .send(`❌ ダウンロード失敗: ${error instanceof Error ? error.message : String(error)}`)
      .catch(() => {});
  }
});

// VC内の人数が変わったときの自動退出
client.on(Events.VoiceStateUpdate, (oldState, newState) => {
  try {
    getMusicManager().handleVoiceStateUpdate(oldState, newState);
  } catch (error) {
    console.error(chalk.red('❌ VC状態の処理エラー:'), error);
  }
});

// エラーハンドリング
client.on(Events.Error, (error) => {
  console.error(chalk.red('❌ Discordクライアントエラー:'), error);
});

process.on('unhandledRejection', (error) => {
  console.error(chalk.red('❌ 未処理のPromise拒否:'), error);
});

// 停止シグナル（docker stop）で、再生とダウンロードを止めてVCから退出してから終了する
let shuttingDown = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(chalk.yellow(`\n🛑 ${signal} を受信。終了します...`));
    const timer = setTimeout(() => process.exit(0), 5000);
    timer.unref();
    getMusicManager()
      .shutdown()
      .catch(() => {})
      .finally(() => {
        void client.destroy();
        process.exit(0);
      });
  });
}

// HTTPサーバー（LINE Webhook・Chrome拡張機能API）はDiscordの準備状態に関係なく起動する
startHttpServerIfNeeded();

// Botを起動
client.login(DISCORD_TOKEN).catch((error) => {
  console.error(chalk.red('❌ Discordへのログインに失敗:'), error);
  process.exit(1);
});
