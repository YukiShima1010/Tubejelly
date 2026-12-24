# 利用ガイド

TubeJellyは、登録済みユーザーがDiscordまたはLINEからYouTubeのURLを送信し、音楽またはMusicVideoを保存するBotです。

- 音楽: MP3としてユーザーごとの音楽保存先へ保存
- MusicVideo: MP4としてユーザーごとの動画保存先へ保存
- YouTube動画、ライブURL、プレイリストに対応
- 未登録ユーザーは利用できません

## 1. 使い始める前に

管理者に次のIDを `src/config/users.json` へ登録してもらってください。登録方法は[セットアップガイド](setup/GETTING_STARTED.md#5-ユーザー登録usersjson)を参照してください。

- Discord: DiscordのユーザーID（設定 → 詳細設定 → 開発者モードをオンにし、自分のアイコンを右クリック →「ユーザーIDをコピー」）
- LINE: LINEのユーザーID（未登録の状態で公式アカウントにメッセージを送ると、管理者がサーバーのログで確認できます）

ユーザーごとに音楽の保存先（`MUSIC_DL_DIR`）とMusicVideoの保存先（`VIDEO_DL_DIR`）が割り当てられます。

## 2. Discordの使い方

### 基本操作

コマンドは使う場所で分かれています。

- **BotとのDM**: ライブラリへの保存・一覧・編集・削除（下の表）。サーバーのコマンド一覧には出ません
- **サーバー**: VCでの再生（「VCで音楽を再生」）。DMのコマンド一覧には出ません
- `/help` はどちらでも使えます。サーバーではVC再生、DMではライブラリの操作を説明します

BotとのDMは、Botと同じサーバーに参加していれば、Botのアイコン → 「メッセージを送信」で開けます。

| コマンド（DM）    | 内容                                         |
| ----------------- | -------------------------------------------- |
| `/add`            | YouTube動画を音楽として保存                  |
| `/add_list`       | YouTubeプレイリストを音楽として一括保存      |
| `/video`          | YouTube動画をMusicVideoとして保存            |
| `/list [page]`    | 音楽一覧を10曲ずつ表示                       |
| `/video_list [page]` | MusicVideo一覧を20件ずつ表示              |
| `/edit`           | 音楽のタイトル、アーティスト、アルバムを編集 |
| `/delete`         | 音楽を一覧番号で削除                         |
| `/video_delete`   | MusicVideoを一覧番号で削除                   |
| `/artists list`   | アーティスト一覧を表示                       |
| `/artists rename` | アーティスト名を一括変更                     |
| `/link`           | Chrome拡張機能の連携コードを入力             |
| `/help`           | ヘルプを表示（DM・サーバーの両方）           |

スラッシュコマンドを使わず、BotとのDMにYouTubeのURLをそのまま送っても保存できます。本文に`動画`を含めるとMusicVideoになります。Botが読めるサーバーのチャンネルに貼ったURLも、登録済みユーザーなら保存されます（未登録の人やYouTube以外のURLには反応しません）。サーバーでの保存を止めるには `.env` に `DISCORD_GUILD_URL_DOWNLOAD=false` を設定します。

Botの更新直後は、Discordアプリのコマンド一覧が古いまま残ることがあります。その場合はアプリを再起動してください（古い一覧から違う場所で実行すると、正しい場所が案内されます）。

貼り付けたURLが `watch?v=…&list=…` の形（YouTube Musicの曲や、プレイリストの再生中にコピーしたURL）の場合は、その1曲だけを保存します。プレイリスト全体を保存するときは、`playlist?list=…` のURLを貼るか `/add_list` を使ってください。

### 音楽を1曲保存

```text
/add url:https://www.youtube.com/watch?v=xxxxxxxxxxx
```

メタデータを指定する場合:

```text
/add url:https://www.youtube.com/watch?v=xxxxxxxxxxx title:曲名 artist:アーティスト album:アルバム
```

`url`は必須です。`title`、`artist`、`album`は省略できます。既に同じ音楽が保存済みの場合は重複保存されません。

曲名が同じ別の動画（ライブ版やカバーなど）は、`曲名 [動画ID].mp3` として別に保存されます。`/edit` や `/artists` で変更した後の名前が別の曲と重なる場合は、`曲名 (2).mp3` のように番号が付きます。

アーティスト名・アルバム名などが `.` や `..` だけの場合、フォルダ名・ファイル名では `-` や `--` に置き換えます（空白だけの場合は `Unknown`）。

### MusicVideoを保存

専用コマンドを使います。

```text
/video url:https://www.youtube.com/watch?v=xxxxxxxxxxx
```

`/add`の`video`オプションを有効にしてMusicVideoとして保存することもできます。

```text
/add url:https://www.youtube.com/watch?v=xxxxxxxxxxx video:true
```

Discordの入力画面では、`video`を真偽値として有効にしてください。

### プレイリストを一括保存

```text
/add_list url:https://www.youtube.com/playlist?list=xxxxxxxxxxx
```

全曲にメタデータを適用したり、上限を指定したりできます。

```text
/add_list url:https://www.youtube.com/playlist?list=xxxxxxxxxxx artist:アーティスト album:アルバム max:10
```

MusicVideoとして保存する場合は`video`を有効にします。`max`を省略すると、取得したプレイリスト内の動画を処理します。

### VCで音楽を再生

登録済みユーザーが、サーバーのボイスチャンネル（VC）に参加した状態で使います。Botは同時に1つのVCにだけ接続します。曲は YouTube / YouTube Music のURL・プレイリストURL・曲名（検索）で指定できます。

| コマンド | 内容 |
| --- | --- |
| `/play query:… [shuffle]` | 曲を末尾に追加（再生中でなければ再生開始）。`shuffle` はプレイリストをシャッフルして追加 |
| `/playnext query:…` | 再生中の曲の次に追加 |
| `/search query:…` | 検索結果の上位5件からメニューで選んで追加（選べるのは検索した人だけ） |
| `/skip` `/previous` | 次の曲・前の曲へ（`/previous` は再生から5秒以上なら今の曲を最初から） |
| `/pause` `/resume` | 一時停止・再開 |
| `/stop` | 再生を止めてキューを空にする（VCには残る） |
| `/leave` | VCから退出 |
| `/seek position:1:30` | 再生中の曲の指定位置へ移動（`90` のような秒数、`1:02:03` も可） |
| `/autoplay enabled:…` | キューの最後まで再生したら、関連する曲を自動で続ける（既定はオフ） |
| `/loop mode:…` | ループ（なし／キュー全体／1曲） |
| `/shuffle` | 未再生分を1回だけシャッフル |
| `/queue [page]` `/nowplaying` | キューと再生中の曲を表示（`page` は10曲ずつの通し番号） |
| `/remove position:N` `/clear` `/jump position:N` | キューの整理・移動 |
| `/save` | 再生中の曲をJellyfinのライブラリにMP3として保存 |

- 再生中は「Now Playing」のメッセージにボタンが付きます。1行目が ⏮ 前へ・⏯ 一時停止／再開・⏭ スキップ・⏹ 停止、2行目が 🔁 ループ切替・🔀 シャッフル・📜 キュー（押した人にだけ表示）・💾 保存です。
- 再生を変える操作は、Botと同じVCにいる人だけができます。`/queue` `/nowplaying` `/save` と 📜・💾 のボタンは、同じサーバーにいれば使えます。音量はDiscord側のユーザー別音量で調整してください。
- Botが別のVCで待機しているだけ（再生していない）なら、`/play` を実行した人のVCへ移動します。
- 一度再生した曲は7日間キャッシュされ、2回目以降はすぐに再生できます（容量上限は既定2GB）。
- VCの人間が全員いなくなると、Botはすぐに退出します。何も再生しないまま5分たった場合も退出します。
- `/seek` は曲のダウンロードが終わってから使えます（初回再生の直後は少し待ってください）。一時停止中に使うと再開します。
- `/autoplay` は、最後の曲をもとにYouTubeの関連動画を1曲ずつ追加します。曲の間に取得の待ち時間があります。`/stop` すると止まり、BotがVCから退出するとオフに戻ります。
- Botが再起動しても、10分以内でVCに人が残っていれば、続きから再生します。`/stop` や `/leave` の後は復元しません。
- `watch?v=…&list=…` のようなURLは、その1曲だけを再生します。プレイリスト全体は `playlist?list=…` のURLで指定してください。
- v1は YouTube / YouTube Music のみ対応です（Spotifyは未対応）。ライブ配信と、長さが上限（既定120分）を超える動画は再生できません。

### 一覧、編集、削除

まず一覧で番号を確認します。

```text
/list
/list page:2
/video_list
```

音楽のメタデータを編集します。少なくとも`title`、`artist`、`album`のどれか1つを指定してください。

```text
/edit index:3 title:新しい曲名 artist:新しいアーティスト album:アルバム名
```

音楽またはMusicVideoを削除します。削除したファイルは復元できません。

```text
/delete index:3
/video_delete index:2
```

### アーティストを管理

```text
/artists list
/artists rename old:旧アーティスト new:新アーティスト
```

`rename`は一致する音楽ファイルのアーティスト名をまとめて変更します。ファイルのメタデータと、アルバム情報がある場合の保存先も更新されます。

## 3. LINEの使い方

LINE公式アカウントとの1対1トークでテキストを送信します。LINE User IDが登録済みである必要があります。

### URLを直接送信

URLだけを送信すると音楽として保存します。

```text
https://www.youtube.com/watch?v=xxxxxxxxxxx
https://www.youtube.com/playlist?list=xxxxxxxxxxx
```

本文に`動画`を含めるとMusicVideoとして保存します。

```text
動画 https://www.youtube.com/watch?v=xxxxxxxxxxx
```

`watch?v=…&list=…` の形のURLは、直接送信でも `add` でも、その1曲だけを保存します。プレイリスト全体を保存するときは、`playlist?list=…` のURLを送るか `add_list` を使ってください（`add_list` なら `watch?v=…&list=…` のURLでも全体を保存します）。

### LINEコマンド一覧

コマンドの先頭に`/`を付けても付けなくても使用できます。オプションは`名前=値`形式です。値に空白を含める場合は、値を引用符で囲んでください。

| コマンド                                      | 内容                             |
| --------------------------------------------- | -------------------------------- |
| `help`                                        | LINEコマンド一覧を表示           |
| `id`                                          | 自分のLINE User IDを表示（登録済みユーザーのみ） |
| `list [page=1]`                               | 音楽一覧を10件ずつ表示           |
| `add URL [title=] [artist=] [album=]`         | 音楽を1曲保存                    |
| `add_list URL [artist=] [album=] [max=10]`    | プレイリストを音楽として一括保存 |
| `delete index=3`                              | 音楽を一覧番号で削除             |
| `edit index=3 title=... artist=... album=...` | 音楽のメタデータを編集           |
| `artists list`                                | アーティスト一覧を表示           |
| `artists rename old=... new=...`              | アーティスト名を一括変更         |

### LINEコマンドの例

ヘルプを表示します。

```text
help
```

タイトルやアーティストを指定して保存します。URLはコマンドの後ろに置きます。

```text
add https://www.youtube.com/watch?v=xxxxxxxxxxx title="曲名" artist="アーティスト" album="アルバム"
```

プレイリストから最大10件を保存します。

```text
add_list https://www.youtube.com/playlist?list=xxxxxxxxxxx artist="アーティスト" max=10
```

一覧を表示し、次のページを確認します。

```text
list
list page=2
```

メタデータを編集します。変更する項目を1つ以上指定してください。

```text
edit index=3 title="新しい曲名" artist="新しいアーティスト"
```

アーティスト名を一括変更します。

```text
artists list
artists rename old="旧アーティスト" new="新アーティスト"
```

LINEではMusicVideo専用の一覧・削除コマンドはありません。MusicVideoの保存はURL本文に`動画`を含めて実行してください。

## 4. Chrome拡張機能

YouTubeを開いた状態で拡張機能の「追加」ボタンを押すだけで保存できます。導入と連携の手順は [Chrome拡張機能ガイド](EXTENSION.md) を参照してください。

| チャネル | 連携コードの送り方 |
| --- | --- |
| Discord | BotとのDMに `TJ-XXXX-XXXX` を貼り付け、または `/link code:TJ-XXXX-XXXX`（どちらもDMのみ） |
| LINE | トークに `TJ-XXXX-XXXX` を貼り付け |

## 5. 利用時の注意

- 一覧の番号は現在の保存先に対する番号です。削除・編集前に最新の一覧を確認してください。
- プレイリストの大量保存では、保存先の容量とYouTubeへのアクセス制限に注意してください。
- ダウンロード中はBotから進捗メッセージが送信されます。
- YouTubeの利用規約、著作権、地域の法令に従って利用してください。
- Token、Channel secret、Cloudflare Tunnel tokenをチャットやIssueへ貼り付けないでください。

## 6. 関連ドキュメント

- [Chrome拡張機能ガイド](EXTENSION.md)

- [セットアップガイド](setup/GETTING_STARTED.md)
- [Linux運用ガイド](RASPBERRY_PI_OPERATIONS.md)
- [トラブルシューティング](TROUBLESHOOTING.md)
