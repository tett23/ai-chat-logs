# ADR 0049: Gemini CLI と Antigravity App の会話を取り込む

Status: accepted-pending

## 文脈

指示者は Gemini CLI と Antigravity App の会話を、Claude Code や Codex と同じデータベースに取り込みたい。
全提供元の取り込みは、ローカルのログを列挙して SQLite に保存する。[ADR 0001](0001-import-claude-chat-logs-into-sqlite.md)・[ADR 0034](0034-import-codex-rollouts.md)

## 調査した事項

Gemini CLI はプロジェクトごとに `~/.gemini/tmp/<プロジェクト>/chats/` にセッションを保存する。
手元の Gemini CLI v0.47.0 の同梱コードでは、`session-*.jsonl` の先頭に `sessionId` と `projectHash` を書く。
続く行にはメッセージや履歴の更新が入り、同じメッセージ ID の再記録、`$set` による更新、`$rewindTo` による巻き戻しを読み戻す。
同じバージョンのセッション一覧は旧形式の `session-*.json` も列挙する。
手元の保存先で自動保存の会話ファイルは見つからなかった。

プロジェクトのディレクトリにある `.project_root` には絶対パスを一行で保存することを同梱コードで確認した。

Antigravity App の公式 Hooks ドキュメントは、会話 ID ごとの `brain/<会話ID>/.system_generated/logs/transcript.jsonl` を示す。
手元の Antigravity App には、そのファイルと隣の `transcript_full.jsonl` が各172件あり、いずれも同じ ID の会話 DB に対応した。
全文版の全49,469行は改行で終わる JSON だった。
`USER_INPUT` と `PLANNER_RESPONSE` の16,646行には `step_index` と UTC の `created_at` があり、同じファイル内でその2種類の `step_index` に重複は無かった。
ログのトップレベルに作業ディレクトリを示すフィールドは見つからなかった。

## 実装すること

全提供元の取り込みに、提供元 `gemini-cli` と `antigravity` を足す。
`bin/sync` とインストール版 `ai-chat-logs-sync` が両提供元を列挙して `chat-log-import` に渡す。
そのため、既存の pm2 の全体取り込みと GUI の同期にも両提供元が入る。
列挙対象は次の場所にある通常ファイルとし、列挙中にシンボリックリンクをたどらない。

| 種類 | 既定の入力 |
| --- | --- |
| `gemini-cli/session` | `${GEMINI_CLI_HOME:-$HOME}/.gemini/tmp/*/chats/session-*.json` と `session-*.jsonl` |
| `antigravity/transcript` | `$HOME/.gemini/antigravity/brain/<会話ID>/.system_generated/logs/` の `transcript_full.jsonl` または `transcript.jsonl` |

`AI_CHAT_LOGS_GEMINI_CLI_DIR` と `AI_CHAT_LOGS_ANTIGRAVITY_DIR` で、それぞれ `.gemini` と `antigravity` に相当する入力ディレクトリを上書きできる。
入力ディレクトリが無ければ、その提供元の列挙結果は空とする。
列挙で権限エラーなどが起きたら標準エラーにパスと理由を出し、全提供元の取り込みが `--mark-missing` を実行する前に終了する。

取り込みは、入力の内容とその内容から作った会話表示を一つのトランザクションで保存する。
保存済みの原本は `blobs` と `file_versions` に記録し、変更があったときだけ会話表示と検索索引を更新する。
同じバイト列に戻った場合も、その内容から会話表示を再構築する。

入力ごとに最後に取り込めた版を持ち、会話表示には提供元と会話 ID ごとに次の規則で選んだ一つの版を使う。
読み取り中の置換、壊れた JSON、または不完全な末尾を検出した入力はエラーとして扱い、その入力に対応する最後に取り込めた会話を表示し続ける。
次の同期で再試行し、読めるほかの入力は同じ同期で取り込む。
入力が削除されたときも、取り込んだ原本と会話表示を保持する。

Gemini CLI の会話 ID は `sessionId`、メッセージ ID は `id` とする。
JSONL は行順に適用し、同じ `id` を後の値で置き換えて最初の位置を保つ。
`$set` のメタデータを反映し、`$set.messages` が配列ならメッセージ列を置き換える。
`$rewindTo` は指定の ID の位置から末尾までを除き、ID が見つからなければメッセージ列を空にする。
旧形式の JSON は `messages` を配列順に読む。

同じ `sessionId` の旧形式と JSONL が両方あるときは、読み取りに成功した JSONL を表示に使う。
同じ形式に候補が複数あるときは、有効な `lastUpdated` を持つ候補のうち最も新しいものを使う。
日時が同じ場合、または全候補で欠けている場合は、パスの辞書順で先のものを使う。
プロジェクトの `.project_root` が絶対パスを一行で含むときは、そのパスを `cwd` とする。
このファイルが無いか形式が異なる場合は `cwd` を未設定とする。
会話ファイルの内容が同じでも、`cwd` の変更は次の同期で表示に反映する。

Antigravity App の会話 ID は `brain` の直下にある UUID とする。
同じ会話で取り込みに成功した全文版があれば全文版を使い、無ければ取り込みに成功した `transcript.jsonl` を使う。
全文版が読めなくなったときは、最後に取り込めた全文版を使う。
メッセージ ID は、会話 ID、`step_index`、`type`、入力の `created_at` の組を JSON 配列としてシリアライズした UTF-8 バイト列の SHA-256 を小文字の16進数にしたものとする。
その組が同じ行は後の値を使い、`created_at` が同じ行は元のファイルの行順で表示する。
`cwd` は未設定とする。

会話表示には、Gemini CLI の `user` と `gemini`、Antigravity App の `USER_INPUT` と `PLANNER_RESPONSE` を、それぞれ `user` と `assistant` として載せる。
既存のブロック形式に変換し、テキスト、思考、ツール呼び出しと、入力の構造から対応が分かるツール結果を入れる。
Gemini CLI の `content` が配列なら、文字列とテキストパートを入力順に読む。
Antigravity App の `PLANNER_RESPONSE` の `tool_calls` は名前と引数を表示する。
Antigravity App の `GENERIC` ステップは原本に保存する。
Gemini CLI の `timestamp` と Antigravity App の `created_at` を UTC の ISO 8601 にそろえ、同時刻は各入力の順序を使う。
会話に表示するメッセージの ID または時刻が欠けているか無効なら、その入力をエラーとして扱う。
モデルは入力にあるときに表示し、タイトルは最初の利用者テキストから既存の規則で求める。
CLI の検索と書き出し、および GUI の提供元フィルターと会話表示に両提供元を加える。
README と仕様書を実装と一緒に更新する。

## 実装しないこと

初回の対象はローカルに保存された Gemini CLI のメイン会話と Antigravity App の会話とする。
Gemini の Web 版のエクスポート、Gemini CLI のサブエージェントの別ファイル、および Antigravity CLI と IDE の保存先への対応は別の変更で扱う。
Antigravity App の会話 DB、メディアファイル、ツール出力の別ファイルは変換の入力から外す。

## CLI の呼び出しとヘルプ

```sh
gemini-log-sources
gemini-log-sources | chat-log-import
chat-log sessions --provider gemini-cli
chat-log search '検索語' --provider antigravity
```

`gemini-log-sources` は `<種類><TAB><絶対パス>` をパス順に1行ずつ標準出力へ書く。
`gemini-log-sources --help` は次を出力する。

```text
gemini-log-sources [-h|--help]
  Gemini CLI と Antigravity App の取り込み対象を、種類と絶対パスの順で1行ずつ出力する。
  AI_CHAT_LOGS_GEMINI_CLI_DIR と AI_CHAT_LOGS_ANTIGRAVITY_DIR で入力ディレクトリを指定する。
```

`chat-log` の提供元オプションを受けるサブコマンドのヘルプには次の行を載せる。

```text
  --provider <名前>     提供元で絞る（claude-code、claude-cowork、claude-ai、codex、gemini-cli、antigravity）
```

## 不変条件

- `I1`: 同じ入力を二度取り込んだとき、二度目の取り込みで原本の版、会話、メッセージ、検索ヒットの件数は増えない。
- `I2`: Gemini CLI の表示に出るメッセージ ID と本文は、選ばれた入力の更新と巻き戻しを適用したメッセージ列と一致する。
- `I3`: Antigravity App の通常版と全文版がそろっていても、一つの会話に対して選ばれた1ファイルだけが会話表示と検索に反映される。
- `I4`: 表示に使う入力の更新に失敗したか入力が削除されたとき、別の版が選ばれない限り、最後に取り込めた会話と検索ヒットは保持される。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 会話ファイル0件 | 追加0件 | I1 |
| 両提供元の会話が各1件あり、同じ入力で同期を2回実行 | 会話、メッセージ、検索ヒットは初回分のみ | I1 |
| 旧形式と JSONL に同じ Gemini CLI の会話があり、後者で同じ ID の更新と巻き戻しを行う | JSONL を選び、更新後に残るメッセージだけを表示する | I1, I2 |
| 同じ Antigravity App の会話に通常版と全文版がある | 全文版の内容が一度だけ表示される | I3 |
| 取込済みの会話を末尾の途中で切った後、正しい内容に戻す | エラー時は前回の内容を保持し、復旧後は更新を反映する | I4 |

## 受けいれ条件

- `A1`: ソース版とインストール版の全体同期で両提供元が取り込まれ、既存の提供元の会話と一緒に閲覧、検索、書き出しができる。
- `A2`: 入力ファイルの更新、再実行、破損、削除のあとも、会話表示と全文検索が同じメッセージ集合を返す。

## テスト設計

Gemini CLI の旧形式、同じ ID の再記録、`$set.messages`、`$rewindTo`、`.project_root` を含む合成ファイルを用意する。
Antigravity App には通常版と全文版を用意し、通常版だけの場合と全文版が後で作られた場合を確かめる。
一時データベースで列挙から取り込み、検索、書き出しまでを実行し、両提供元の本文、ID、順序、原本数、メッセージ数を照合する（I1、I2、I3、A1）。
同じ入力を再実行し、ファイルの切断、削除、同内容への復旧、別内容への更新を順に試す（I1、I4、A2）。

手元の Antigravity App の保存先から一時データベースに取り込み、GUI の提供元フィルター、会話表示、検索の一致を手で確かめる（A1、A2）。
Gemini CLI の実ログが生成されたときは、同じ手順を Gemini CLI でも行う（A1、A2）。

## トレードオフ

変更された入力はファイル単位で読み直すため、長い会話の更新では末尾だけを読むより I/O が増える。
ファイル単位で読み直すと、Gemini CLI の巻き戻しや、Antigravity App のログの置換を次の同期でまとめて反映できる。

## 参考文献

- [Gemini CLI のセッション管理](https://geminicli.com/docs/cli/session-management/)
- [Gemini CLI の環境変数](https://geminicli.com/docs/reference/configuration/#environment-variables)
- [Antigravity の Hooks と `transcriptPath`](https://antigravity.google/docs/hooks/)
- インストール済みの Gemini CLI v0.47.0 の同梱コード。元のファイルは `packages/core/src/services/chatRecordingService.ts`、`packages/core/src/config/storage.ts`、`packages/core/src/config/projectRegistry.ts`。
