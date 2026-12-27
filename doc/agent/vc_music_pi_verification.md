# VC音楽再生 実機（Raspberry Pi）確認手順

対象ブランチ: `main`（設計書: `vc_music_design.md`）。
ローカル（Windows）では yt-dlp と実際のDiscord VCを試せていないため、Piで次を確認する。

## 1. デプロイ前の準備

1. Discord Developer Portal で、Botの招待URL（OAuth2 → URL Generator）に **`Embed Links`、`Connect`、`Speak`** を足す。既存の招待のままなら、サーバー側でBotのロールに同じ3権限を付ける。
2. 本番の `.env` に `VC_*` を足す（すべて省略可。既定値で動く）。初回確認では次のようにすると見やすい。

   ```
   VC_DEBUG_STATS=true
   ```

3. Piでブランチを取得する。

   ```bash
   cd ~/Tubejelly              # 実際のパスに読み替え
   git fetch private
   git checkout main
   ```

   `main` に戻せる状態にしておく（戻し方は「6. ロールバック」）。

## 2. ビルドと起動

```bash
docker compose build tubejelly
docker compose up -d
docker compose logs -f --tail=100 tubejelly
```

ログで次を確認する。

- `✓ コマンドをロード: play` など15個のVCコマンドが出ている
- `✓ スラッシュコマンドの登録完了`（グローバル登録のため、Discordに反映されるまで数分かかることがある）
- 起動時のキャッシュ清掃でエラーが出ていない

## 3. 設計書 14.3 の前提確認（結果で設計が変わる項目）

```bash
# davey（DAVE暗号化）が読み込めるか
docker compose exec tubejelly node -e "import('@snazzah/davey').then(()=>console.log('davey ok'))"

# 依存関係レポート（暗号化・Opusの項目）
docker compose exec tubejelly node -e "import('@discordjs/voice').then(v=>console.log(v.generateDependencyReport()))"

# ffmpeg に libopus があるか
docker compose exec tubejelly sh -c "ffmpeg -hide_banner -encoders | grep libopus"

# yt-dlp のバージョンと、bestaudio の選ばれ方（protocol / ext / acodec を見る）
docker compose exec tubejelly yt-dlp --version
docker compose exec tubejelly yt-dlp --js-runtimes deno --no-playlist -f "bestaudio[acodec=opus]/bestaudio/best" -j "https://www.youtube.com/watch?v=dQw4w9WgXcQ" | head -c 1500
```

| 項目 | 期待 | 違った場合 |
| --- | --- | --- |
| `davey ok` | 読み込める | `@discordjs/voice` のバージョンを見直す |
| `libopus` | 出力に `libopus` がある | 本実装のffmpeg経路が使えない（要設計変更） |
| `protocol` | `https`、`ext` が `webm`、`acodec` が `opus` | 追いかけ再生（tail）が使えず、毎回ダウンロード完了待ちになる。再生はできるが、初回の再生開始が遅くなる |

## 4. 動作確認シナリオ

テスト用のVCに入った状態で実行する。各項目の期待結果を確認する。

| # | 操作 | 期待結果 |
| --- | --- | --- |
| 1 | `/play query:曲名` | VCに入り、再生が始まる。Now Playingの埋め込みとボタンが出る |
| 2 | 同じ曲をもう一度 `/play`（再生が終わった後でも可） | すぐ再生される。埋め込みの再生元が「キャッシュ」になる |
| 3 | 再生中に `/play` で2曲追加、`/queue` | 追加順に並び、再生中の行に ▶ が付く |
| 4 | `/skip` | **1曲だけ**進む（2曲飛ばない）。ボタンの ⏭ も同様 |
| 5 | `/jump position:N`、`/remove position:N` | 指定の曲へ移動／削除。再生中の曲を削除すると次へ進む |
| 6 | `/playnext`、`/shuffle`、`/loop`（3モード） | 次に再生される・並び替わる・ループが反映される |
| 7 | `/pause` → `/resume`、ボタンの ⏯ | 一時停止・再開。表示が切り替わる |
| 8 | `playlist?list=…` のURLを `/play`（`shuffle` あり・なし） | 複数曲が追加される。`watch?v=…&list=…` は1曲だけ |
| 9 | 再生中に `docker stats` を見る | CPU・メモリが許容範囲（2CPU / 2GB の制限内）。音が途切れない |
| 10 | 再生中に `docker compose exec tubejelly ls -la /app/cache` | 再生中は `.dl`、完了後は `.webm` と `.json` が並ぶ。再生中の曲の次の1曲だけが先読みされる |
| 11 | `/save` またはボタンの 💾 | Jellyfinのライブラリ（保存先）にMP3が作られる。再生は途切れない |
| 12 | VCから自分が退出（全員退出） | Botが**すぐに**退出する。`ps` に ffmpeg / yt-dlp が残らない |
| 13 | 何も再生しないまま5分放置 | 「しばらく再生がなかったため退出」の通知と退出 |
| 14 | 別のVCから `/play`（再生中） | 「すでに別のVCで再生中」と拒否される |
| 15 | 未登録ユーザー、またはBotと別のVCにいるユーザーが `/skip` | 拒否される |
| 16 | 古いNow Playingのボタン（曲が変わった後・Bot再起動後） | 「この操作は終了しました」 |
| 17 | ライブ配信URL、120分超の動画 | 理由つきで拒否され、キューに入らない |
| 18 | Botを管理者操作で別VCへ移動／VCから切断 | 移動は追従、切断は終了する（設計書 6.9） |
| 19 | `docker compose stop tubejelly` | 速やかに終了し、BotがVCから消える |
| 20 | サーバーとBotとのDMで、それぞれ `/` を入力してコマンド一覧を見る（更新直後はDiscordアプリを再起動） | サーバーにはVC系と `/help` だけ、DMには `/add` などのライブラリ系と `/help` だけが出る |
| 21 | サーバーとDMで `/help` | サーバーではVC再生の説明（本人にだけ表示）、DMではライブラリ操作の説明が出る |
| 22 | 再生から5秒以上たってから ⏮（または `/previous`）、続けてすぐにもう一度 ⏮ | 1回目は同じ曲を最初から、2回目は前の曲へ戻る |
| 23 | 📜 キュー（VCの外にいる登録ユーザーも） | 押した人にだけキューが表示される。⏯ など再生を変えるボタンはVCの外からは拒否される |
| 24 | 再生中に `/stop` | Now Playing が「⏹ 停止しました」に変わり、ボタンが消える |
| 25 | 再生していない状態で、別のVCに入って `/play` | BotがそのVCへ移動して再生する（再生中なら 14 のとおり拒否） |
| 26 | 再生中にDMで `/list`（曲数の多いライブラリ）や `/artists list` | 音が途切れない。`/list page:2` で次の10曲が出る |
| 27 | サーバーにYouTubeの動画・プレイリスト・その他のURLを貼る（登録済み・未登録の両方のアカウント） | Botは反応せず、保存もされない。DMに貼ると保存される |
| 28 | `/add_list` で15分以上かかるプレイリスト | 最後まで各曲の進捗が出て、最後に集計が届く（途中から失敗にならない） |
| 29 | 未キャッシュの動画URLを `/play`。更新前の版と、開始までの時間を比べる | 以前より早く始まる。ログに `trying with URL` の警告が続かない |
| 30 | `/seek position:1:30`、続けて曲の長さを超える位置 | 1:30から再生され、表示位置も合う。長さを超える位置は断られる |
| 31 | `/search query:曲名` を実行して選ぶ。別の人も選んでみる | 上位5件が出て、選んだ曲が追加される。検索した人以外は断られる |
| 32 | `/autoplay enabled:True` にして、最後の曲を `/skip` | 少し待って関連する曲が始まる。Now Playing のリクエスト欄が「自動再生」になる |
| 33 | 再生中に `docker compose restart tubejelly`（VCに残ったまま） | 起動後にVCへ戻り、続きの位置から再生する |
| 34 | `/leave` の後に `docker compose restart tubejelly` | VCに戻らない |
| 35 | キャッシュ済みの曲で 💾（または `/save`） | 数秒で保存される。Jellyfinで曲名・アーティスト・画像が表示される |

### キャッシュの清掃

```bash
# 音声とJSONのmtimeを8日前にして再起動し、削除されることを確認
docker compose exec tubejelly sh -c "touch -d '8 days ago' /app/cache/*"
docker compose restart tubejelly
docker compose exec tubejelly ls /app/cache
docker compose logs --tail=50 tubejelly | grep キャッシュ清掃
```

容量上限は、`.env` に `VC_CACHE_MAX_GB=0.05`（約50MB）を入れて再起動し、数曲再生して古い順に消えることを見る。確認後は元に戻す。

## 5. 負荷の確認（設計書 4.3 の目安）

1. 再生中に `vcgencmd measure_temp` と `docker stats --no-stream` を数回見る。
2. 未キャッシュの曲を再生しながら、次の曲が先読みされているときに音が途切れないか聴く。
3. 同時にJellyfinで別の曲を再生して、音が途切れないか確認する（同じPiで動いているため）。

音切れが出る場合は、設計書 15章の「既存DLへの `nice`」「先読み数」の見直しが候補。

## 6. 問題が出たとき

- ログ: `docker compose logs --tail=200 tubejelly`
- yt-dlpの更新（YouTube側の変更で失敗する場合が多い）: `doc/RASPBERRY_PI_OPERATIONS.md` の「yt-dlp の更新」
- **ロールバック**（VC機能なしの従来動作に戻す）:

  ```bash
  git checkout main
  docker compose build tubejelly
  docker compose up -d
  ```

  `tubejelly-cache` ボリュームは残るが、使われないだけで害はない。消すなら `docker volume rm <プロジェクト名>_tubejelly-cache`（`down -v` は拡張機能の連携情報も消えるので使わない）。

## 7. 確認結果の記録

確認できた項目と、想定と違った点（特に3章の表）を、このファイルの末尾か別メモに残してください。設計書 14.3 の「結果が想定と違った場合」に当てはまる場合は、設計の見直しが必要です。
