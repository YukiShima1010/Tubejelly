# TubeJelly VC音楽再生機能 設計書

- 作成日: 2026-12-22
- 対象バージョン: TubeJelly 3.1.2 → 3.2.0（想定）
- 利用範囲: 個人利用のみ。同時に接続するVCは**1つだけ**
- ステータス: レビュー反映済み・実装前（「16. 未確定事項・仮置き」「14.3 実装の最初に確かめること」を参照）

### 改訂履歴

| 日付 | 内容 |
| --- | --- |
| 2026-12-22 | 初版（壁打ちの結果） |
| 2026-12-22 | 設計レビュー（[vc_music_review_result.md](vc_music_review_result.md)）の指摘 R1〜R3・M1〜M8・L1〜L13 を反映 |
| 2026-12-23 | 全体セルフレビューを反映。`/previous` と ⏮・📜 ボタンを追加（S-05 / D-07 / D-08）、コマンドの表示先を contexts で分離（S-03）。 |

---

## 1. 目的

DiscordのボイスチャンネルでYouTubeの音楽を再生する。

- 再生元は **YouTube / YouTube Music**（v1）。Spotifyは対象外（「15. 今後の拡張」）
- 基本はリアルタイムで取得して再生し、同時にキャッシュへ保存する
- 同じ動画は2回目以降、キャッシュから即再生する
- キャッシュは最終読み取りから7日で自動削除する（起動時＋24時間ごと）
- 既存の「Jellyfinライブラリへ保存する」機能とは**独立**した機能。ただし再生中の曲をライブラリへ保存するコマンド（`/save`）で連携する

## 2. 要件

### 2.1 機能要件

| ID | 要件 |
| --- | --- |
| F1 | `/play` でYouTube / YouTube Musicの動画URL・プレイリストURL・検索語から再生・キュー追加できる |
| F2 | 再生中・一時停止・スキップ・停止・退出ができる |
| F3 | キューの表示・削除・全消去・指定位置へのジャンプ・次に再生（割り込み）ができる |
| F4 | ループは「なし / キュー全体 / 1曲」を実行ごとに選べる |
| F5 | シャッフルができる（キューを1回並べ替える） |
| F6 | （欠番）音量はBot側で変更しない。各ユーザーがDiscordのユーザー別音量で調整する |
| F7 | 再生中の曲を埋め込み（Embed）とボタンで表示・操作できる |
| F8 | 再生中の曲を `/save` でJellyfinライブラリ（MP3）へ保存できる |
| F9 | キャッシュにあるvideoIdはダウンロードせずキャッシュから再生する |
| F10 | キャッシュは最終読み取りから7日で削除する。容量上限（既定2GB）を超えたら古い順に削除する |
| F11 | 再生中、次の1曲だけを先読みでキャッシュする |
| F12 | VCから人間が全員いなくなったら**すぐに**退出する。キューが空のまま一定時間たった場合も退出する |

### 2.2 非機能要件

- 操作できるのは `users.json` に登録されたユーザーのみ（既存の規約）
- 再生中の音切れを避ける。重い処理（yt-dlp・ffmpeg）は子プロセスで優先度を下げて動かし、同時実行数を絞る。Nodeのメインスレッドでは重い処理をしない
- Raspberry Pi 5 (8GB) 上のDocker（上限2CPU / 2GB）で他サービス（Jellyfinなど）と同居できる
- コメント・ログ・ユーザー向けメッセージは日本語

### 2.3 スコープ外（v1）

- Spotify（URL・プレイリスト）
- シーク（`/seek`）、検索結果からの選択（`/search`）
- 複数VC・複数サーバーの同時再生
- キューの永続化（再起動で消える）
- ラウドネス正規化
- Bot側での音量変更（`/volume`）。各ユーザーがDiscordのユーザー別音量で調整する
- Opusのパススルー（「6.10」。実測後に検討）

## 3. 前提と制約

| 項目 | 内容 |
| --- | --- |
| 実行環境 | Raspberry Pi 5 / 8GB、Docker Compose、arm64。同じPiでJellyfinが動作 |
| 既存の依存 | ffmpeg、yt-dlp、Deno（Dockerイメージに導入済み） |
| コンテナ上限 | 2CPU / 2GB（docker-compose.yml の `deploy.resources`） |
| 音声E2EE（DAVE） | Discordの音声はDAVE（E2EE）が2026年3月から必須。`@discordjs/voice` 0.19.2 は `@snazzah/davey` を通常の依存（`dependencies`）として持つ（「12.1」の調査結果を参照） |
| 規約 | ESM、相対importは `.js` 付き、ユーザーは `users.json` で判定、秘密情報はログに出さない |

## 4. Pi負荷の見積もり（1VC・同時再生1曲）

数値は目安（実測前）。「4.3 実測手順」で確認する。

### 4.1 処理別の負荷

| 処理 | CPU（1コア=100%） | メモリ | その他 |
| --- | --- | --- | --- |
| 再生中（ffmpegでデコード → Opusエンコード → Ogg。Nodeは Oggの分解 → DAVE暗号化 → UDP送信） | 約2〜5%（大半はffmpeg側） | +50〜80MB | 上り約64〜128kbps |
| キャッシュ命中での再生開始 | ほぼ0（ファイル読み込みとffmpeg起動のみ） | — | yt-dlpを起動しない |
| キャッシュなしの再生開始（yt-dlp + Deno、1回の起動） | 起動から2〜5秒、1コアを占有 | 100〜150MB（ピーク） | 音声3〜5MBのDLは1〜3秒 |
| 先読み（次の1曲のDL） | 上記と同じ | 同上 | 再生用のDLが終わってから開始（「6.6」） |
| `/save`（MP3変換） | 4分の曲で約5〜10秒、1コア100% | +50MB | 既存の `downloadAsMP3` を再利用 |
| キャッシュ掃除 | 一瞬（ファイル走査のみ） | — | 起動時と24時間ごと |

- 再生そのものは軽い。負荷の山は「初回のyt-dlp起動」と「`/save` の変換」
- 長い動画（1〜2時間のライブアーカイブなど）は音声が60〜120MBになり、DLに数十秒かかる。tail再生（「6.5」）の効果が大きいのはこの場合

### 4.2 懸念と対策

| 懸念 | 対策 |
| --- | --- |
| Nodeのメインスレッドが詰まると音が途切れる | Opusのエンコードはffmpeg（子プロセス）で行い、Nodeは `StreamType.OggOpus` でOggを分解するだけにする（「6.1」）。メインスレッドに残る処理はOggの分解・DAVEの暗号化・送信で、いずれも軽い |
| `nice` の効く範囲 | `nice -n 10` は**コンテナ内**のプロセス間（Node本体とyt-dlp・ffmpeg）の優先度を変えるだけ。cgroup v2では、Jellyfinなど別コンテナとの配分は `cpu.weight` で決まり、`nice` は効かない |
| `cpus: 2` のクォータ | コンテナ全体が2コア分を超えると、Nodeのメインスレッドも含めて抑制（スロットリング）され、音切れの原因になる。同時に重い処理が重ならないよう直列化する（下記）。実測（4.3のシナリオE）で足りなければ `cpus` を3へ上げる |
| VC側の重い処理の重なり | 先読みは再生用のDLの完了後に開始する。`/save` は先読みと同時に動かさない（どちらかが終わるまで待つ）。結果として、VC機能の重い子プロセスは同時に最大2つ（再生用のffmpeg＋DLまたは変換1つ） |
| 既存のDL（URL貼り付け・LINE・拡張機能）との重なり | 既存のDLはVC側の同時実行制限の対象外。実測（4.3のシナリオE）で音切れが出る場合は、既存の `execa('yt-dlp')` にも `nice` を付ける（`src/utils/download.ts` の変更。v1の必須作業にはしない） |
| キャッシュ肥大 | 容量上限（既定2GB）＋TTL 7日＋24時間ごとの掃除 |

### 4.3 実測手順（実装後に実施）

```bash
docker stats --no-stream          # コンテナのCPU・メモリ
vcgencmd measure_temp             # CPU温度
vcgencmd get_throttled            # 0x0 ならスロットリングなし
cat /sys/fs/cgroup/cpu.stat       # （コンテナ内）nr_throttled が増えていないか
```

| シナリオ | 見る点 | 合格目安 |
| --- | --- | --- |
| A. キャッシュ命中で30分再生 | コンテナCPU、メモリ、音切れの有無 | CPU 10%未満（1コア換算）、RSS 400MB未満、音切れなし |
| B. 初回再生＋先読み | 再生開始までの時間、CPUピーク | 開始まで10秒以内、再生中の音切れなし |
| C. B＋`/save` 同時 | 音切れの有無 | 音切れなし |
| D. C＋Jellyfinのトランスコード | 音切れ、温度 | 音切れなし、スロットリングなし |
| E. 再生中に既存のプレイリストDL（URL貼り付けで10曲程度） | 音切れ、`nr_throttled` | 音切れなし。出る場合は `cpus` の引き上げか既存DLへの `nice` を検討 |

あわせて、環境変数 `VC_DEBUG_STATS=true` のときだけ、イベントループ遅延（`perf_hooks.monitorEventLoopDelay`）のp99が50msを超えたらログに警告を出す。

## 5. 全体構成

```
┌─────────────────┐  スラッシュコマンド / ボタン   ┌─────────────────────────────────────────┐
│ Discord          │ ────────────────────────────▶ │ TubeJelly (Node.js)                       │
│  テキストch       │ ◀──────── Now Playing Embed ── │  src/commands/play.ts ほか (薄いラッパー)   │
│  ボイスch         │ ◀──── Opus / UDP (DAVE) ────── │  src/music/                               │
└─────────────────┘                                │   ├ session.ts   VC接続・プレイヤー・状態     │
                                                    │   ├ queue.ts     キュー・ループ・シャッフル   │
                                                    │   ├ resolver.ts  入力の判定（URL/検索語）     │
                                                    │   ├ fetcher.ts   yt-dlp・ffmpeg・tail読み     │
                                                    │   ├ cache.ts     キャッシュ検索・掃除          │
                                                    │   ├ nowPlaying.ts Embed・ボタン生成          │
                                                    │   └ config.ts    環境変数                    │
                                                    │  yt-dlp / ffmpeg (子プロセス, nice)         │
                                                    └──────────────┬──────────────────────────┘
                                                                   │
                                                    ┌──────────────▼───────────┐
                                                    │ /app/cache (専用ボリューム) │
                                                    │  <videoId>.<ext>  音声     │
                                                    │  <videoId>.json   完成の印  │
                                                    │  <videoId>.dl     DL中      │
                                                    └──────────────────────────┘
```

### 5.1 モジュールの責務

| ファイル | 責務 | テスト |
| --- | --- | --- |
| `config.ts` | 環境変数の読み取りと検証（「11. 環境変数」） | 単体 |
| `queue.ts` | キュー（配列＋カーソル）、ループ、シャッフル、進行の理由ごとの遷移、番号の扱い。Discordに依存しない純粋なロジック | 単体（重点） |
| `resolver.ts` | 入力を「動画URL / プレイリストURL / 検索語」に分類し、videoIdを抽出する。既存の `extractYouTubeVideoId` などを再利用 | 単体 |
| `cache.ts` | 実行中DLの表、videoId→キャッシュファイルの検索、書き込みの確定、touch、掃除、容量管理 | 単体（一時ディレクトリ） |
| `fetcher.ts` | yt-dlpの起動（メタ情報の受け取りとDL）、フォーマットによる再生方式の決定、tail読み、ffmpegの起動、先読み | 単体（tail読み・方式の決定）＋実機 |
| `session.ts` | `@discordjs/voice` の接続・AudioPlayer・自動退出・再接続。操作の直列化と再生のイベントモデル（「6.8」） | 自動退出の判定は単体、ほかは実機 |
| `nowPlaying.ts` | EmbedとボタンのJSONを組み立てる純粋関数、ボタンのcustomIdの生成と解釈 | 単体 |

コマンドファイルは `src/commands/` に1コマンド1ファイル（既存と同じ自動ロード）。中身は入力検証とセッション呼び出しだけにする。

## 6. 再生パイプライン

### 6.1 共通の再生経路

キャッシュ命中・キャッシュなしのどちらも、音声をffmpegでOgg/Opusに変換して再生する。出力の経路は1本にする。入力の渡し方だけが2通りある。

```
（完成したファイル）ファイルのパス ──────────┐  ffmpeg -i <path>（シークできる。m4aも可）
（追いかけ再生）tailリーダー（6.5）→ stdin ──┴→ nice -n 10 ffmpeg -loglevel error -i <path|pipe:0> -vn
                                              -c:a libopus -b:a 128k -frame_duration 20 -f ogg pipe:1
                                          → createAudioResource(ffmpeg.stdout, { inputType: StreamType.OggOpus })
                                          → AudioPlayer → VoiceConnection（DAVE暗号化・送信）
```

- Opusのエンコードはffmpeg（`nice` の効く子プロセス）で行う。Nodeのメインスレッドでエンコードしない
- ネイティブのOpusライブラリ（`@discordjs/opus`）は使わない（「12.1」）
- 入力の形式（webm/opus、m4a、HLS由来のmp4など）に関係なく同じ出力になる
- **実装での変更**: 完成したファイル（キャッシュ命中・完了待ち）は、Nodeで開かずに**パスをffmpegへ渡す**。パイプよりも安定し、m4aなどシークが必要な形式も扱える。再生中の曲と次の曲は掃除から保護される（7.4）ため、検索からffmpegの起動までの間に消される心配はない。stdinへのパイプは追いかけ再生（tail）のときだけ使う

### 6.2 キャッシュ命中

```
videoId → cache.lookup() → ヒット
  → touch（音声とJSONのmtimeを更新）
  → ファイルのパスをffmpegへ渡す → 6.1の経路
```

メタ情報（タイトル・長さ・サムネイル）は `<videoId>.json` から読む。yt-dlpは起動しない。

### 6.3 キャッシュなし

```
videoId → cache.lookup() → ミス（実行中DLがあれば合流して待つ）
  ① 実行中DLの表に登録
  ② yt-dlp を1回だけ起動。メタ情報のJSONを最初に受け取り、拒否条件を確認する
     （ライブ配信・公開前・長さ上限超過なら、プロセスを止めて .dl を削除し、スキップ）
  ③ 選ばれたフォーマットで再生方式を決める（6.4）
     - tail再生: tailリーダーが <videoId>.dl を読み進め、ffmpegのstdinへ流す（6.1）
     - 完了待ち: DL完了後にファイルのパスをffmpegへ渡す（6.1）
  ④ DL完了 → <videoId>.dl を <videoId>.<ext> にrename → JSONを確定（7.3）→ 実行中DLの表から外す
```

yt-dlpの引数（骨子）:

```
nice -n 10 yt-dlp --js-runtimes deno --no-playlist --no-part
  -j --no-simulate
  -f "bestaudio[acodec=opus]/bestaudio/best"
  -o <cache>/<videoId>.dl <正規化したURL>
```

- `-j --no-simulate` で、メタ情報のJSONをstdoutへ出力させつつダウンロードも行う。起動を1回にして、yt-dlpとDenoのJSチャレンジの時間を1回分にする
- 要検証（「14.3」）: JSONの出力がダウンロード開始より前に来ること。来ない場合は、キュー追加時に取得したinfoを `--load-info-json` で再利用する方式に切り替える（取得したURLには数時間の有効期限があるので、古ければ再取得する）
- メタ情報の取得では、既存の `getVideoInfo`（`--js-runtimes deno` が付いていない）は流用しない。フォーマット一覧が欠けることがあるため

### 6.4 フォーマットと再生方式の決定

yt-dlpが出力したJSONの、選ばれたフォーマットの `acodec`・`ext`・`protocol` で決める。

| 条件 | 再生方式 | 理由 |
| --- | --- | --- |
| `protocol` が `https`、かつ `ext` が `webm`（または `acodec` が `opus`） | tail再生 | 先頭から順に読めば再生できる形式で、ファイルが後ろに伸びるだけのため |
| それ以外（`m3u8` 系、`m4a`/`mp4` など） | 完了待ち | m4aは末尾にメタデータ（moov）がある場合があり、逐次再生に向かない。HLSは断片の書き込み方を保証できない |

- `-f` の最後に `bestaudio/best` を置き、opusが提供されなくなっても再生できるようにする（opus限定にすると、YouTube側の変更で全曲が失敗する）
- 保存時の拡張子は、yt-dlpが選んだ `ext` に合わせる

### 6.5 tailリーダー

- `<videoId>.dl` を現在位置から一定サイズ（64KB）ずつ読み、`Readable` として出力する
- ファイル末尾に達しても、yt-dlpがまだ実行中なら100ms待って再度読む
- yt-dlpが正常終了し、末尾まで読み終えたら終端（EOF）にする
- **巻き戻りの検出**: 読み取りのたびにファイルサイズを確認する。読み済みの位置より小さくなった場合（yt-dlpが再試行でファイルを先頭から書き直した場合）は、tail再生を中止して「完了待ち」に切り替える（同じ曲を先頭から再生し直す）
- yt-dlpが異常終了したら、エラーとして終端し、`.dl` を削除する。再生中なら失敗として扱う（「6.7」）
- ffmpegへの書き込みが詰まったら読みを止める（バックプレッシャー）。DLは別プロセスなので影響しない

### 6.6 先読みと同時実行

- 現在の曲の**再生用DLが完了した後**（キャッシュ命中ならすぐ）、次に再生される曲（ループ・シャッフル反映後）が未キャッシュなら、ダウンロードだけを行う（tailなし）
- 対象は**1曲のみ**。キューが変わったら（`/playnext`、`/shuffle`、`/remove` など）先読み対象を再計算する。進行中の先読みは、対象外になっても完了させる（キャッシュに残るだけ）
- 同じvideoIdのDLは実行中DLの表で1つにまとめる（合流）
- `/save` と先読みは同時に動かさない。後から来た方が待つ
- スキップ後も、その曲のDLは最後まで続ける（確定）

### 6.7 失敗時

| 事象 | 動作 |
| --- | --- |
| 動画が非公開・削除・地域制限・年齢制限・メンバー限定 | 失敗として扱う（下記） |
| ライブ配信・公開前のプレミア（`is_live`・`is_upcoming`）、長さが上限超過 | 単曲の `/play` では追加時に拒否して通知する。プレイリストの曲は追加時に分からないため、再生時に失敗として扱う |
| yt-dlpの異常終了 | `.dl` を削除し、失敗として扱う |
| ffmpegの異常終了 | 失敗として扱う |
| yt-dlpが古くてYouTube側の変更に追従できない | エラー文に「yt-dlpの更新が必要な可能性があります」と添える（運用手順は既存の「yt-dlp の更新」） |

失敗として扱うときの規則:

- テキストchへ「スキップ: <曲名>（<理由>）」を通知し、理由 `failed` で次へ進む（「8.3」）。`loop=track` でも同じ曲を繰り返さない
- 失敗した曲はキューから消さない（ユーザーが `/remove` できるようにする）
- 失敗が連続して `min(3, キューの曲数)` 回に達したら、再生を止めて「連続で再生に失敗したため停止しました」と通知する。成功（再生開始）で連続回数を0に戻す。これにより、`loop=queue` で全曲が失敗し続けてもyt-dlpの起動と通知が止まる

### 6.8 再生のイベントモデルと直列化

曲の進行は1か所だけで行う。

- `AudioPlayerStatus.Idle` の処理だけが `queue.advance(reason)` を呼ぶ
- skip・jump・stop・再生中の曲のremoveは、`pendingReason`（`skipped` / `jumped` / `stopped` / `removed`）を設定してから `player.stop()` を呼ぶ。`Idle` の処理は `pendingReason ?? 'finished'` で進め、`pendingReason` を消す
- 再生の失敗は `failed` で進める（6.7）
- これにより、手動の進行と `Idle` の進行が重なって**2曲進む**ことを防ぐ

セッションへの操作はすべて直列化する。

- コマンド、ボタン、`Idle`、`voiceStateUpdate`、接続状態の変化を、`this.chain = this.chain.then(op).catch(log)` で1つずつ実行する
- `/play` は「キューに枠を予約 → メタ情報を取得 → 枠を確定（失敗したら枠を外して通知）」の順にする。追加の順序がコマンドの実行順と一致し、メタ取得の完了順で入れ替わらない
- VCへの接続も直列化した操作の中で行い、二重の接続を防ぐ

### 6.9 接続状態と自動退出

`joinVoiceChannel` は `selfDeaf: true` で呼ぶ（受信は使わないため）。

| 状態・事象 | 動作 |
| --- | --- |
| `Disconnected` で close code が **4014** | チャンネル移動か強制切断。5秒以内に `Connecting` へ移れば移動として追従する。移れなければ管理者による切断としてセッションを破棄する（再接続しない） |
| `Disconnected`（4014以外） | `connection.rejoin()` を最大3回、間隔を空けて試す。だめならセッションを破棄して通知する |
| `Destroyed` | セッションの後始末（下記） |
| Botが別のVCへ移動された | 新しいチャンネルIDへ追従する。そのチャンネルに人間がいなければ、下記の条件で退出する |
| Botのいるチャンネルから**人間（Bot以外）が全員いなくなった** | **すぐに**退出する（`VC_EMPTY_LEAVE_GRACE_SECONDS` が0より大きければ、その秒数待ち、人間が戻れば取り消す） |
| 再生していない（キュー終了・停止）まま `VC_IDLE_LEAVE_SECONDS`（既定300秒）経過 | 退出する。一時停止中は対象外 |

セッションの後始末（退出・破棄の共通処理）:

- 再生を止め、再生用のffmpegを止める。進行中のyt-dlpは、退出時は止めて `.dl` を削除する（スキップ時とは異なる）
- タイマー（進捗バーの更新、アイドル退出、猶予）を止める
- キューを破棄する
- 最後のNow Playingを「⏹ 全員退出のため終了」などの理由付きで編集し、ボタンを外す

補足:

- 人数の判定は「Botのいるチャンネルのメンバーのうち `bot=false` の数」で、純粋関数にして単体テストする。検知は `voiceStateUpdate`（`GuildVoiceStates` intent）で行う
- 待ち時間は設けない（確定）。回線の瞬断などで利用者が一瞬抜けるだけでも退出してキューが消える。気になる場合は `VC_EMPTY_LEAVE_GRACE_SECONDS` を設定する

### 6.10 Opusのパススルー（v1は不採用）

webm/opusのパケットを再エンコードせずに送るパススルーは、v1では採用しない（レビューの結論）。

- Pi 5では、ffmpegでの再エンコードの負荷は小さい（子プロセスで1コアの数%）ため、パススルーの利点が小さい
- `AudioPlayer` は1パケットを20msとして20ms間隔で送る。YouTubeのopusのフレーム長が20msでないと、再生速度が狂う
- 6.1の経路なら、ffmpegの引数を `-c:a copy -f ogg` に変えるだけで試せる。実測（4.3）の後、`acodec=opus` の場合に限って検討する

## 7. キャッシュ仕様

### 7.1 配置

- ディレクトリ: `VC_CACHE_DIR`（既定 `<作業ディレクトリ>/cache`、Dockerでは `/app/cache`）
- 専用の名前付きボリューム `tubejelly-cache`（ライブラリ・`tubejelly-data` とは分離）
- ファイル:

| ファイル | 内容 |
| --- | --- |
| `<videoId>.<ext>` | 音声（完成品）。`ext` はyt-dlpが選んだ形式（`webm` / `opus` / `m4a` / `mp4`） |
| `<videoId>.json` | メタ情報（`id`、`title`、`uploader`、`duration`、`thumbnail`、`webpage_url`、`file`、`cachedAt`）。**完成の印**を兼ね、音声のrename後に書く |
| `<videoId>.dl` | ダウンロード中。完了でrenameされる |
| `<videoId>.json.tmp` | JSONの書き込み途中。renameで `<videoId>.json` になる |

### 7.2 キー

- キーは **videoId**（11文字、`[A-Za-z0-9_-]`）。URLそのものではない
- `youtu.be`・`music.youtube.com`・`&list=` 付き・`shorts/` などの表記ゆれは、既存の `extractYouTubeVideoId` で同一視する（`music.youtube.com` も `isYouTubeHost` で判定済み）
- パスに使う前に必ず正規表現で検証する（パストラバーサル対策）

### 7.3 書き込みの順序

1. 実行中DLの表（`Map<videoId, Promise>`）に登録する
2. yt-dlpで `<videoId>.dl` へダウンロードする。メタ情報はメモリに持つ（この時点ではJSONを書かない）
3. 完了したら `<videoId>.dl` を `<videoId>.<ext>` にrenameする
4. `<videoId>.json.tmp` を書き、`<videoId>.json` にrenameする
5. 実行中DLの表から外す

失敗した場合は `.dl`・`.json.tmp` を削除し、表から外す。

### 7.4 検索

1. 実行中DLの表にあれば、その完了を待つ（合流）。tail再生中の曲を同時にもう一度再生する場合も、完了を待ってからファイルで再生する
2. `<videoId>.json` を読む（無ければミス）
3. `file` 欄が `^<videoId>\.(webm|opus|m4a|mp4)$` に一致することを検証する（不一致ならJSONを削除してミス）
4. `file` が指す音声ファイルが存在し、サイズが0より大きければヒット
5. 音声が欠けていれば、JSONを削除してミス扱い

起動時にディレクトリを走査して索引を作る必要はない（ファイル名で引ける）。

### 7.5 保持期間（最終読み取りから7日）

- 再生開始のたびに、音声ファイルとJSONのmtimeを現在時刻に更新する（`fs.utimes`）
- atimeは使わない（Dockerのマウントで `noatime` / `relatime` の影響を受けるため）
- 削除条件: `now - mtime > VC_CACHE_TTL_DAYS`（既定7日）

### 7.6 掃除

| タイミング | 動作 |
| --- | --- |
| Bot起動時（ログイン後） | 掃除を実行 |
| 24時間ごと（`VC_CLEANUP_INTERVAL_HOURS`） | 掃除を実行（`setInterval` は `unref()` する） |

掃除はセッションと同じNodeプロセスで動く。検索・書き込みの確定と同時に走らないよう、`cache.ts` 内で非同期のロックを取る。

掃除の手順:

1. TTL切れの音声＋JSONを削除する
2. 放置されたファイルを削除する。対象は、更新から1時間以上経過した次のもののうち、実行中DLの表に含まれないもの
   - `.dl`、`.json.tmp`
   - 対応する音声の無いJSON
   - 対応するJSONの無い音声（rename直後の短い時間を除くため、1時間以上経過したものに限る）
3. 合計サイズ（音声・JSON・`.dl` を含む）が `VC_CACHE_MAX_GB`（既定2）を超えていたら、mtimeが古い順に削除して上限内に収める
4. **保護対象**（再生中・キュー内・実行中DLのvideoId）は、上記の**すべての手順**で削除しない。保護対象だけで上限を超える場合は警告ログのみ
5. 結果（削除件数・解放容量・残り容量）をログに出す

### 7.7 想定容量

webm/opusは約1MB/分。4分の曲で約4MB。上限2GBで約500曲分。

## 8. キュー・ループ・シャッフル

### 8.1 データモデル

```ts
interface Track {
  id: string;            // キュー内で一意（予約枠の確定に使う）
  status: 'resolving' | 'ready';
  query: string;         // 入力（表示・失敗時の通知用）
  videoId?: string;      // ready で必須
  title?: string;
  author?: string;
  duration: number;      // 秒。不明な場合は0（再生時に取得）
  thumbnail?: string;
  requestedBy: string;   // DiscordユーザーID
}

interface QueueState {
  tracks: Track[];       // 全トラック（再生済みを含む）
  cursor: number;        // -1: 未再生 / 0..n-1: 再生中 / n（= tracks.length）: 最後まで再生して終了
  loop: 'off' | 'queue' | 'track';
  consecutiveFailures: number;
}

type AdvanceReason = 'finished' | 'skipped' | 'failed' | 'removed' | 'jumped' | 'stopped';
```

- キューはメモリのみ。再起動・退出で消える
- 最大長は `VC_QUEUE_MAX`（既定200）。超える分は追加せず通知する
- `status: 'resolving'` の枠は、カーソルが到達しても再生を待つ（確定するか外れるまで）

### 8.2 番号の基準

- `/queue` の表示、`/remove`・`/jump` の番号、Embedの「キュー 3 / 12」は、すべて**通し番号**（`tracks` の1始まり。再生済みを含む）
- 再生済みの切り捨て（8.4）は**曲が変わるときだけ**行い、`/queue` の表示と操作の間で番号がずれないようにする

### 8.3 進行の規則

`queue.advance(reason)` の動作:

| 理由 | `loop=off` | `loop=queue` | `loop=track` |
| --- | --- | --- | --- |
| `finished` | 次へ。最後なら終了（`cursor = n`） | 次へ。最後なら先頭へ | 同じ曲 |
| `skipped`・`failed` | 次へ。最後なら終了 | 次へ。最後なら先頭へ | 次へ（`loop=off` と同じ） |
| `jumped` | 指定位置へ | 指定位置へ | 指定位置へ |
| `removed` | 削除後の同じ位置（＝次の曲）。末尾だったら終了 | 削除後の同じ位置。末尾だったら先頭へ | 削除後の同じ位置 |
| `stopped` | キューを全消去して `cursor = -1` | 同左 | 同左 |

- `failed` は連続回数を数え、上限で停止する（6.7）

### 8.4 操作の仕様

| 操作 | 動作 |
| --- | --- |
| `/play` | 末尾に追加。未再生（`cursor = -1`）または終了状態（`cursor = n`）なら、追加した最初の曲から再生を始める |
| `/playnext` | `cursor + 1` の位置へ挿入（プレイリストなら順序を保って連続挿入）。未再生・終了状態なら、挿入した曲から再生を始める |
| `/jump <番号>` | 指定位置へ（`jumped`） |
| `/remove <番号>` | 指定位置を削除する。再生中の曲なら `removed` で進む。再生中より前の曲なら `cursor` を1減らす |
| `/clear` | 再生中の曲以外を削除する（再生済みも削除）。`cursor = 0` |
| `/stop` | 再生を止め、キューを全消去する（`stopped`）。VCには残る（アイドル時間で自動退出） |
| `/leave` | セッションの後始末をしてVCから退出する（6.9） |
| `/shuffle` | `loop=off`・`loop=track` では再生中の曲より後ろ（未再生分）を並べ替える。`loop=queue` では再生中の曲を除く**全体**を並べ替え、再生中の曲を先頭に移して `cursor = 0` にする（次の周でも並べ替えた順になる。通し番号は変わる）。ループ設定は変えない |
| `/loop <モード>` | 実行ごとに `off` / `queue` / `track` を選んで設定する |

- `/play` の `shuffle` オプション（プレイリスト追加時）: 追加する曲を並べ替えてからキューへ入れる
- 再生済みの曲は `loop=off` のとき、50件を超えたら古いものから切り捨てる（`queue` ループ時は切り捨てない）。切り捨ては曲が変わるときだけ行い、`cursor` を切り捨てた件数だけ減らす

### 8.5 プレイリストの追加

- yt-dlpの `--flat-playlist --dump-json` で一覧を取る（既存の `getPlaylistInfo` と同じ方式）。最大 `VC_PLAYLIST_MAX`（既定100）曲
- 一覧では長さ・ライブかどうかが取れない曲がある。再生時のメタ情報で判定し、拒否条件に当たれば失敗として扱う（6.7）
- 削除済み・非公開の曲は一覧に出ない、または再生時に失敗として扱われる

### 8.6 入力の判定（`resolver.ts`）

| 入力 | 判定 | 処理 |
| --- | --- | --- |
| 動画URL（`youtube.com/watch?v=`・`youtu.be/`・`music.youtube.com/watch?v=`・`shorts/` など） | 動画 | videoIdを抽出して追加。`&list=` が付いていても、**その動画だけ**を追加する |
| プレイリストURL（`/playlist?list=`） | プレイリスト | 一覧を取って追加 |
| それ以外の文字列 | 検索語 | `ytsearch1:<検索語>` の先頭1件を追加（YouTube検索） |
| YouTube以外のURL（Spotify含む） | 拒否 | 「v1はYouTube / YouTube Musicのみ対応です」と通知 |

検索語は `ytsearch1:` の接頭辞付きで1つの引数としてyt-dlpへ渡す（オプションとして解釈されない）。

- `watch?v=…&list=…` を動画のみとする理由: YouTube Musicの曲URLにはラジオ（`list=RDAMVM…`）が付くことが多く、再生のたびにラジオ全体がキューに入るのを防ぐため。
- URL貼り付けダウンロード（Discord・LINE）とLINEの `add` も同じ規則にそろえている（`classifyYouTubeUrl`）。`/add_list`・LINEの `add_list` は、明示的な指定なのでプレイリスト全体を保存する。VC再生ではプレイリスト全体を追加したいときに `/playlist?list=` 形式のURLを使う。

### 8.7 シャッフルの実装（OSS調査結果）

調査日: 2026-12-22。結論は**自前実装（依存を追加しない）**。

| 候補 | ライセンス | サイズ | 評価 |
| --- | --- | --- | --- |
| 自前のFisher-Yates（約10行） | — | — | **採用**。乱数関数を引数で差し替えられるようにすれば、テストで結果を固定できる。依存が増えない |
| `array-shuffle` 4.1.0 | MIT | 約7KB | 小さくて保守されている（2026-02更新）。乱数を注入できないため、テストで順序を固定しにくい |
| `fast-shuffle` 7.0.0 | MIT | 約14KB | シード付き乱数（`pcg`）に対応。テストには向くが、1関数のために依存を足すほどではない |
| `lodash-es` `shuffle` | MIT | 約630KB | 1関数のために大きすぎる |
| `d3-array` `shuffle` | ISC | 約115KB | 同上。乱数の注入は可能 |
| `knuth-shuffle-seeded`・`shuffle-seed` | Apache-2.0・MIT | — | 2022年から更新なし。採用しない |
| 「同じ投稿者が続かない」スマートシャッフル | — | — | npmに公開されたライブラリは見つからなかった（GitHubに実験的なリポジトリがある程度）。v1は通常のシャッフルのみ。必要になったら自前で実装する |

実装方針:

- `shuffleInPlace<T>(items: T[], start: number, random = Math.random)` を `queue.ts` に置く。`start` 以降だけを並べ替える
- 偏りのないFisher-Yates（`for (i = n - 1; i > start; i--) { j = start + floor(random() * (i - start + 1)); swap }`）
- 個人用途のため、`Math.random` で十分（暗号論的な乱数は不要）

## 9. コマンド仕様

- すべて**サーバー内のみ**。`contexts: [InteractionContextType.Guild]` を指定し、実行時にも `interaction.inGuild()` を確認する（`dm_permission` はDiscord APIで非推奨のため使わない。既存コマンドは変更しない）
- 操作には `users.json` の登録が必要
- セッションがある間は、すべてのコマンドを**セッションと同じサーバー内**に限る
- 再生制御系は、実行者がBotと**同じVC**にいることも必要

| コマンド | オプション | 動作 | 同じVC必須 |
| --- | --- | --- | --- |
| `/play` | `query`（必須: URL or 検索語）、`shuffle`（任意: bool） | キューへ追加、必要なら再生開始・VC参加 | 実行者がVCにいること（下記） |
| `/playnext` | `query`（必須） | 次に再生する位置へ追加 | 〇 |
| `/skip` | — | 次の曲へ | 〇 |
| `/previous` | — | 前の曲へ。再生から5秒以上なら今の曲を最初から、キュー終了後なら最後の曲（D-08） | 〇 |
| `/pause` | — | 一時停止 | 〇 |
| `/resume` | — | 再開 | 〇 |
| `/stop` | — | 再生停止＋キュー全消去（VCには残る） | 〇 |
| `/leave` | — | 退出（キュー破棄） | 〇 |
| `/loop` | `mode`（必須: なし / キュー全体 / 1曲） | ループ設定 | 〇 |
| `/shuffle` | — | キューを並べ替え（8.4） | 〇 |
| `/queue` | `page`（任意） | キュー表示（10件/ページ、通し番号） | 同じサーバー |
| `/nowplaying` | — | Now Playingを新しいメッセージで表示 | 同じサーバー |
| `/remove` | `position`（必須） | 指定位置を削除 | 〇 |
| `/clear` | — | 再生中以外を削除 | 〇 |
| `/jump` | `position`（必須） | 指定位置へ移動 | 〇 |
| `/save` | — | 再生中の曲をJellyfinへMP3保存 | 同じサーバー |

`/play` の実行条件:

- 実行者がVCにいない場合は拒否する
- Botが別のVCで**再生中・一時停止中**なら拒否する（「別のVCで再生中です」）
- Botが別のVCで**待機中**（未再生・終了状態・停止後）なら、実行者のVCへ移動する
- 取得に時間がかかるので `deferReply()` を使い、追加内容（曲名・件数・キュー上の番号）を返す

その他:

- 既存コマンド名（`add`、`addlist`、`artists`、`delete`、`edit`、`help`、`link`、`list`、`video`、`videodelete`、`videolist`）と重複しない
- `/help` に新コマンドを追記する

### 9.1 `/save`

- 再生中の曲を、既存の `downloadAsMP3` でユーザーの `MUSIC_DL_DIR` へ保存する
- 進捗メッセージ用に、`add.ts` と同じ `Message` 互換アダプターを使う。ボタン（`vc:save`）から実行した場合は `deferReply({ ephemeral: true })` した応答を進捗の送信先にする
- 同時に1件のみ処理する（待ち行列）。先読みとも同時に動かさない（6.6）
- 保存先が未設定のユーザーは拒否
- 将来の最適化: キャッシュ済みの音声からffmpegでMP3へ変換し、再ダウンロードを省く（v1では既存処理を再利用して実装を簡単にする）

## 10. Now Playing（Embed）

### 10.1 表示

```
┌──────────────────────────────────────────┐
│ ▶ 再生中                                    │
│ **曲名（YouTubeへのリンク）**                  │
│ 投稿者名                                     │
│                                [サムネイル]  │
│ ⏱ 0:42 / 4:03   ▰▰▱▱▱▱▱▱▱▱                  │
│ 🔁 ループ: 1曲                               │
│ 💾 キャッシュ / 🌐 ストリーム                  │
│ 次: 次の曲名                                  │
│ リクエスト: @ユーザー      キュー 3 / 12        │
└──────────────────────────────────────────┘
 [⏮] [⏯] [⏭] [⏹]
 [🔁] [🔀] [📜] [💾]
```

- 一時停止中は「⏸ 一時停止中」
- 「💾 キャッシュ」は再生元がキャッシュ（命中、または完了待ちで再生）、「🌐 ストリーム」はtail再生中
- 「リクエスト: @ユーザー」は表示だけにし、通知を飛ばさない。送信・編集のたびに `allowedMentions: { parse: [] }` を指定する

### 10.2 ボタン

`customId` は `vc:<セッションID>:<操作>` とする。セッションIDはセッション開始時に作る短いランダム値。

| ボタン | 操作 | 動作 |
| --- | --- | --- |
| ⏮ | `previous` | `/previous` と同じ |
| ⏯ | `toggle` | 一時停止／再開 |
| ⏭ | `skip` | スキップ |
| ⏹ | `stop` | 停止（キュー全消去） |
| 🔁 | `loop` | ループを `off → queue → track → off` の順に切り替え |
| 🔀 | `shuffle` | シャッフル |
| 📜 | `queue` | キュー（`/queue` と同じ表示）を押した人にだけ返す（ephemeral） |
| 💾 | `save` | `/save` と同じ |

- 既存の `interactionCreate` のボタン処理（`artists_all:` のみ処理）に、`vc:` で始まるものを `music` モジュールへ振り分ける処理を追加する
- セッションIDが現在のセッションと一致しない（古いメッセージのボタン）場合は、`ephemeral` で「この操作は終了しました」と返す
- ボタンの操作権限はコマンドと同じ（登録ユーザーで、`queue`・`save` 以外はBotと同じVCにいる）。権限がなければ `ephemeral` で拒否を返す
- リアクションでの操作は採用しない（D-07。インテントと Manage Messages 権限が要り、押した人だけへの返答ができない）

### 10.3 更新方針

| タイミング | 動作 |
| --- | --- |
| 曲が変わったとき | 新しいメッセージを送り、前のメッセージは削除する（確定。常に最新がチャットの末尾に来る。削除に失敗しても無視） |
| 一時停止・再開・ループ・シャッフル・キューの変更 | 同じメッセージを編集する |
| 進捗バー | 30秒ごとに編集する（Discordの編集レート制限を避けるため、毎秒は更新しない） |
| 再生終了・退出 | 理由（「⏹ 再生終了」「⏹ 全員退出のため終了」など）に編集し、ボタンを外す |
| 編集に失敗（メッセージ削除済み） | 新しいメッセージを送り直す |

- 送信先は `/play` を実行したテキストチャンネル。インタラクションのトークンは15分で失効するため、`channel.send` を使う

## 11. 環境変数（追加）

| 変数 | 既定値 | 内容 |
| --- | --- | --- |
| `VC_CACHE_DIR` | `<作業ディレクトリ>/cache` | キャッシュの保存先（Dockerでは `/app/cache`） |
| `VC_CACHE_MAX_GB` | `2` | キャッシュの容量上限（GB、小数可）。超えたらmtimeが古い順に削除 |
| `VC_CACHE_TTL_DAYS` | `7` | 最終読み取りからの保持日数 |
| `VC_CLEANUP_INTERVAL_HOURS` | `24` | 掃除の間隔（時間）。起動時にも実行 |
| `VC_MAX_DURATION_MIN` | `120` | 1曲あたりの最大の長さ（分）。超えるものは拒否 |
| `VC_QUEUE_MAX` | `200` | キューの最大曲数 |
| `VC_PLAYLIST_MAX` | `100` | プレイリスト追加時の最大曲数 |
| `VC_IDLE_LEAVE_SECONDS` | `300` | 再生していないまま経過したら退出するまでの秒数（人間が全員退出した場合は待たずに退出する） |
| `VC_EMPTY_LEAVE_GRACE_SECONDS` | `0` | 人間が全員退出してから退出するまでの猶予秒数。既定の0はすぐ退出。回線の瞬断でキューが消えるのを避けたい場合に増やす |
| `VC_DEBUG_STATS` | `false` | `true` でイベントループ遅延の警告ログを出す |

- 機能の無効化スイッチは設けない（コマンドを使わなければ負荷は発生しない）
- 値が不正（数値でない・0以下。`VC_EMPTY_LEAVE_GRACE_SECONDS` は負の値）の場合は既定値に戻して警告ログを出す
- `.env.example` と `doc/setup/GETTING_STARTED.md` に追記する（上記のうち設定頻度の高いものを中心に）

## 12. Docker・依存関係の変更

### 12.1 パッケージ

| パッケージ | 用途 | 備考 |
| --- | --- | --- |
| `@discordjs/voice` | VC接続・AudioPlayer・Oggの分解 | 0.19.2。Node >=22.12.0 が必要（Dockerは `node:22-bookworm-slim` なので、イメージのNodeが22.12以上であることを確認する） |
| `@snazzah/davey` | DAVE（音声E2EE） | `@discordjs/voice` の通常の依存として入る（`^0.1.9`）。明示的な追加は不要。バージョンは `@discordjs/voice` に任せる |
| 暗号ライブラリ | 音声パケットの暗号化 | 追加不要の見込み。`@discordjs/voice` はNode標準の `crypto`（`aead_aes256_gcm_rtpsize`）を使える。xchacha20用のsodium系ライブラリは任意の代替 |
| `@discordjs/opus` | — | **使わない**。Opusのエンコードはffmpegで行う（6.1）。`StreamType.OggOpus` の再生にOpusライブラリは不要 |

- `pnpm-workspace.yaml` の `allowBuilds` の変更は不要（ネイティブのビルドスクリプトを持つ依存を追加しないため）
- ffmpegは既存のDockerイメージのもの（Debianの `ffmpeg` パッケージ）を使う。`libopus` エンコーダーが含まれることを実装の最初に確認する（14.3）

#### 調査結果（2026-12-22、npmレジストリとGitHub Releasesのメタデータで確認）

| 項目 | 結果 | 判定 |
| --- | --- | --- |
| `@snazzah/davey` のarm64 | `0.1.9`〜`0.1.12` のすべてに `@snazzah/davey-linux-arm64-gnu`（optionalDependencies）がある。最新の0.2.1にもある | 〇 ビルド済みあり。`@discordjs/voice` が要求する `^0.1.9` の範囲でも利用可能 |
| `@discordjs/voice` の依存 | `ws`、`prism-media`、`@snazzah/davey`、`discord-api-types`、`tslib`。Opus・暗号の追加ライブラリは不要 | 〇 |
| 暗号方式 | 配布物のソースに `aead_aes256_gcm_rtpsize`（Node標準crypto）と `aead_xchacha20_poly1305_rtpsize`（sodium系ライブラリが必要）がある | 〇 Node標準で足りる見込み |
| （参考）`@discordjs/opus` のarm64 | 0.11.0のGitHub Releasesに `node-v127`（Node 22）・`napi-v3`・`linux-arm64-glibc-2.36` のアーカイブがある | 不採用（6.1）。ffmpegに `libopus` が無かった場合の代替として残す |

- 未確認: Pi 5実機での `pnpm install` と起動。メタデータでの確認であり、バイナリを実行して確かめたわけではない（14.3でスモークテストする）

### 12.2 コード変更

| ファイル | 変更 |
| --- | --- |
| `src/index.ts` | intentに `GatewayIntentBits.GuildVoiceStates` を追加。ボタン処理に `vc:` の振り分けを追加。`voiceStateUpdate` を購読して音楽セッションへ渡す（6.9）。起動時の掃除と24時間ごとのタイマーを設定。`SIGTERM` / `SIGINT` のハンドラーを追加する（下記） |
| `src/commands/*.ts` | 新コマンドを追加（「9. コマンド仕様」） |
| `src/commands/help.ts` | 新コマンドを追記 |
| `src/types.ts` | 型は `src/music/` 内に置く（既存の型に影響させない） |

`SIGTERM` / `SIGINT` のハンドラーを追加する理由:

- コンテナ内でNodeはPID 1で動く。PID 1は既定でシグナルを無視するため、現状は `docker stop` が10秒待ってから強制終了になる
- ハンドラーでは、音楽セッションの後始末（6.9。VCからの切断、Embedの更新）をしてから終了する。BotがVCに残ったように見える時間をなくす
- （子プロセスは、コンテナの停止時にPID名前空間ごと消えるので残らない）

### 12.3 Docker

| ファイル | 変更 |
| --- | --- |
| `Dockerfile` | `mkdir -p /app/cache` と `chown`（`/app/data` と同じ方法で、名前付きボリュームの初期所有者をUID 1001にする） |
| `docker-compose.yml` | `tubejelly-cache:/app/cache` を追加し、`volumes:` に `tubejelly-cache:` を定義する。`init: true` を追加する（yt-dlpが起動するDenoなどの孫プロセスが、PID 1のNodeの下でゾンビとして溜まるのを防ぐ） |

- コンテナの上限（2CPU / 2GB）は変更しない。実測（4.3のシナリオE）で足りなければ `cpus` を3へ上げる
- Botの招待権限に、**View Channel（チャンネルを見る）・Send Messages（メッセージを送信）・Embed Links（埋め込みリンク）・Connect（接続）・Speak（発言）** が必要。既存の招待URLを使っている場合は、再招待するかサーバー側でロール権限を付与する。`GETTING_STARTED.md` に追記する
- 参考（本件の範囲外）: `Dockerfile` は `pnpm@12.4.1` を有効化しているが、`package.json` の `packageManager` は `pnpm@12.26.0`。別件で揃える

## 13. セキュリティ

- 操作は `users.json` の登録ユーザーのみ。未登録ユーザーのコマンド・ボタンは拒否
- セッションがある間は、操作をセッションと同じサーバー内に限る。再生制御は同じVCにいることも必要
- ボタンの `customId` にセッションIDを含め、古いセッションのボタンでは操作できないようにする
- videoIdは `^[A-Za-z0-9_-]{11}$` で検証してからファイルパスに使う。JSONの `file` 欄も検証してから使う（7.4）
- yt-dlp・ffmpegは `execa` に引数配列で渡す（シェルを経由しない）。検索語は `ytsearch1:` 付きの1引数で渡す。URLは正規化した形（`https://www.youtube.com/...`）だけを渡す
- YouTube以外のURLは受け付けない（任意URLの取得を防ぐ）
- Embedのメンションで通知を飛ばさない（`allowedMentions: { parse: [] }`）
- ログにURL以外のトークン等を出さない。DiscordトークンはVC機能で新たに使わない
- キャッシュは `nodejs` ユーザー（UID 1001）所有の専用ボリュームに置く

## 14. テスト

### 14.1 単体テスト

`pnpm test`（node:test + tsx）で実行できる単体テストを `src/music/*.test.ts` に置く。

| 対象 | 主なケース |
| --- | --- |
| `resolver` | `youtu.be`・`music.youtube.com`・`shorts`・`watch?v=…&list=…`・`/playlist?list=`・検索語・YouTube以外のURL（Spotify）・不正なID |
| `queue`（進行） | 8.3の表のすべての組み合わせ（理由6種 × loop 3種）。`loop=track` の `failed` で同じ曲にならない。終了状態（`cursor = n`）からの `/play`・`/playnext` で再生が始まる |
| `queue`（操作） | `playnext` の位置・`jump`・`remove`（再生中の曲、再生中より前の曲で `cursor` が減る、末尾）・`clear`・最大長・通し番号と切り捨て（曲が変わるときだけ） |
| `queue`（シャッフル） | 再生中より前が変わらない（`loop=off`）・`loop=queue` で全体が並べ替わり再生中の曲が先頭・要素が保存される。乱数を差し替えて順序を固定する |
| `queue`（失敗） | 連続失敗が上限に達すると停止・成功で回数が0に戻る・`loop=queue` で全曲失敗しても止まる |
| `cache` | ヒット／ミス・書き込みの順序（JSONは音声のrename後）・DL中の検索が実行中DLに合流する（JSONを消さない）・JSONだけ／音声だけの不整合・`file` 欄の検証・touchでmtimeが更新される・TTL切れの削除（`utimes` で過去日付にする）・容量超過で古い順に削除（`.dl` を含めて数える）・保護対象はどの手順でも削除しない・放置された `.dl`・`.json.tmp`・JSONの無い音声の削除・不正なvideoIdの拒否 |
| `fetcher`（tailリーダー） | 追記されるファイルを読み切る・DL中は待つ・正常終了でEOF・異常終了でエラー・**ファイルが縮んだら巻き戻りとして検出する** |
| `fetcher`（方式の決定） | 6.4の表（`https`+`webm` はtail、`m3u8`・`m4a` は完了待ち）。拒否条件（`is_live`・`is_upcoming`・長さ超過） |
| セッションのイベントモデル | フェイクのプレイヤーで、skip・jump・remove・stopの後の `Idle` で**1曲だけ**進む。`/play` を並行して2回呼んでも実行順に追加される |
| `nowPlaying` | Embedの組み立て（一時停止・ループ表示・次の曲なし）・`allowedMentions` の指定・customIdの生成と解釈・**セッションIDの不一致を拒否**・不正なcustomIdの拒否 |
| 自動退出の判定（純粋関数） | 人間が0人で退出・Botだけが残る・人間が残っていれば退出しない・猶予秒数あり／なし |
| `config` | 既定値・不正値のフォールバック |

### 14.2 実機での手動確認（Pi 5）

1. `/play` で初回再生（キャッシュなし）→ 2回目は即再生（キャッシュ命中）
2. 再生中に別の曲を `/playnext`、`/shuffle`、`/loop`（3モード）、`/skip`、`/jump`。skip・jumpで2曲飛ばないこと
3. プレイリストURLの追加と、先読みが次の1曲だけに、再生用DLの完了後に働くこと
4. 別VCからの `/play` の拒否（再生中）と移動（待機中）、未登録ユーザーの拒否、別サーバーからの操作の拒否
5. VCから全員が退出したとき、すぐに退出すること（キュー破棄・子プロセス停止・Embedの更新）。再生していないまま300秒で退出すること
6. Botを管理者操作で別VCへ移動（追従する）、VCから切断（再接続しない）
7. キャッシュを手動で古くして再起動し、削除されること、容量上限での削除
8. `docker stop` がすぐに終わり、BotがVCから消えること
9. 古いNow Playingのボタンを押すと「この操作は終了しました」になること
10. 「4.3 実測手順」のシナリオA〜E

実装後は `pnpm typecheck && pnpm lint && pnpm test` がすべて通ることを確認する。

### 14.3 実装の最初に確かめること（机上で確認できなかった前提）

結果によって設計を変える項目なので、本実装の前に確かめる。

| 項目 | 確認方法 | 結果が想定と違った場合 |
| --- | --- | --- |
| `@snazzah/davey` がPi 5のDockerで読み込めるか | Dockerビルド後に `node -e "import('@snazzah/davey')"` | `@discordjs/voice` のバージョン指定を見直す |
| Debianのffmpegに `libopus` があるか | `ffmpeg -hide_banner -encoders \| grep libopus` | `@discordjs/opus` で再エンコードする方式（`StreamType.Raw`）に戻す（12.1の参考の行） |
| `-j --no-simulate` で、JSONがダウンロード開始より前に出力されるか | 実機でstdoutの受信時刻と `.dl` の作成時刻を比べる | `--load-info-json` 方式に切り替える（6.3） |
| YouTubeで `bestaudio[acodec=opus]` が `https` の単一ファイルとして選ばれるか | `yt-dlp -F` と `-j` の `protocol` を確認 | 選ばれない場合も6.4の「完了待ち」で再生できる。tail再生が使える割合が下がるだけ |
| 再試行時に `--no-part` のファイルが巻き戻るか | 通信を切る試験 | 巻き戻らなくても、6.5の検出処理は入れておく |

## 15. 今後の拡張（v1対象外）

| 項目 | 内容 |
| --- | --- |
| Spotify | 音源は取得できない（DRM）。曲名とアーティスト名を取得し、YouTube検索（`ytsearch1:`）で再生する方式になる。ライブ版・カバーなどの誤マッチはあり得る |
| Spotify APIの条件（2026年12月時点の調査） | 開発者モードのアプリはPremiumの所有者が必要（2026-02から段階適用）。許可ユーザーは5人まで。メタデータ系でClient Credentialsから離れる方針があり、プレイリストの曲一覧が使えるかは未確認。着手時に公式の「February 2026 Web API Dev Mode Changes - Migration Guide」で確認する |
| Opusのパススルー | 6.10。実測後、`acodec=opus` の場合に限って検討 |
| `/seek` | キャッシュ済みの曲のみ対応（ffmpegの `-ss`） |
| `/search` | 検索結果の上位5件からボタンで選ぶ |
| `/save` の最適化 | キャッシュ済み音声からMP3を作り、再ダウンロードを省く |
| 既存DLへの `nice` | 4.3のシナリオEで音切れが出た場合 |
| 先読み数の増加 | 負荷の実測結果次第 |
| キューの永続化 | 再起動後の復元 |

## 16. 未確定事項・仮置き

壁打ちで合意していない項目は、推奨案で仮置きしている。実装前に変更があれば本書を更新する。

| 項目 | 内容 | 状態 |
| --- | --- | --- |
| スキップ後のダウンロード | 最後まで続ける（退出時は止める） | 確定 |
| 全員退出時の退出 | すぐに退出（猶予は `VC_EMPTY_LEAVE_GRACE_SECONDS`、既定0） | 確定 |
| 音量 | Bot側では変更しない（`/volume` なし） | 確定 |
| Embed | 曲ごとに新規送信＋前のメッセージを削除 | 確定 |
| `/shuffle` の実装 | 自前のFisher-Yates（ライブラリなし） | 確定（調査済み） |
| 再生パイプライン | ffmpegでOgg/Opusへ再エンコード → `StreamType.OggOpus`。`@discordjs/opus` は使わない | 確定（レビュー反映） |
| Opusのパススルー | v1は不採用。実測後に検討 | 確定（レビュー反映） |
| `/shuffle` の動作 | 1回並べ替える（モードではない）。`loop=queue` では全体を並べ替える | 仮置き |
| 追加コマンド | `/nowplaying`、`/remove`、`/clear`、`/jump`、`/save` を含める | 仮置き |
| 最大の長さ | 120分 | 仮置き |
| 再生していないときの退出 | 300秒 | 仮置き |
| Embedの進捗バー | 30秒ごとに編集 | 仮置き |
| 検索語での再生 | `ytsearch1:` の先頭1件 | 仮置き |
| 連続失敗の上限 | `min(3, キューの曲数)` 回 | 仮置き |

## 17. 実装時に更新するドキュメント

- `CLAUDE.md`（構成に `src/music/` を追加）
- `doc/USAGE.md`（コマンドの使い方）
- `doc/RASPBERRY_PI_OPERATIONS.md`（キャッシュボリューム、掃除、リソースの見方、`cpu.stat` の確認）
- `doc/setup/GETTING_STARTED.md`（Botの招待権限、環境変数）
- `.env.example`、`setup.sh`（`--check` に追加が必要な項目があれば）
- `CHANGES.md`
