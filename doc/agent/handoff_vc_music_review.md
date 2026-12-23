# 引き継ぎ: VC音楽再生機能 設計書レビュー

- 作成日: 2026-12-22
- 依頼元: 設計書の作成者（Claude Sonnet 5.5）
- 依頼先: Claude Opus（レビュー担当）
- 対象: [vc_music_design.md](vc_music_design.md)

## 1. 依頼内容

TubeJellyに追加する「DiscordのVCでの音楽再生機能」の設計書を、実装前にレビューしてください。

- **やること**: 設計書の誤り・抜け・矛盾・実装時にハマりそうな点の指摘
- **やらないこと**: コードの実装、設計書の直接編集、コミット
- 指摘は「5. 成果物」の形式で、`doc/agent/vc_music_review_result.md` に書いてください

## 2. 先に読むもの

| ファイル | 目的 |
| --- | --- |
| `CLAUDE.md` | プロジェクトの規約（日本語、ESM、`.js` 付きimport、`users.json` で判定、秘密情報の扱い） |
| `doc/agent/vc_music_design.md` | レビュー対象（全体） |
| `src/index.ts` | Discordクライアント、intent、ボタン処理（`artists_all:` のみ）、シグナル処理の有無 |
| `src/utils/download.ts` | 既存のyt-dlp呼び出し、URL正規化（`extractYouTubeVideoId` など） |
| `src/utils/userConfig.ts` | `isRegisteredUser` |
| `src/commands/add.ts` | `Message` 互換アダプターの作り方（`/save` で再利用予定） |
| `Dockerfile`、`docker-compose.yml`、`pnpm-workspace.yaml`、`package.json` | 実行環境と依存 |

読まないでください: `.env`、`src/config/users.json`、`data/`（秘密情報。権限設定でも拒否されています）。

## 3. 背景と確定事項（蒸し返さない）

- Raspberry Pi 5（8GB）のDocker上で動作。Jellyfinが同居。コンテナ上限は2CPU / 2GB
- VCは**1つだけ**接続する。個人利用
- v1は**YouTube / YouTube Musicのみ**。Spotifyは対象外
- 再生はリアルタイム取得＋同時キャッシュ。キャッシュは `bestaudio` を**無変換**で保存、キーはvideoId、専用ボリューム
- キャッシュは最終読み取りから7日で削除。起動時と24時間ごとに掃除。容量上限は既定2GB
- 先読みは次の1曲のみ。スキップ後もダウンロードは最後まで続ける
- 音量はBot側で変更しない（各ユーザーがDiscordで調整）
- 全員退出したらすぐ退出する
- ループは `/loop` で「なし / キュー全体 / 1曲」を選ぶ。`/shuffle` は未再生分を1回並べ替える（自前のFisher-Yates）
- Embedは曲ごとに新規送信し、前のメッセージを削除する

## 4. レビューしてほしい重点

優先度の高い順です。

### 4.1 tailリーダー方式（設計書 6.2〜6.4）

yt-dlpを `--no-part` で `<videoId>.dl` へ全速ダウンロードさせ、別のリーダーが追記中のファイルを読み進めてffmpegへ流します。

- 追記中ファイルの読み取りは、Docker（overlay・名前付きボリューム）上で期待どおりに見えるか
- EOF判定の競合（yt-dlpの終了と、最後の書き込みの可視化の順序）
- yt-dlpの再試行・再開（`--continue`、HTTP 429、チャンク取得）で `.dl` が巻き戻る・重複する可能性
- `bestaudio[acodec=opus]` の指定で単一ファイルになるか（複数フォーマットのマージで `.fNNN` の一時ファイルが作られないか）
- 失敗時の残骸（`.dl`、JSON）の扱い
- 「tail方式のメリットが小さい（開始が1〜3秒早い程度）のに複雑さに見合うか」という観点も歓迎します。結論が「ダウンロード完了を待ってから再生」でも構いません（実装は共通化できる設計です）

### 4.2 キャッシュのライフサイクルと競合（設計書 7章）

- 掃除と、再生中・ダウンロード中・先読み中のファイルとの競合（保護対象の集合の更新タイミング）
- 同じvideoIdの同時ダウンロードの合流
- `.dl` → 本体へのrename、JSONと音声の不整合、mtimeのtouchの抜け
- 容量上限と保護対象が衝突するとき
- 起動直後に前回の `.dl` が残っているとき

### 4.3 キュー・ループ・シャッフルの状態遷移（設計書 8章）

- `skip` / `jump` / `remove` / `clear` / `playnext` / `shuffle` / `loop` の組み合わせで矛盾が出ないか（カーソルの扱い）
- 再生中の曲を `remove` した場合、ループ（`track`）中の `skip`、`queue` ループの折り返し
- 先読み対象の再計算が必要になる操作の漏れ

### 4.4 自動退出と再接続（設計書 6.7）

- `voiceStateUpdate` の判定（人間の数え方、Botの移動・強制切断）
- 退出時に残るもの（子プロセス、タイマー、Embed、キュー）の後始末
- `@discordjs/voice` の公式の再接続手順（`Disconnected` → `Signalling` / `Connecting` の待ち）と、DAVE（E2EE）下での挙動

### 4.5 負荷見積もりと「Opusのパススルー」（設計書 4章・6.8）

- 見積もり（再生中は1コアの約2〜5%など）の妥当性。根拠が薄い点の指摘
- 音量変更をしないため、webm/opusのパススルーが可能です。v1でパススルーを**採用すべきか**の意見をください（CPUとプロセス数、非opus形式のフォールバック、tail読みとの相性）
- `nice` が、DockerのCPU制限（`cpus: 2`）の下でどれだけ効くか

### 4.6 セキュリティ（設計書 13章）

- videoId検証、`execa` の引数配列、検索語（`ytsearch1:`）の扱い
- ボタンの `customId`（`vc:` 系）の偽装・他人の操作・別サーバーからの操作への耐性
- 権限判定（登録ユーザー＋同じVC）の抜け

### 4.7 既存コードとの整合（設計書 12章）

- `src/index.ts` への変更（intent、ボタンの振り分け、`SIGTERM`、タイマー）が、既存の処理と衝突しないか
- `/save` で `downloadAsMP3` を再利用する際の `Message` 互換アダプターの限界（`add.ts` の方式）
- コマンドの自動ロード（`dist/commands/*.js`）、`dm_permission: false`、`/help` の更新
- 参考（本件の範囲外）: `Dockerfile` は `pnpm@12.4.1` を有効化していますが、`package.json` の `packageManager` は `pnpm@12.26.0` です。依存追加でビルドが影響を受けないかだけ見てください

## 5. 成果物

`doc/agent/vc_music_review_result.md` に、次の形式で書いてください。

1. **総合判定**: 「実装に着手してよい」／「修正してから着手」のどちらか、2〜3行の理由
2. **指摘一覧**（表）

   | # | 重大度（重大 / 中 / 軽微） | 設計書の節 | 内容 | 推奨する修正 |
   | --- | --- | --- | --- | --- |

3. **設計書の矛盾・抜け**（あれば）
4. **Opusのパススルー採否の意見**（4.5）
5. **レビューで確認できなかったこと**（実機が必要な点など）

設計書は編集しないでください。修正は作成者が指摘を見て反映します。

## 6. 注意（作成者側の未確認事項）

- 実機（Pi 5）では何も動かしていません。負荷の数値と、yt-dlp・ffmpeg・Discord音声の挙動は、ドキュメントと一般的な知識に基づく推定です
- 依存パッケージ（`@discordjs/voice` 0.19.2、`@snazzah/davey`、`@discordjs/opus` 0.11.0）のarm64対応は、npmレジストリとGitHub Releasesのメタデータで確認しただけです。バイナリは実行していません
- `@discordjs/voice` のAPIの細部（接続・AudioPlayer・`StreamType`）は、公式ドキュメントで照合していません。必要なら公式ドキュメント（discord.js.org）を確認して構いません
- Spotify対応は対象外です。設計書の「15」の記述は、2026年12月時点の調査メモです

## 7. 起動用のプロンプト例

> `doc/agent/handoff_vc_music_review.md` を読んで、記載のとおりに `doc/agent/vc_music_design.md` をレビューしてください。結果は `doc/agent/vc_music_review_result.md` に書いてください。
