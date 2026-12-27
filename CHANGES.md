# Changelog

## [3.3.1] - 2026-12-27

### Fixed

- サーバーのチャンネルにYouTubeのURLを貼っただけで、登録済みユーザーのライブラリに保存されていた。URLの貼り付けによる保存は、BotとのDMだけで受け付ける

### Removed

- 環境変数 `DISCORD_GUILD_URL_DOWNLOAD`。`.env` に残っていても無視される

## [3.3.0] - 2026-12-24

### Added

- `/seek`（再生中の曲の指定位置へ。`90`・`1:30`・`1:02:03` の形）
- `/search`（検索結果の上位5件から選んで再生）
- `/autoplay`（キューの最後まで再生したら、関連する曲を1曲ずつ自動で続ける。既定はオフ）
- Botの再起動後に、再生中だったキューを続きから再生する。再起動から10分以内で、VCに人が残っている場合だけ。期限は環境変数 `VC_RESTORE_MINUTES`（`0` で無効）

### Changed

- まだキャッシュされていない曲を `/play` したとき、動画情報の取得を2回から1回に減らした。キャッシュ済みの曲の追加では yt-dlp を起動しない
- `/save` はキャッシュ済みの音声をMP3に変換して保存し、再ダウンロードを省く。使えない場合は従来どおりダウンロードする
- 本人にだけ見える返信の指定を、discord.js の非推奨の書き方（`ephemeral`）から `MessageFlags.Ephemeral` に変更

## [3.2.1] - 2026-12-24

### Changed

- `watch?v=…&list=…` の形のURLを貼り付けたとき（Discord・LINE）と、LINEの `add` で指定したときは、その1曲だけを保存する。プレイリスト全体を保存するときは `playlist?list=…` のURLか `/add_list`（LINEは `add_list`）を使う
- 曲名が同じ別の動画は `曲名 [動画ID].mp3` として保存する。MusicVideoも同じ扱いにし、見分けるための動画のURLをMP4に埋め込む

### Fixed

- `/edit` や `/artists` で変更した後の名前が別の曲と重なると、その曲を上書きして消していた。`曲名 (2).mp3` のように番号を付けて両方残す
- 題名の括弧の中だけが違う別の動画（ライブ版など）が、保存済みとしてスキップされていた
- プレイリストの再生中にコピーしたURLを貼ると、プレイリスト全体を上限なしで保存していた
- アーティスト名・アルバム名が `..` などの場合に、ユーザーの保存先の外へ書き込めた。`.` だけの名前は `-` に置き換える
- VC再生中にBotを別のVCへ移動すると、操作できる人と自動退出の判定が元のVCのままだった。移動先へ追従し、誰もいなければ設定した猶予のあとに退出する
- VCの再接続を待つ間に接続が戻っていても、余計な再接続をしていた

## [3.2.0] - 2026-12-23

### Added

- VC音楽再生。サーバーのボイスチャンネルで YouTube / YouTube Music の曲・プレイリスト・検索語を再生（`/play` `/playnext` `/skip` `/pause` `/resume` `/stop` `/leave` `/loop` `/shuffle` `/queue` `/nowplaying` `/remove` `/clear` `/jump` `/save`）
- Now Playing の埋め込みとボタン操作（一時停止・スキップ・停止・ループ・シャッフル・保存）
- 再生した曲のキャッシュ（専用ボリューム `tubejelly-cache`、7日間保持・容量上限つき、起動時と24時間ごとに清掃）
- VCの全員退出・無操作での自動退出
- 環境変数 `VC_CACHE_DIR` `VC_CACHE_MAX_GB` `VC_CACHE_TTL_DAYS` `VC_CLEANUP_INTERVAL_HOURS` `VC_MAX_DURATION_MIN` `VC_QUEUE_MAX` `VC_PLAYLIST_MAX` `VC_IDLE_LEAVE_SECONDS` `VC_EMPTY_LEAVE_GRACE_SECONDS`
- `docker-compose.yml` に `init: true` を追加。停止シグナル（SIGTERM）で再生とダウンロードを止めてから終了
- `/previous`（前の曲へ。再生から5秒以上なら最初から）と、Now Playing の ⏮ 前へ・📜 キュー（押した人にだけ表示）ボタン
- `/queue` `/list` `/video_list` に `page` オプション
- 環境変数 `DISCORD_GUILD_URL_DOWNLOAD`（`false` でサーバーに貼られたURLの保存を止める。既定 `true`）

### Changed

- Discordのインテントに `GuildVoiceStates` を追加。Botの招待時は `Embed Links` `Connect` `Speak` の権限が必要
- コマンドの表示先を分離。ライブラリ系（`/add` `/add_list` `/video` `/video_list` `/video_delete` `/list` `/edit` `/delete` `/artists` `/link`）は**BotとのDMのみ**、VC再生系は**サーバーのみ**、`/help` は両方（場所に合わせた内容。サーバーでは本人にだけ表示）。非推奨の `dm_permission` をやめ `contexts` / `integration_types` で指定
- `/queue` `/nowplaying` `/save` と 📜・💾 ボタンは、Botと同じサーバーにいれば使えるようにした（再生を変える操作は従来どおり同じVCが必要）
- Botが別のVCで待機しているだけなら、`/play` を実行した人のVCへ移動する
- 古い Now Playing のボタンの返答を「この操作は終了しました」に統一
- ライブラリのタグ読み取りを `music-metadata`（非同期・タグ部分のみ）に、書き込みを非同期の読み書き＋一時ファイル経由に変更。`/list` などの実行中にイベントループが止まり、VC再生が途切れる問題を解消
- 開発時（`pnpm dev`）にコマンドが読み込まれなかった問題を修正（`.ts` と Windows のパスに対応）

### Fixed

- `/add_list` などが15分を超えると、インタラクションのトークン失効で以降の曲がすべて失敗していた。進捗はチャンネルへ直接送るようにした
- `/add` の進捗が別のメッセージを編集し、「ダウンロード開始...」が更新されずに残っていた
- `/list` が常に1ページ目しか表示できなかった
- サーバーで未登録ユーザーがURL（YouTube以外も含む）を貼ると「保存先が未設定」と返信していた
- `/stop` や連続失敗で止まったとき、Now Playing が更新されずボタンが残っていた
- Now Playing を手動で削除すると表示が消えたままになっていた（送り直す）
- アーティスト名の一括変更などで、指定していないコメントのタグを空で上書きしていた
- フォルダ名に `.mp3` を含むと、MP3の保存先のパスが壊れていた
- コマンドのエラー時の返信が失敗すると未処理の Promise 拒否になっていた
- テスト: Node 22 のテストランナーで `api.test.ts` がまれにファイルごと失敗していた（テスト中のログを抑止）

## [3.1.2] - 2026-12-19

### Changed

- 依存パッケージを更新（`music-metadata` `13.6.1`、`@types/node` `26.6.12`、`tsx` `4.23.16`、`eslint` `10.17.0`、`@typescript-eslint/*` `8.76.0`、`@typescript/native` `7.1.2`）
- `@typescript/native` の `7.1.2` 更新に伴い peer dependency 警告を解消（`typescript-eslint` 向けの `@typescript/typescript6@6.0.2` デュアルコンパイラ構成は継続）
- `doc/update/20261219_dependency_update_plan.md` にアップデート計画と検証結果を追加
- `SECURITY.md` の対応バージョン表を現行の `3.1.x` に合わせて更新
- `package.json` のバージョンを `3.1.2` に更新

### Security

- `pnpm-workspace.yaml` に `overrides` を追加し、`eslint` 経由の間接依存（devDependencies）の脆弱性 4 件を解消（`cross-spawn >= 7.1.1`、`minimatch >= 11.0.10`）
- `pnpm audit` / `pnpm audit --prod` ともに既知の脆弱性 0 件を確認

## [3.1.1] - 2026-11-24

### Changed

- `setup.sh` を作り直し、Docker Compose v2 に対応。`.env`・`users.json`・`docker-compose.yml` の volumes（存在・書き込み権限・保存先の一致）をチェックし、直し方を表示。`--check` でチェックのみ実行可能
- `.env.example` を整理（LINE・Cloudflare の値を空に、使われていない `JELLYFIN_MUSIC_PATH` を削除）
- セットアップガイド・README・利用ガイド・運用ガイド・トラブルシューティングを現在の動作に合わせて全面更新

## [3.1.0] - 2026-11-24

### Added

- Chrome拡張機能（`extension/`）。開いているYouTube動画を「ミュージック」「動画」を選んで追加し、待機中・実行中・成功・失敗の状態と詳細ログを表示
- 拡張機能用API（`/ext/v1`）。Discord/LINEに連携コードを送ってアカウントを紐付け
- Discordの`/link`コマンド
- `EXTENSION_API_ENABLED`、`EXTENSION_TOKEN_STORE_PATH`環境変数と名前付きボリューム`tubejelly-data`
- `pnpm test`（node:test）と`pnpm package:extension`（拡張機能のZIP出力）

### Changed

- LINE Webhookと拡張機能APIでHTTPサーバーを共用（LINE未設定でも拡張機能APIのみで起動可能、Discordの準備を待たずに起動）
- `package.json`のバージョンを3.1.0に更新

## [3.0.0] - 2026-09-27

### Added

- DiscordとLINEを`true`/`false`で個別に有効化できる設定
- 音楽用とMusicVideo用の保存先を分離したDocker設定
- Discord返信のEmbed表示
- Pinoによる構造化ログ
- OSS利用者向けのREADME設定ガイド
- セキュリティポリシーの更新

### Changed

- ユーザー設定を`USERS_CONFIG_JSON`へ集約
- Composeの個別環境依存ボリュームを削除
- Dockerをマルチステージビルドへ整理
- `tsconfig.json`から不要な設定を削除
- 旧設計資料をREADMEへ統合

### Removed

- `src/config/users.json`およびサンプル設定
- `doc/`配下の個別ドキュメント
- `ITTU_MUSIC_HOST_PATH`、`MMI_MUSIC_HOST_PATH`、`ITTU_VIDEO_HOST_PATH`