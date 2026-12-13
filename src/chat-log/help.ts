// docs/adr/0011: help written so that an AI agent can use chat-log from it alone.

export const COMMON = `共通のオプション:
  --provider <名前>     提供元で絞る（claude-code、claude-cowork、claude-ai、codex、gemini-cli、antigravity）
  --cwd <ディレクトリ>   セッションの cwd が、そのディレクトリか、その下のものに絞る（相対パスは絶対パスにする）
                        既定で絞るのは context だけ。sessions、search、show は絞らないので、
                        いまのプロジェクトに絞るには --cwd . を付ける
  --since <時刻>        その時刻より後のもの（search はメッセージの時刻、sessions と context はセッションの最後の時刻で比べる）
  --until <時刻>        その時刻より前のもの（search はメッセージの時刻、sessions と context はセッションの最初の時刻で比べる。
                        --since と合わせると、その期間に重なるセッションになる）。show には効かない
                        <時刻> は 2026-10-01、2026-10-01T12:00:00+09:00、7d、12h、30m（7d は7日前）。
                        日付だけは UTC の 0 時、オフセットの無い時刻は手元の時刻帯として読む
  --limit <数>          件数
  --offset <数>         読み飛ばす件数
  --max-chars <数>      1つのメッセージの本文をこの文字数で切る（0 で切らない）。切ったときは末尾に「…（N 文字のうち M 文字）」
  --json                1行に1つの JSON（JSON Lines）で出す
  -h, --help            ヘルプ`;

const CONTEXT = `chat-log context [オプション]
  文脈を戻すための最初の一手。プロジェクトの最近のセッションと、それぞれの最後のやりとり（テキストだけ）を出す。
  既定では実行したディレクトリ（とその下）の cwd のセッションに絞る。
  --all                 cwd で絞らない
  --messages <数>       各セッションの最後のメッセージの数（既定 4）
  既定: --limit 5、--max-chars 500
  出力:
    # <cwd か「すべて」> の最近のセッション（<件数>）

    ## <タイトル>（<提供元>、<セッションIDの先頭8文字>、<最初の時刻>〜<最後の時刻>、<メッセージ数> 件）
    #<番号> <役割>: <本文>
  --json: セッションごとに1行。sessions のキーに last_messages（show の形の配列）を足したもの`;

const SESSIONS = `chat-log sessions [オプション]
  セッションの一覧。新しい順。既定: --limit 50
  出力（1行1セッション、タブ区切り）:
    <最後の時刻>	<提供元>	<セッションIDの先頭8文字>	<メッセージ数>	<タイトル>	<cwd>
  --json: provider、session_id、title、cwd、first_at、last_at、message_count`;

const SEARCH = `chat-log search <語...> [オプション]
  本文の全文検索。語はすべて含むもの（AND）。新しい順。写し（下の「用語」）は1回だけ出る。既定: --limit 20
  3文字以上の語は索引で引く。3文字未満の語（日本語の2文字の語など）は全件を走査するので遅い。
  本文の対象は、メッセージのテキストと思考。ツールの入出力は、--tools を付けたときだけ探す。
  --exclude <語>        その語を含むメッセージを除く（何度でも指定でき、どれかを含めば除く）。比べ方は語と同じ。
                        日常語と同じ形の語（写し と 写して など）の雑音を減らすのに使う
  --tools               ツールのテキスト（ツールの名前と入力の JSON、文字列の結果、配列の結果の中のテキスト）も探す。
                        本文とツールのテキストのどちらかが、すべての語を含めば出る（両方にまたがる AND にはしない）。
                        ファイルの編集やコマンドの中身など、本文に無い内容を探すときに使う
  --session <セッションID>  そのセッションのメッセージだけを探す。セッションIDは show と同じく先頭8文字以上でよい
                        （区別できなければ終了コード2で候補を標準エラー出力に、無ければ終了コード1）。
                        --cwd、--since、--until とは併用できない（終了コード2）。--provider で候補を絞れる
  既定ではプロジェクトに絞らない。いまのプロジェクトだけを探すには --cwd . を付ける。
  出力（1件2行。一致した部分は ⟪ ⟫ で囲む。本文の ** は Markdown の太字で、強調ではない）:
  抜粋は、語ごとに最初に一致した位置の前後32文字。離れた範囲のあいだと、本文を切ったところに … を置く。
    <時刻>	<提供元>	<セッションIDの先頭8文字>#<メッセージの番号>	<役割>	<タイトル>
    	<抜粋>
  思考（thinking）にだけ一致したときは、抜粋の先頭に [thinking] が付く。ツールにだけ一致したときは [tool] が付き、
  抜粋はツールのテキストから作る（show --around <番号> --tools で全文を読める）。
  <セッションIDの先頭8文字> と <メッセージの番号> は show と show --around に渡せる。同じ ID が複数提供元にあるときは --provider を添える。
  show --around はその範囲のメッセージの思考も出すので、[thinking] の付いた結果もそのまま読める。
  --json: provider、session_id、index、uuid、timestamp、role、title、snippet、matched_in（["text"]、["thinking"]、["text","thinking"]、["tool"]）`;

const SHOW = `chat-log show <セッションID> [オプション]
  1つのセッションのメッセージを順に出す。セッションIDは、ほかと区別できれば先頭8文字以上でよい。
  同じ ID が複数提供元にある場合は候補を表示する。--provider <名前> で1つに絞る。
  メッセージの番号は、そのセッションの中の通し番号（1始まり、時刻の順）。
  --around <番号>       その番号を含む --limit 件を出す。番号の前に --limit の半分（切り捨て）件を置く。
                        --limit 1 ならその番号の1件だけ。search の #<番号> をそのまま渡せる。
                        その範囲のメッセージの思考も、--thinking が無くても出す
  --thinking            思考（thinking）を出す（既定では出さない）
  --tools               ツールの入出力を全文で出す（既定では1行・200文字に要約する）
  既定ではプロジェクトに絞らない（セッションIDで決まるため --cwd は要らない）。
  既定: --limit 50、--max-chars 2000。--around を付けて --limit が無いときは 10（番号の前に 5 件）
  出力:
    ## #<番号> <役割> <時刻>
    <本文>
    [tool_use <名前>] <入力の JSON の先頭200文字>
    [tool_result] <出力の先頭200文字>
    [<その他のブロックの種類>]
  画像などのテキストでないブロックは [<種類>]、200文字以上の base64 は [base64 <文字数> 文字] になる（--tools でも）。
  本文が空の思考（署名だけが残ったもの。思考の大半）は、--thinking や --around があっても出さない。
  表示するものが無いメッセージ（思考だけのものなど）は出さず、代わりに「（#<番号> は省いた：<理由>）」の行を出す
  （続けて省いたものは「#<最初>〜#<最後>」で1行）。理由は「思考だけ。--thinking で出す」か「表示する本文が無い」。
  --limit は番号の範囲で数える（省いたメッセージも数える）。
  続きがあるときは最後に「（続き：#<次の番号> から。--offset <数> で出す）」の行。--around のときも、その --offset で続きを出せる。
  --around で1件目より後から始まったときは、先頭に「（前：#<最初>〜#<数> は --offset <数> で出す）」の行。
  前の行は、範囲の直前の同じ件数の範囲を指す。--around で --limit 1 のときは、前と続きの行を出さない。
  --json: index、uuid、timestamp、role、model、is_sidechain、original_id、version、blocks（kind と text、name、input、type、truncated_from）

chat-log show [<セッションID>] --message <メッセージID> [--range <前>[:<後>]]
  メッセージIDで指したメッセージと、その前後を出す。メッセージIDは先頭8文字以上（短いと終了コード2）。
  セッションIDは省ける。添えると、そのセッションの中だけを探す。
  メッセージIDが2つ以上のセッションにある（fork などで実際にある）ときは、終了コード2で候補
  （<提供元>	<セッションID>	<メッセージID>）を標準エラー出力に書く。候補のセッションIDを添えて実行しなおす。
  無いとき（メッセージでない行の ID を含む）は終了コード1。写しの ID は元のメッセージを指す。
  --range <前>[:<後>]   前に <前> 件、後に <後> 件を足す。--range <数> は <数>:<数>。既定 5（前後5件、計11件）。
                        --range 0 はそのメッセージだけ。範囲はセッションの最初と最後で切る（ずらさない）。
                        件数は番号で数える（省いたメッセージも数える）。--message が無いと付けられない
  範囲の思考は --thinking が無くても出す。--tools、--max-chars、--json、--provider は show と同じ。
  --around、--limit、--offset、--since、--until、--cwd とは併用できない（終了コード2）。
  出力: 先頭に「# <提供元> <セッションID（全体）> <タイトル>（メッセージ #<番号>）」の行、続けて show と同じ形。
  前と続きの行は「chat-log show <セッションID> --offset <数>」の形で、そのまま実行できる。--range 0 では出さない。
  --json: show --json の形に provider と session_id を足したもの。uuid がメッセージID`;

// docs/adr/0026
const EXPORT = `chat-log export <セッションID> [--provider <名前>]
  1つのセッションの全文を Markdown で標準出力に書く。会話を読むには show を使う（export は切らないので長い）。
  写しを除いたすべてのメッセージを番号の順に書く。本文、思考、ツールの入出力を切らずに書く
  （200文字以上の base64 だけは [base64 <文字数> 文字] にする）。本文が空の思考と、書くものが無いメッセージは書かない。
  思考とツールは <details> で折りたたむ。
  同じ ID が複数提供元にある場合は --provider <名前> で1つに絞る。
  --cwd、--since、--until、--limit、--offset、--max-chars、--json は付けられない（終了コード2）。
chat-log export [<セッションID>] --message <メッセージID>
  そのメッセージ1つの節（## #<番号> … から）だけを書く。セッションの見出しは書かない。
  書く本文が無いメッセージは、見出しの行と「（書く本文が無い）」を書く。
  メッセージIDの決め方と終了コードは show --message と同じ。付けられるのは --provider だけ
  （--range、--around、--thinking、--tools と上の付けられないものは終了コード2）。
  出力:
    # <タイトル>
    - セッション、提供元、cwd、期間、メッセージの件数
    ## #<番号> <役割> <時刻> [<モデル>] [(サブエージェント)]
    <本文>`;

// docs/adr/0043
const OUTLINE = `chat-log outline <セッションID> [--provider <名前>] [--limit <数>] [--offset <数>] [--max-chars <数>] [--max-bytes <数>] [--json]
  長いセッションの流れを短く見る。セッションの発言と、それぞれへの最後の応答だけを1行ずつ出す。
  発言: 役割が user で、サブエージェントのものでなく、テキストを持つメッセージ（利用者が打ったものかは問わない。
        <task-notification> などで始まるものも出る）。
  区切り: 1つの発言から次の発言の直前まで。最初の発言より前のメッセージも1つの区切りとする。
  応答: 区切りの中で、役割が assistant で、サブエージェントのものでなく、テキストを持つ最後のメッセージ。
  本文はテキストを1行にしたもの。思考、ツールの入出力、サブエージェントのメッセージは出さない。
  --limit と --offset は区切りを数える（何も出さない区切りも数える）。
  --max-bytes <数>      テキストの出力の UTF-8 のバイト数の上限（0 で上限なし）。区切りの単位で、上限に収まるところで止める。
                        --offset の位置の区切りは、上限を超えても出す。--json には効かず、一緒に付けると終了コード2
  既定: --limit 100、--max-chars 80、--max-bytes 8000
  出力:
    # <提供元> <セッションID（全体）> <タイトル>（<メッセージの数> 件、発言 <発言の数> 件）
    #<番号> user <時刻> <本文>
      #<番号> assistant <時刻> <本文>
    （続き：chat-log outline <セッションID> --offset <数>）  ← --limit か --max-bytes で止めて区切りが残るときだけ。そのまま実行できる
  番号は show と同じ。要るところは chat-log show <セッションID> --around <番号> で読む。
  --json: 発言と応答を1行ずつ。index、uuid、timestamp、role、text、truncated_from（切ったときの元の文字数、切らなければ null）。
          text には「…（N 文字のうち M 文字）」を付けない。見出しと続きの行は出さない。
  --around、--message、--range、--thinking、--tools、--cwd、--since、--until、--all、--messages、--session、--exclude とは
  併用できない（終了コード2）。--json と --max-bytes も併用できない。--limit、--max-chars、--max-bytes は続きの行に引き継がない。`;

export const HELP: Record<string, string> = { context: CONTEXT, sessions: SESSIONS, search: SEARCH, show: SHOW, outline: OUTLINE, export: EXPORT };

// docs/adr/0042: the terms are shown in the overview and in every subcommand's help.
export const TERMS = `用語:
  写し: fork したセッションなどで、同じ提供元・セッションID・uuid のレコードが複数のファイルにあるもの。
        パス、generation、行番号の順で最初の1つだけを使い、ほかは会話・検索・件数から除く。
        動詞の「写す」と同じ形なので、検索ではほかの語を足すか --exclude 写して などで絞るとよい。
  メッセージの番号: セッションの中の通し番号（1始まり、時刻の順。写しは数えない）。
  セッションID: セッションの ID（履歴を書いたアプリが付けた ID）。sessions --json などの session_id。
  メッセージID: メッセージの ID（Claude と Gemini CLI はログの ID、Codex と Antigravity App は64文字の16進）。search --json と show --json の uuid。
                Codex の「元ID」（original_id）とは別の値。`;

// docs/adr/0042: one line per subcommand in the overview; the details are in each subcommand's help.
const SUMMARY: Record<string, string> = {
  context: "いまのプロジェクトの最近のセッションと、最後のやりとりを出す。",
  sessions: "セッションの一覧を新しい順に出す。",
  search: "本文を全文検索し、ヒットを <ID>#<番号> で出す。",
  show: "1つのセッションのメッセージを順に出す。メッセージIDで前後も出せる。",
  outline: "1つのセッションの発言と、それぞれへの最後の応答を1行ずつ出す。長いセッションの流れを見る。",
  export: "1つのセッションか1つのメッセージを Markdown の全文で出す。",
};
const width = Math.max(...Object.keys(HELP).map((k) => k.length));
const LIST = Object.keys(HELP).map((k) => `  ${k}  ${" ".repeat(width - k.length)}${SUMMARY[k]}`).join("\n");

// docs/adr/0042: a subcommand's help is its section, the common options and the terms.
export const subcommandHelp = (name: string): string => `${HELP[name]}\n\n${COMMON}\n\n${TERMS}\n`;

export const MAIN_HELP = `chat-log: Claude、Codex、Gemini CLI、Antigravity App の会話の履歴を引く、読み取り専用の CLI。
AI のエージェントが、過去の経緯や決定を思い出して文脈を戻すために使う。

利用者からIDを渡されたとき（利用者が GUI でコピーしたもの）:
  セッションID   chat-log outline <セッションID>                 流れを短く見る（要るところは show --around <番号> で読む）
                 chat-log show <セッションID>                    最初から読む
                 chat-log search <語> --session <セッションID>   そのセッションの中を探す
  メッセージID   chat-log show --message <メッセージID>          その前後を読む（--range で広げる）
  どちらの ID かわからないときは、まず show --message で試し、終了コード1ならセッションIDとして show に渡す。

使う順序の勧め: context → search → show --around
  1. chat-log context                     いまのプロジェクトの最近のセッションを知る
  2. chat-log search <語> --cwd .         決定や議論を探す（結果に <ID>#<番号> が出る。--cwd . でいまのプロジェクトに絞る）
  3. chat-log show <ID> --around <番号>   その前後の会話を読む
  本文で見つからないときは、search に --tools を付けてツールの入出力も探す

サブコマンド:
${LIST}
各サブコマンドのオプション、出力の形、既定値は chat-log <サブコマンド> --help で出す。

${TERMS}

終了コード:
  0  成功（結果が0件のときも含む）
  1  指定したセッションが無い
  2  セッションIDが区別できない（候補を標準エラー出力に書く）、使い方の誤り、データベースが無い・古い、設定の書式の誤り

注意:
  - データベースは既定では全体を4時間ごと、Codex を追加で毎時30分に取り込む。停止・スリープ・処理の遅延・失敗があるので、最新1時間分の保存は保証しない。最新にしたいときは bin/sync（インストールしたものは ai-chat-logs-sync）、Codex だけなら bin/sync-codex（ai-chat-logs-codex-sync）を実行する。
  - 履歴には秘密の情報が含まれうる。出力を外へ送らない。
  - データベースの場所は AI_CHAT_LOGS_DB（環境変数、リポジトリの .env、~/.config/ai-chat-logs/config.env の順）、無ければ ~/.local/share/ai-chat-logs/logs.sqlite。

例:
  chat-log context
  chat-log search ADR 写し --cwd .
  chat-log show 5a1e0a3b --around 120
  chat-log show --message 98d7f31b --range 3:10
  chat-log outline 5a1e0a3b
  chat-log search pm2 --session 5a1e0a3b
  chat-log search pm2 --since 2026-10-01 --until 2026-10-08
  chat-log search 写し --exclude 写して --exclude 写す
  chat-log sessions --provider claude-ai --since 30d --json
`;
