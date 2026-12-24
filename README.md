# 🎶 TubeJelly

<div align="center">

<img width="2240" height="1260" alt="Tubejelly-header" src="https://github.com/user-attachments/assets/f7690e0b-617d-49ee-aae0-49a1b65da611" />

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-007ACC.svg?logo=typescript&style=flat&logoColor=white">
  <img src="https://img.shields.io/badge/Discord.js-5865F2.svg?logo=discord&style=flat&logoColor=white">
  <img src="https://img.shields.io/badge/Node.js-339933.svg?logo=node.js&style=flat&logoColor=white">
  <img src="https://img.shields.io/badge/Docker-2496ED.svg?logo=docker&style=flat&logoColor=white">
</p>

**好きな音楽を好きなだけ**

_簡単に音楽をJellyfinのライブラリに追加_

[セットアップガイド](./doc/setup/GETTING_STARTED.md) • [利用ガイド](./doc/USAGE.md) • [Chrome拡張機能](./doc/EXTENSION.md) • [運用ガイド](./doc/RASPBERRY_PI_OPERATIONS.md) • [トラブルシューティング](./doc/TROUBLESHOOTING.md)

</div>

TubeJellyは、YouTube上に投稿されている音楽及びMusicVideoをDiscordまたはLINEで送信するだけで、Jellyfinのライブラリへ保存することのできるBot及びその機能を提供するシステムです。Chrome拡張機能を使えば、開いているYouTube動画をボタン1つで保存できます。Discordのボイスチャンネルで YouTube / YouTube Music を再生することもできます。

なお、初期OSS公開バージョンは`3.0.0`です。

---

## 機能

- DiscordBotを介してYouTubeの音楽やMusicVideoをJellyfinのライブラリに保存
- LINE Messaging API(LINE公式アカウント)を介してYouTubeの音楽やMusicVideoをJellyfinのライブラリに保存
- YouTubeのライブラリの一括保存、個数制限での保存
- ミュージックビデオのダウンロード（最大画質は容量の都合で1080p）
- 音楽とMusicVideoを別々のホストディレクトリへ保存
- ダウンロード済みの音楽の重複保存を防止
- ダウンロード済みの音楽のタイトル・アーティスト名の変更及び削除
- 複数ユーザーに対応（ユーザーごとに保存先と利用権限を分離）
- DiscordとLINEの両方を同時に利用可能
- Chrome拡張機能から、開いているYouTube動画をボタン1つで保存（Discord/LINEでコードを送るだけで連携）
- DiscordのボイスチャンネルでYouTube / YouTube Musicの曲・プレイリスト・検索語を再生（キュー・ループ・シャッフル・シーク・自動再生、ボタン操作）
- Docker Composeでの運用が可能

---

## セットアップ

詳しい手順（Discord Botの作り方、IDの調べ方、LINE・Cloudflare Tunnelの設定など）は **[セットアップガイド](./doc/setup/GETTING_STARTED.md)** にまとめています。ここでは流れだけを示します。

### 1. 必要なもの

| 必要なもの | 備考 |
| --- | --- |
| arm64 の Linux（Raspberry Pi など） | Dockerfileは arm64 向け（x86_64 は[トラブルシューティング](./doc/TROUBLESHOOTING.md#ビルドに失敗するexec-format-error-など)参照） |
| Docker Engine + Docker Compose v2 | `docker compose version` が動くこと。yt-dlp・ffmpeg・Node.js はイメージに含まれます |
| Jellyfin | 音楽・MusicVideo用のライブラリディレクトリ |
| Discord Bot | **必須**。MESSAGE CONTENT INTENT をオン。VC再生を使う場合は `Embed Links` `Connect` `Speak` の権限も付けて招待 |
| LINE Messaging API チャネル | 任意 |
| Cloudflare Tunnel | LINE・Chrome拡張機能を使う場合 |

### 2. クイックスタート

```bash
# 1. 取得
git clone https://github.com/YukiShima1010/Tubejelly.git tubejelly
cd tubejelly

# 2. 保存先を docker-compose.yml の volumes に合わせて作成（コンテナは UID 1001 で動作）
#    docker-compose.yml の volumes のホスト側パスも自分の環境に書き換える
sudo mkdir -p /srv/jellyfin/music /srv/jellyfin/video
sudo chown -R 1001:1001 /srv/jellyfin/music /srv/jellyfin/video

# 3. ユーザー登録（DiscordのユーザーIDと、コンテナ側の保存先を設定）
cp src/config/users.json.sample src/config/users.json
nano src/config/users.json

# 4. 環境変数（最低限 DISCORD_TOKEN）
cp .env.example .env
nano .env

# 5. チェック・ビルド・起動
./setup.sh
docker compose up -d
docker compose logs -f tubejelly
```

`./setup.sh` は、`.env`・`users.json`・`docker-compose.yml` の設定ミス（未設定のトークン、サンプルのままのID、存在しない・書き込めない保存先など）を見つけて直し方を表示します。チェックだけ行う場合は `./setup.sh --check` を使います。

> [!IMPORTANT]
> - `src/config/users.json` はDockerイメージに焼き込まれます。変更したら `docker compose up -d --build` で反映してください。
> - `users.json` の `MUSIC_DL_DIR` / `VIDEO_DL_DIR` は、`docker-compose.yml` の volumes の**コンテナ側**のパス（`/music` など）を指定します。

エラーが発生した場合は、[トラブルシューティング](./doc/TROUBLESHOOTING.md)を参照してください。

---

## ドキュメント

- **[セットアップガイド](./doc/setup/GETTING_STARTED.md)** - セットアップに関する詳細な手順を記載しています。
- **[利用ガイド](./doc/USAGE.md)** - DiscordとLINEのコマンド一覧、基本的な使い方を記載しています。
- **[運用ガイド](./doc/RASPBERRY_PI_OPERATIONS.md)** - 本番環境の運用方法を記載しています。
- **[トラブルシューティング](./doc/TROUBLESHOOTING.md)** - トラブルの原因と解決方法を記載しています。
- **[Chrome拡張機能ガイド](./doc/EXTENSION.md)** - 拡張機能の導入・連携・使い方を記載しています。

---

## プロジェクト構成

```
tubejelly/
├─ .dockerignore                 # Dockerイメージへコピーしないファイルを定義
├─ .env.example                  # 環境変数の設定例。実際の秘密情報は含めない
├─ .gitignore                    # Git管理から除外するファイルを定義
├─ .prettierrc                   # Prettierの書式設定
├─ .github/
│  └─ FUNDING.yml                # GitHub Sponsors等の支援設定
├─ .vscode/
│  ├─ extensions.json             # 推奨VS Code拡張機能
│  ├─ launch.json                 # デバッグ起動設定
│  └─ settings.json               # ワークスペース固有のエディター設定
├─ CHANGES.md                    # バージョンごとの変更履歴
├─ Dockerfile                    # 本番用コンテナイメージのビルド定義
├─ CLAUDE.md                     # Claude Code向けの開発ガイド
├─ doc/
│  ├─ agent/
│  │  └─ chrome_extension_design.md # Chrome拡張機能の設計書
│  ├─ EXTENSION.md                # Chrome拡張機能の導入・使い方
│  ├─ RASPBERRY_PI_OPERATIONS.md # Raspberry Piでの運用手順
│  ├─ TROUBLESHOOTING.md          # よくある問題の確認手順
│  ├─ USAGE.md                    # DiscordとLINEの利用方法・コマンド一覧
│  └─ setup/
│     └─ GETTING_STARTED.md       # 初回セットアップガイド
├─ LICENSE.md                    # MITライセンス
├─ README.md                     # プロジェクト概要と利用手順
├─ SECURITY.md                   # 脆弱性報告に関する案内
├─ docker-compose.yml             # TubeJellyとCloudflare Tunnelのサービス定義
├─ eslint.config.js              # ESLint 10の設定
├─ extension/                    # Chrome拡張機能（Manifest V3、ビルド不要）
│  ├─ manifest.json
│  ├─ popup.html / popup.css / popup.js # ポップアップ画面
│  ├─ background.js               # バックグラウンドの状態確認・通知
│  └─ lib/                        # APIクライアント・保存・URL解析
├─ package.json                  # npmパッケージ情報と開発用スクリプト
├─ pnpm-lock.yaml                # pnpmの依存関係ロックファイル
├─ pnpm-workspace.yaml           # pnpmワークスペース設定
├─ scripts/
│  └─ package-extension.sh      # Chrome拡張機能をZIPに出力
├─ setup.sh                      # 設定チェック（--check）とDockerイメージのビルド
├─ tsconfig.json                 # TypeScriptコンパイラー設定（ビルド用）
├─ tsconfig.test.json            # テストを含めた型チェック用の設定
├─ tubejelly.code-workspace      # VS Codeワークスペース定義
└─ src/
  ├─ index.ts                   # Discord Bot・HTTPサーバー（LINE/拡張機能API）の起動、イベント登録
  ├─ types.ts                   # ダウンロードやユーザー設定で共有する型定義
  ├─ commands/                  # Discordのスラッシュコマンド（ライブラリ操作はDM、VC再生はサーバー）
  │  ├─ add.ts                  # YouTube動画を音楽として追加
  │  ├─ addList.ts              # YouTubeプレイリストを一括追加
  │  ├─ artists.ts              # アーティスト別の音楽一覧を表示
  │  ├─ delete.ts               # 音楽ファイルを削除
  │  ├─ edit.ts                 # 音楽のタイトルやアーティスト情報を編集
  │  ├─ help.ts                 # 利用可能なコマンドを表示
  │  ├─ link.ts                 # Chrome拡張機能の連携コードを入力
  │  ├─ list.ts                 # 音楽ファイルの一覧を表示
  │  ├─ video.ts                # YouTube動画をMusicVideoとして追加
  │  ├─ videoDelete.ts          # MusicVideoファイルを削除
  │  ├─ videoList.ts            # MusicVideoの一覧を表示
  │  └─ play.ts ほか            # VC再生（play / skip / queue / save など）
  ├─ config/
  │  ├─ users.json.sample       # ユーザー設定のサンプル（users.json としてコピーして使う）
  │  └─ users.json              # ユーザー設定（Git管理外。イメージに含まれる）
  ├─ extension/                # Chrome拡張機能API（連携コード・トークン・ジョブキュー）
  ├─ http/
  │  └─ server.ts               # LINE Webhookと拡張機能APIの共用HTTPサーバー
  ├─ music/                    # VC音楽再生（キュー・キャッシュ・再生エンジン・セッション）
  ├─ line/
  │  └─ webhook.ts              # LINE Messaging APIのWebhook処理
  └─ utils/                     # ダウンロード・ファイル操作の共通処理
    ├─ download.ts             # yt-dlpによるURL解析・音楽と動画のダウンロード
    ├─ fileManager.ts          # ファイル一覧、存在確認、サイズや再生時間の取得
    ├─ metadata.ts             # 音楽ファイルのメタデータ読み書き
    └─ userConfig.ts           # users.json からユーザー別の保存先を取得
```

---

## 技術スタック

### コア技術

| カテゴリ                   | 技術               | バージョン                                    |
| -------------------------- | ------------------ | --------------------------------------------- |
| **ランタイム**             | Node.js            | `>=22.0.0`（Docker: `node:22-bookworm-slim`） |
| **言語**                   | TypeScript         | `6.0`                                         |
| **Discord連携**            | discord.js         | `^14.28.1`                                    |
| **LINE連携**               | LINE Messaging API | 外部API（SDKなし）                            |
| **Chrome拡張機能**         | Manifest V3        | ビルド不要の素のJavaScript                    |
| **モジュール形式**         | Node.js ESM        | `"type": "module"`                            |
| **パッケージマネージャー** | pnpm               | `>=12.0.0`（`packageManager`: `12.16.1`）     |

### ユーティリティ

| 用途                   | ライブラリ     | バージョン |
| ---------------------- | -------------- | ---------- |
| **ターミナル表示**     | chalk          | `^6.0.1`   |
| **外部コマンド実行**   | execa          | `^10.2.1`  |
| **音楽メタデータ解析** | music-metadata | `^12.7.0`  |
| **ID3タグ編集**        | node-id3       | `^0.2.9`   |
| **環境変数**           | dotenv         | `^18.0.10` |

### インフラ

| 技術                  | 用途                                                       |
| --------------------- | ---------------------------------------------------------- |
| **Docker**            | Node.js、ffmpeg、Python、yt-dlp、Denoを含むコンテナ化（arm64） |
| **Docker Compose**    | TubeJelly本体とCloudflare Tunnelのマルチコンテナ管理       |
| **Cloudflare Tunnel** | LINE WebhookとChrome拡張機能APIを外部公開                  |
| **ffmpeg**            | 音声・動画の変換。Dockerイメージに導入                     |
| **yt-dlp**            | YouTubeの動画情報取得とダウンロード。Dockerイメージに導入  |
| **Jellyfin**          | ダウンロードした音楽・MusicVideoの保存先およびメディア管理 |

### 開発ツール

| 用途                  | ツール                                    | バージョン |
| --------------------- | ----------------------------------------- | ---------- |
| **静的解析**          | ESLint                                    | `^10.15.0` |
| **TypeScript ESLint** | @typescript-eslint/parser / eslint-plugin | `^8.73.0`  |
| **型定義**            | @types/node                               | `^26.6.6`  |
| **開発実行**          | tsx                                       | `^4.23.15` |
| **テスト**            | node:test（tsx経由）                      | Node.js標準 |
| **ビルド**            | TypeScript Compiler（`tsc`）              | `6.0`      |

---

## ロゴ・ヘッダー画像の著作権

本プロジェクトで使用しているロゴおよびヘッダー画像の著作権は、制作者である**YukiShima1010**が保有しています。これらの画像は、MITライセンスの対象となるソースコードには含まれません。無断転載、改変、再配布、商用利用を禁止します。

---

## 免責事項

このプロジェクトは、YouTubeの音楽及びMusicVideoをJellyfinのライブラリに保存するためのツールです。YouTubeの利用規約に従って使用してください。TubeJellyの使用によって生じた損害について、作者は一切責任を負いません。

---

## 開発者

**YukiShima1010**

- GitHub: [@YukiShima1010](https://github.com/YukiShima1010)
- Repository: [TubeJelly](https://github.com/YukiShima1010/Tubejelly)

<div align="center">

**Let`s Enjoy Music!** 🌟

_好きな音楽を好きなだけ_

</div>

---

## ライセンス

このプロジェクトはMITライセンスの下で公開されています。詳細は[LICENSE.md](./LICENSE.md)を参照してください。

---

## コピーライト

`Copyright © 2026 YukiShima1010. All rights reserved.`