# TubeJelly 開発ガイド（Claude向け）

YouTubeの音楽・MusicVideoを、Discord Bot / LINE公式アカウント / Chrome拡張機能からJellyfinのライブラリへ保存するシステム。
Raspberry Pi（arm64）上のDocker Composeで運用している。個人利用。

## コマンド

```bash
pnpm install          # 依存関係
pnpm typecheck        # 型チェック（src とテスト）
pnpm lint             # ESLint（src と extension）
pnpm test             # node:test + tsx によるテスト（src/**/*.test.ts）
pnpm build            # dist/ へビルド
pnpm dev              # 開発起動（.env と src/config/users.json が必要）
pnpm package:extension # 拡張機能を release/tubejelly-extension-<version>.zip に出力
```

変更後は `pnpm typecheck && pnpm lint && pnpm test` がすべて通ることを確認する。

## 構成

- `src/index.ts` — Discordクライアント起動、URL貼り付けダウンロード、HTTPサーバー起動
- `src/commands/*.ts` — Discordスラッシュコマンド（`data` と `execute` をexportすると自動ロード）。表示先は `src/utils/commandScope.ts` の `DM_ONLY`（ライブラリ系）/ `GUILD_ONLY`（VC系）/ `EVERYWHERE`（help）を `data` に展開して必ず指定する（`commands.test.ts` が検査）
- `src/line/webhook.ts` — LINE Webhookのルートハンドラー
- `src/http/server.ts` — LINEと拡張機能APIが共用するHTTPサーバー（ポートは `LINE_WEBHOOK_PORT`）
- `src/extension/` — Chrome拡張機能用API（連携コード・トークン・ジョブキュー）
- `src/music/` — VC音楽再生（キュー・キャッシュ・yt-dlp/ffmpeg・再生エンジン・セッション）。設計書は `doc/agent/vc_music_design.md`。コマンドは `src/commands/` の play / skip など
- `src/utils/download.ts` — yt-dlpによるダウンロード。進捗はDiscordの `Message` 互換アダプターへ送られる
- `src/utils/userConfig.ts` — `src/config/users.json`（Git管理外）からユーザーと保存先を引く
- `extension/` — Chrome拡張機能（Manifest V3、ビルド不要の素のJS）
- `doc/agent/` — 設計書（Claude作成）

## 規約

- コメント・ログ・ユーザー向けメッセージは日本語。
- VC再生と同じNodeプロセスで動くため、同期のファイルI/O（`readFileSync`、node-id3 にパスを渡す read/update など）を使わない。イベントループが止まると音が途切れる。
- スラッシュコマンドからのダウンロード進捗は `src/utils/interactionProgress.ts` を使う（トークンは15分で失効する）。
- ESM（`"type": "module"`）。相対importは `.js` 拡張子付きで書く。
- VC再生のキャッシュは名前付きボリューム `tubejelly-cache`（`/app/cache`）。Discordの `GuildVoiceStates` インテントが必要。
- ユーザーごとの保存先は必ず `users.json` から解決し、未登録ユーザーは処理しない。
- 秘密情報（`.env`、`users.json`、`data/extension-tokens.json`）はコミットしない。トークンはハッシュで保存し、ログに出さない。
- 拡張機能のAPIを変更したら `doc/agent/chrome_extension_design.md` も更新する。
- コミットメッセージは既存の形式（`Add:` / `Fix:` / `Doc:` / `Chore:` などの接頭辞 + 日本語）に合わせる。
- リポジトリは分けず、このリポジトリで作業する。

## 注意

- ユーザー設定は `src/config/users.json`（Dockerイメージに焼き込まれる。変更時は再ビルド）。`DISCORD_TOKEN` は必須、LINEは2つの値が揃ったときのみ有効。
- セットアップ手順を変えたら `setup.sh`（`--check`）と `doc/setup/GETTING_STARTED.md` も合わせて更新する。
- Dockerfile は arm64 向け（Denoのダウンロード）。
- Dockerコンテナは UID 1001 の `nodejs` ユーザーで動く。永続データは名前付きボリューム `tubejelly-data`（`/app/data`）。
