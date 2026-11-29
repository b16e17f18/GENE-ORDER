# 通信対戦開発記録

## 目的と今回の範囲

確定した最初のゴールは「固定レンタルPTを使い、合言葉で知人と対戦する」「6体見せ合い・3体選出」「技・能力値は固定」「戦闘結果はサーバーで確定」。本書の通信部分は設計案であり、未確定項目を実装済み仕様として扱わない。

第1工程では既存戦闘エンジンをNode.jsから再利用する橋渡しだけを実装した。以下の通信仕様案は第1工程時点の記録。部屋と通信接続の第2工程実装については末尾を参照する。第1工程で戦闘コード・正式CSV・AI・画面は変更していない。

## 調査した既存コードと依存関係

| 既存ファイル／API | 確認事項・再利用方法 |
|---|---|
| battle-core.js の geneOrderBattle.createBattle | 初期編成、パッシブ、フォルム、陣営・共通フィールドを生成。randomを外から注入できる |
| battle-core.js の resolveTurn | 双方の行動をcheckActionで検証してから行動順と戦闘を処理する。通常の戦闘計算をそのまま再利用 |
| battle-core.js の continueSwitch | 溜め・技後交代・戦闘不能補充などの選択待ちから、停止していたターン処理を再開する |
| passive.js | 正式passive_typeマスタの検証・共通パッシブ効果・個体ごとの使用履歴を維持する |
| go-ui.js の createMatch | 入力を既存エンジンへ渡して、結果と演出用フレームを受け取る。描画と計算が分かれており、サーバーからUI本体をロードする必要はない |
| test/battle.test.mjs | 既存のNode VM実行・CSV正規化・シード対戦の方法を参考にした |
| app.js／data-validation.js | CSVパース・正式データ正規化・診断を再利用。app.jsのDOMContentLoadedコールバックは実行しない |
| dialogue-manager.js／battle-ai.js | app.jsのトップレベル生成とデータ検証のAI種別参照を満たすためロードする。対話画面・AIの行動選択は起動しない |

MHB用の旧グローバル関数ではなく、geneOrderBattleのAPIだけを呼ぶ。data-inline.jsは読まない。ブラウザ向けfetch、Image、localStorage、BGM、DOM描画は使わない。

## 実装したNode.js API

`server/battle-adapter.mjs`（Node.js 22以降、外部パッケージ不要）。信頼済みのリポジトリ内スクリプトをVMでロードする。VMを不正コードの隔離装置として使う設計ではない。root指定もサーバー運用側専用で、クライアントには指定させない。

```js
import { loadBattleAdapter } from './server/battle-adapter.mjs';
const adapter = loadBattleAdapter();
// 以下は技術検証用のID例。正式レンタルPTを新規登録するものではない。
const match = adapter.createBattle({
  player: ['character_001', 'character_002', 'character_003'],
  enemy: ['character_004', 'character_005', 'character_006'],
  seed: 91234, // テスト用。本番の秘密シードはサーバー側で生成する。
});
const result = match.resolveTurn({
  player: match.legalActions('player')[0],
  enemy: match.legalActions('enemy')[0],
});
if (result.pendingSwitch) {
  const { side, candidates } = result.pendingSwitch;
  // 実際の対戦では、そのプレイヤーから交代先入力を受け取って再開する。
  match.continueSwitch(side, candidates[0]);
}
const restored = adapter.replay(match.initial, match.history);
```

- 3体ずつの重複しない正式キャラクターIDで生成する。配列先頭が先発。ステータス・技・パッシブをリクエスト側から注入するAPIは設けない。未設定・使用可能技なし・不正なパッシブを持つ個体は拒否し、自動生成しない。
- eligibleCharacterIds()は検証に使える候補一覧。正式レンタルPTの定義や6体からの選出制限ではない。将来の部屋層で、サーバーが管理する固定6体から3体を選んだことを検証してからcreateBattleへ渡す。
- 共通のlegalActions/checkActionに従い、move・switch・合法な強制skipだけを受け付ける。任意waitや不正な追加フィールドは拒否する。両者が揃わない入力、不正な技・交代では状態と乱数を進めない。
- manualSwitches=trueで、続きの交代先を受け取るまで止まる。勝敗・EN費用・発動条件・行動順は既存エンジンが確定する。
- seededRandomは既存シード対戦同様に、random注入で既存の乱数判定を再現する。未指定シードは拒否し、0も許可する。Math.randomへの偶発的な依存はエラーにする。ダメージ乱数・通常急所などは追加しない。
- dataVersionは正式CSVの内容、engineVersionはロードした既存スクリプトとアダプター、rulesetVersionは両者をまとめたSHA-256。CSVまたは計算コードが変われば別ルールセットとなる。データ取得失敗時のMHBへのフォールバックはない。
- 初期条件、秘密シード、ルールセット識別子、受理したターン入力と交代再開入力を履歴として保持する。無効な入力は受理履歴へ追加しない。
- 戦闘ごとに正規化済みデータを複製し、別対戦やCSV正本を変えない。対戦途中にCSVを読み直さず、ロード時点の版を使う。

### 状態保存と公開の境界

battleはMap・相互参照・関数・交代待ちのgenerator継続を含む。JSON.stringifyだけでは永続化・復元できない。現段階の復旧手段は「同じルールセットを保持し、初期条件と受理済み入力履歴を先頭から再実行」。プロセス再起動後の永続ストレージ、原子的な履歴保存、署名・改ざん検知は未実装。

match.battle、initial、history、randomState、resolveTurnの生イベントはサーバー専用。隠された編成・能力・パッシブ・予約行動・乱数などを含み得るため、そのまま相手へ送信しない。go-ui.jsのcaptureFrameも描画用の内部状態であり、そのまま配信しない。今回のAPIはHTTP／WebSocket公開口ではない。

## 通信仕様案（未実装）

### 部屋と参加

サーバー管理のroomIdと合言葉で2人だけが入室し、接続ごとにサーバーが座席を割り当てる。メッセージ中のside指定を信用しない。状態案はwaiting → preview → selection → battle → finished。部屋の有効期限、合言葉の長さ・保管・総当たり対策、観戦可否、再入室トークン方式は未確定。アカウントやランキングは対象外。

### 固定レンタル・6体見せ合い・3体選出

固定レンタル6体の正式な組み合わせと管理ファイルは今後決定する。キャラクターの技・性能はサーバーの正式CSVから取得する。6体の見せ合いでは許可された情報だけを公開し、双方が3体と先発を確定するまで相手の選出や入力を秘匿する。確定後はその版を試合終了まで固定する。重複編成の可否（同種を6体内に複数置くか）、見せ合いで公開する技・パッシブ範囲、選出順の公開範囲は未確定。現アダプターの同じ対戦内3体のID重複は禁止。

### 行動の秘匿と同期

接続確立後のメッセージ案はbattleId・phase・turn・revision・requestIdと最小限の入力ID。双方の行動はサーバーで非公開に受け付け、揃ってからresolveTurnへ渡す。受信済みの表示だけを返し、相手の入力内容や入力で変わる評価は漏らさない。重複requestIdと古いturn/revisionの拒否、片方確定後の変更可否、入力の原子的受付は今後の部屋層で実装する。

交代選択待ちでは該当プレイヤーへ許可された候補だけを送り、continueSwitchで再開する。双方同時戦闘不能時はエンジンが順に選択待ちを返しても、一方の補充選択を他方の決定前に公開しない。両者確定を待つ入力バッファと配信タイミングを別途実装する。

演出の遅速やGIF再生はローカル表示に限定し、戦闘計算や入力期限に影響させない。初期は確認応答とrevisionで表示の追従を管理する案とし、演出中の次入力許可は未確定。

### サーバーの判定権限

所属・レンタルPT・選出・先発・合法行動・EN・技／パッシブ・行動順・乱数・命中・相性・ダメージ・状態異常・交代・勝敗はすべてサーバーで判定する。クライアントは行動IDを送信し、HP・ダメージ・能力値・判定結果を申告して確定させない。両者をserverのplayer/enemy席へ固定し、受信側の画面上の「自分／相手」へ変換する。

乱数シードや状態は相手へ送信しない。LCGは再現検証用で暗号学的な秘匿を保証するものではない。将来の不正対策要件に応じ、注入する乱数生成器を再検討する。外部通信はTLSを前提とするが、本工程では接続処理を実装していない。

### 公開状態と再接続

受信者別の公開状態を構築する専用層が必要。相手の未確定行動・未登場の選出3体・秘密シード・内部数値を含むbattle全体は配信しない。既存UIの相手HP実数非表示なども維持する。公開するHPの比率精度、EN、技使用履歴、能力評価ランク、ログの具体的な公開範囲は今後確定する。

切断を即敗北にはせず、同一座席への再接続と最新公開状態の再送に対応する方向で検討する。ただし、対戦を一時停止するか、受付済み両者の行動は処理するか、猶予・入力制限時間・時間切れの勝敗・双方切断の扱いは未確定。独断で待機・回避・降参に変換しない。プロセス障害時は保存済み入力履歴による復元が必要。

## 現在のCSV読込結果と既存診断

今回確認した正本の行数：character 74、passive 64、passive_type 40、form 10、skill 201、animation 30、effect 95、battle_effect 40、power_rule 17、element 9、element_effectiveness 81、species 10。予約行を含む行数であり、有効キャラクター数や実装済み技数とは異なる。アダプターで編成可能と判定したキャラクターは44体で、正式レンタル選定を意味しない。

既存診断154件：ID未設定10、予約行127、項目未設定14、参照先未設定1、画像欠落1、数値異常1。character_064はpassive_064の参照未設定と画像欠落、skill_102は威力0の診断。未完成データや予約行を自動補完せず、今回変更しない。対戦対象外の既存診断は保持し、使用編成に関係する問題を拒否する。ID重複・不完全な属性相性表・種別マスタ不正・必須列欠落は明示エラー。

## 検証と次工程

```powershell
node --test test/online-battle-adapter.test.mjs
node --test --test-skip-pattern="1,024 seeded battles|GO AI seeded tournaments" test/battle.test.mjs test/online-battle-adapter.test.mjs
```

独立したVM同士のイベント・戦闘状態・乱数消費一致、正式UIのcreateMatch（manual）経路との一致、通常交代、戦闘不能補充待ちからの再開と履歴リプレイ、同速時のシード乱数、無効入力で非進行、対戦間データ分離、CSV非変更、欠損時の明示エラーを検証する。描画を変えていないためブラウザ操作テストと全自動テスト・多数対戦は今回実施しない。

次工程は固定レンタル6体のデータ定義と選出契約、受信者別の公開状態・メッセージ形式の確定。続いて部屋と非公開入力受付、2クライアント接続、切断復帰を順に実装する。本工程の結果だけでオンライン対戦が可能になったとは扱わない。

今回の結果：関連回帰146件成功（既存133＋新規13）、失敗0。選出人数の入力制約の最終調整後、新規13件も成功。テスト結果ログは.cache/online-adapter-regression.log／.cache/online-adapter-final.log。全テスト・多数対戦・実ブラウザ操作は未実施。

## 第2工程：合言葉ルーム（2026-11-29）

### 実装範囲

`server/room-server.mjs`を別プロセスのWebSocketサーバーとして追加。依存は[ws公式プロジェクト](https://github.com/websockets/ws)の8.23.1だけで、server/package.jsonとpnpm-lock.yamlで固定する。ブラウザは標準WebSocketを使用し、フロント側へライブラリを追加しない。

タイトルへ「通信対戦」リンクを1つ追加し、独立ページonline.htmlへ移動する。既存のstyles.cssの色・フォント・ボタンを再利用し、追加の画面調整はonline-room.cssに限定する。既存オフライン対戦、正式CSV、AI、戦闘計算は変更しない。第1工程のbattle-adapter.mjsもそのまま保持し、将来部屋から対戦へ移行するときに呼ぶ。今回は対戦セッションを作らず、戦闘入力も受信しない。

### ローカル起動

Node.js 22以降を使用する。初回は次でサーバー用依存だけを導入する（ゲームのルートへ依存を入れない）。

```powershell
pnpm --dir server install --frozen-lockfile --ignore-scripts --no-optional
# npmを使う場合も、固定依存を次で導入できる。正式ロックはpnpm-lock.yaml。
# npm install --prefix server --ignore-scripts --omit=optional
```

既存の静的HTTPサーバーをポート8000で起動する（READMEの手順）。別のターミナルで、リポジトリ直下から通信サーバーを起動する。

```powershell
node server/room-server.mjs
```

既定では127.0.0.1:8787で待機し、ws://127.0.0.1:8787/wsを提供する。EdgeとChromeなど2つのブラウザでhttp://127.0.0.1:8000/を開き、「通信対戦」へ進む。一方が「部屋を作る」、他方が表示された合言葉を入力して「参加する」。自分／相手の参加中・入室待ち、相手の入退室・切断をリアルタイム表示する。「部屋を退出」で明示的に離脱できる。タイトルへ戻る・ページを閉じる場合もWebSocketを閉じる。

環境にnpm/pnpmのコマンドがない場合、Node.jsのパッケージ管理ツールを別途用意する必要がある。この開発環境では既存ランタイム付属のpnpm 11.25.0で導入済み。サーバー起動自体は上記nodeコマンドだけでよい。テスト用ブラウザサーバーは終了時に停止するため、利用時には別途起動する。

### サーバー管理・プロトコル

- ルームはサーバー内Mapで管理。推測困難なcrypto.randomBytes由来の16文字（80bit）の合言葉を発行する。I・O・0・1を避け、画面は4文字ごとに区切る。入力は大文字小文字・区切りを正規化する。
- 1ルーム最大2人。host/guestはサーバーで割り当てる席であり、クライアント指定のside・roomId・人数を信用しない。1接続が複数ルームへ所属することも禁止する。3人目・未知の部屋・不正な合言葉を拒否する。
- 現段階にホスト専用権限はない。ホストが退出してもゲストが残れば部屋と合言葉は維持し、新規参加者が空いている席を使う。残存者の席を勝手に変えない。両者が退出・切断したらルームを削除する。
- 入力はprotocol 1のcreate／join／leaveだけ。メッセージ例：`{"type":"join","requestId":"r2","code":"16文字の合言葉"}`。型・長さ・未知フィールドを検査する。JSON以外、バイナリ、未実装の戦闘コマンドは拒否する。
- サーバーはconnected、room、left、errorを返信する。roomには自室ID・合言葉・自席・host/guestの在室boolean・入退室イベントだけを含め、他ルームへ送らない。ルーム一覧や合言葉一覧を取得するAPIは設けない。
- requestIdを接続ごとに直近64件記憶して重複を拒否する。これは将来の戦闘ターンの入力確定・再送処理を実装したものではない。
- 切断時は同じ退室処理で所属を更新し、残る相手へ通知。30秒間隔のping/pongで無応答を検知し、最大おおむね60秒で切断として整理する。通常のcloseは直ちに処理する。
- 接続ID、席、ルームを分けて管理する。将来の再接続トークン・席予約・対戦再開は未実装。今は切断すると席を離れ、再参加は新しい接続として扱う。サーバープロセス再起動で部屋は消える。
- ペイロード4096byte、未送信バッファ65536byte、1接続30メッセージ／10秒、既定100接続・100ルームの制限を設ける。圧縮は無効。上限超過や不正入力で他のルームを巻き込まない。これらは通信資源の設定であり戦闘性能値ではない。
- Originとパス/wsをupgrade時に確認。既定の許可Originはhttp://127.0.0.1:8000とhttp://localhost:8000だけ。Originなしも拒否する。Originは認証そのものではないため、公開運用でのIP単位制限等は別途必要。
- /healthは稼働状態とプロトコル番号だけを返し、部屋・合言葉・個人情報は含めない。合言葉は通常ログに出力しない。

### GitHub Pages・HTTPS/WSS

GitHub Pagesでの既存ゲーム公開を維持する。通信サーバーはPagesでは動かさず、別プロセス／別ホストで将来提供する。online.htmlはHTTPSの画面ではwss://以外を拒否し、公開サイトで接続先が未設定なら設定案内を表示する。公開先の契約・証明書取得・デプロイは今回行わない。

将来はTLS対応のリバースプロキシ等でWSSを終端し、/wsのupgradeとping/pongを通す。接続先はルーム画面の「接続先の設定」に入力でき、公開サーバーをコードへ固定していない。クライアントの合言葉をURLクエリやlocalStorageへ保存しない。

設定例（まだ公開作業を行う指示ではない）：

```powershell
$env:GO_ALLOWED_ORIGINS='http://127.0.0.1:8000,http://localhost:8000,https://b16e17f18.github.io'
$env:HOST='127.0.0.1' # リバースプロキシから接続する構成の例
$env:PORT='8787'
node server/room-server.mjs
```

Originに/GENE-ORDER等のパスや末尾スラッシュは含めない。ワイルドカード許可はしない。LANで別端末から確認する場合の待受IP・ファイアウォール・許可Originは別途設定が必要。今回の完了確認は同一PC上のEdgeとChrome。

### 検証

```powershell
node --test test/online-room.test.mjs
node tools/check-online-rooms.cjs
```

WebSocketの自動テスト11件成功：作成、双方の参加通知、3人目拒否、不正・未知の合言葉、明示退出、切断、空部屋削除、席再利用、別ルーム隔離、重複要求、不正JSON／型／バイナリ、Origin・パス、サイズ・頻度制限、heartbeat、秘密情報を含まないhealth。

実ブラウザ検証はEdgeホスト＋Chromeゲストで同じルームへ同時接続。タイトルからの遷移、双方の状態通知、3人目・未知の合言葉拒否、退出・切断通知、390px幅の操作と横はみ出しなし、接続エラー表示を確認。既存のオフライン手動戦闘も2ターン目まで進行した。証跡は.cache/online-rooms/。公開WSS接続、本番負荷、全自動テスト・多数対戦は未実施。

### 残課題

固定レンタル6体・3体選出、戦闘入力秘匿と結果同期、受信者別公開状態、再接続トークン・期限・永続化は次工程。合言葉ルームの作成・参加までで、まだオンライン対戦は開始できない。ランダムマッチング、育成、アカウント、ランキングは追加しない。

第2工程の関連回帰は225件成功、失敗0。対象は新規ルーム11件、第1工程アダプター13件、既存の戦闘・データ読込テスト。全体テストや多数対戦を実施済みとは扱わない。main上の変更を未コミットで保持し、コミット・Push・デプロイは行っていない。

## 第3工程：編成・準備完了・初期戦闘同期

### 今回の編成条件と範囲

第1工程アダプターと既存3vs3を基準に、今回は**使用可能な固定性能のジーンから直接3体を編成し、先発を1体選ぶ**。固定レンタル6体の正式な組み合わせは未指定のため、自動生成や勝手な割り当ては行わない。当初案の「固定6体見せ合いから3体選出」はまだ実装していない。人数について変更する場合は、UIだけでなくサーバーと第1工程の検証条件を同時に変更する必要がある。

技・能力値・個別パッシブは正式CSVをそのまま使い、クライアントに編集させない。既存編成画面のカード・選択／解除・「先発にする」操作とCSSを流用した。準備画面は自分の編成だけを表示し、相手の選出3体や先発を表示しない。

今回の対象は戦闘初期状態の生成・同期まで。技・回避・交代・ターン処理・勝敗の通信同期は実装しない。通信画面にはgeneOrderBattleを読み込まず、受信した表示用データのみ描画する。

### 編成から開始まで

1. 入室時、サーバーが固定マスタから使用可能キャラクターのカタログ（ID・名称・属性・スロット・PNG画像）を自分へ送る。カタログは候補一覧であり、相手が実際に選んだPTではない。
2. ブラウザが自分の公開側から正式12CSVをcache:no-storeで読み、online-data.mjsで第1工程と同じバイト列・順序のSHA-256を計算する。サーバーのハッシュをそのまま送り返すだけの確認にはしない。
3. カードの選択／解除、先発ボタンでteamメッセージを送る。途中編成は0～3体まで保存できる。先発を外すと残存メンバーの先頭を先発にする。
4. サーバーはID重複・不正ID・使用不可個体・先発の所属・CSV版を確認し、編成をその接続の座席に保存する。相手へは準備状態だけを通知し、編成内容は返さない。編成や先発の変更を受理した場合、自分の準備完了を解除する。
5. 3体が揃うと準備完了が可能。片方だけでは開始せず、開始前は取消可能。相手の退出・切断時は残存者も準備解除する。現在の自分の編成は保持する。
6. 双方の準備完了とCSV一致を確認し、サーバーがpreparing→startingへ一度だけ遷移する。cryptoで秘密シードと一意のbattle_idを作り、先発を先頭にした編成でアダプターのcreateBattleを1回だけ呼ぶ。
7. 共通エンジンが登場時パッシブ・初期EN・能力変化・フィールドを処理した後、host/playerとguest/enemyそれぞれの初期投影を生成する。サーバーが対戦セッションを保持し、双方へbattle_initialを送ってbattleへ遷移する。
8. クライアントは既存index.htmlの戦闘テンプレートを描画専用として複製し、自分をplayer位置・相手をenemy位置へ配置する。同じbattle_idの再受信は再描画しない。すべての行動ボタンを無効化し、退出だけを許可する。

### メッセージと状態

| 入力 | 受け付ける追加フィールド | 処理 |
|---|---|---|
| team | team: ID配列、lead: IDまたは途中未編成時null、dataVersion | 自分の途中編成を検証・保存、自分のready解除 |
| ready | ready: boolean、dataVersion | 自分の準備完了／取消。trueは3体が必須 |

type・requestIdは第2工程と共通。skill_id・hp・stats・roomId・side等の任意フィールドを付けて性能や席を変更する入力は拒否する。編成の各要素にオブジェクトを入れることも不可。dataVersion不一致はDATA_MISMATCH、不正編成はINVALID_TEAM、開始後の準備変更はBATTLE_STARTED。戦闘行動のコマンドは引き続きINVALID_MESSAGEとして拒否する。

room通知は自分のownTeamと両者のready boolean、phaseだけを追加し、相手の選択内容を含めない。catalogは入室した本人へ送る。battle_initialはその部屋の2接続だけに個別送信し、一意のbattle_id・dataVersion・受信者別stateを持つ。他ルーム、health、通常ログへ初期状態や秘密シードを出さない。

開始後の退出・切断はroomをendedとして新規参加や再開始を拒否し、残る画面に停止を表示する。この工程では勝敗を付けず、再接続・再開も行わない。残存者も退出してから新しい部屋を作る。空ルーム削除は第2工程どおり。

### 受信者別の初期状態と秘匿

server/battle-adapter.mjsへvalidateTeam、lobbyCatalog、initialViewを追加した。初期投影は共通エンジンのbattleAppearance・currentElements・statValue・battlePassive・fieldEffectsForSideと、既存のgoStatRankを利用する。ダメージや能力補正を通信専用に再実装していない。

| 情報 | 自分宛 | 相手宛 |
|---|---|---|
| 実際の控え3体・先発指定 | 自分の3体だけ送る | 控えと先発指定は送らない。場に出た1体だけ公開 |
| 現在／最大HP、現在／最大EN | 送る | 実数フィールドを送らない |
| HPゲージ | 送る | 整数%（切上げ）のみ。現在UI同様、実数表示なし |
| ENゲージ | 7個の点灯状態 | 既存表示同様、7個の点灯状態のみ。実数プロパティ・分母表示なし |
| 内部能力値・能力ランク・技・パッシブ詳細 | 自分の表示に必要なもの | 送らない。現在能力に基づく評価ランクの文字・色だけ送る |
| 属性・外見・状態異常・場の効果 | 送る | 場に出た相手の現在情報のみ送る |
| RNGシード／状態、受理履歴、battle全体、未公開行動 | 送らない | 送らない |

ENゲージの点灯は既存UIでも確認できる情報であり、EN量を完全秘匿する設計ではない。能力値を変更する登場時パッシブも共通エンジンの結果だけを投影する。投影は状態や乱数を変えず、登場時効果を再発動しない。

GIFは戦闘用候補を共通画像ヘルパーで選び、通常のカタログはPNG。フォルム・属性連動画像・へんしんは既存battleAppearanceに従う。画像やCSVを書き換えず、画像パスはサーバー側の正式定義から生成する。

### バージョンと公開準備

ブラウザとサーバーは同じリビジョンの正式CSVを使用する。ハッシュはBOM・改行を含むバイト単位なので、内容が似ていても改行コード等が違えば不一致になる。CSV変更後はサーバーを再起動し、ブラウザも読み直す。試合途中の正本差し替えはしない。HTTPS／WSSの設定は第2工程どおりで、外部公開は行わない。

版一致はクライアントの動作を暗号学的に証明するものではない。改造クライアントが同じハッシュを申告しても、サーバーがIDから性能を復元し、申告された能力値を受理しないことが判定の基盤になる。

### 検証・変更ファイル

- server/battle-adapter.mjs：編成検証・カタログ・初期投影・戦闘画像解決（既存戦闘コードは変更しない）
- server/room-server.mjs：非公開編成、準備状態、版照合、一度限りの開始と個別配信
- online.html／online-room.js／online-room.css：既存カード操作の編成・先発・準備画面
- online-data.mjs：公開側の実CSVバイトからの独立ハッシュ計算
- online-battle-view.mjs：既存テンプレートを使う読み取り専用初期画面。回避・入替・相性等は無効化
- test/online-room.test.mjs／tools/check-online-rooms.cjs：サーバーと2ブラウザの検証を追加
- README.md／本書：起動方法と実装範囲を更新

実WebSocketのルーム／準備／初期同期テスト20件が成功。内容は第2工程11件に加え、独立・非公開編成、不正ID／技／数値入力の拒否、片方のみ準備、取消と編集解除、双方準備で開始、重複防止、初期状態の整合性、登場時効果1回、個人情報の投影、他ルーム隔離、CSV版不一致、開始前の切断、別ルームでの一意ID、属性連動画像、投影非破壊。

Edgeホスト（390px）とChromeゲスト（PC幅）で3体編成・先発変更・準備取消・先発変更時の解除・双方準備後の自動遷移を確認。自分と相手の表示位置、相手HP実数非表示、全行動ボタン無効、ブラウザに戦闘エンジンが存在しないことを確認した。第2工程の接続・通知検証と既存オフライン手動戦闘2ターン目の確認も維持。スクリーンショットとログは.cache/online-rooms/と.cache/online-preparation-browser.log。

### 第4工程へ進む前の残件

固定レンタル6体と選出条件を必要に応じて正式決定する。次はターン番号・revisionに結び付けた非公開行動受付、受信者別イベント／状態更新、技・回避・交代・補充・勝敗の同期を設計・実装する必要がある。本工程ではこれらを追加しない。再接続、入力期限、勝敗の通信、レート、大規模対戦、本番公開も対象外。

第3工程の最終関連回帰：234件成功、失敗0（既存戦闘・データ、第1工程アダプター、第2／第3工程ルームテスト）。最終表示調整後もEdge／Chrome検証成功。全自動テスト・大規模対戦・外部公開は未実施。main上で第2工程の変更と一緒に未コミットで保持し、コミット・Pushは行わない。

## 第4工程：行動・ターン・補充・勝敗の通信同期

### 現在の対応範囲

直接3体を編成する対人戦を、双方準備完了から勝敗までプレイできる。通信戦闘の判定は既存geneOrderBattleのみが行う。battle-core.js、passive.js、battle-ai.js、app.js、正式CSV・画像・オフラインUIの戦闘処理は変更しない。固定6体からの選出、再接続、時間制限、観戦、ランキング、ランダムマッチング、本番公開は追加しない。

### サーバーの状態管理と入力

server/battle-flow.mjsが通信上の状態だけを管理し、戦闘ルールはserver/battle-adapter.mjsを通してcreateBattle／resolveTurn／continueSwitchへ委譲する。

| 通信状態 | 受け付ける入力 | 次へ進む条件 |
|---|---|---|
| playback | battle_ack | 2人の演出完了が揃う |
| choice | action | 2人の合法行動が確定する |
| replacement | replace | サーバー指定の側が合法な候補を選ぶ |
| finished | 退出 | 勝敗確定後は追加行動を拒否 |
| aborted | 退出 | 未決着で切断・内部エラー等により安全停止 |

- 入力は接続の座席から自分側へ割り当て、クライアント指定のsideは受け付けない。battle_id・turn・revisionを確認し、別の対戦、過去／未来ターン、古いrevisionの入力を拒否する。
- actionは既存形式のmove（moveId）、switch（index）、合法行動がない場合だけの強制skip。任意wait、HP・ダメージ・EN等の申告は拒否する。回避は共通skill_000を選ぶ通常の技入力として扱う。
- EN・技構成・予約技・交代制限・生存候補は、既存checkAction／legalActionsで検証する。麻痺・睡眠等による実行直前の判定や、先行EN妨害による発動時の不足は既存エンジンが処理する。
- 自分の行動確定後は変更不可。相手には自分が確定したかどうかのbooleanだけを通知する。2人分が揃うまでは戦闘状態・ターン・乱数を進めず、同じターンのresolveTurnは1回だけ呼ぶ。
- 第2工程のrequestId重複拒否に加え、戦闘ID・turn・revision・確定済みフラグで古い再送の二重実行を防ぐ。requestIdを変えても確定済み行動の変更はできない。
- 初期状態にもrevision=0の演出完了確認を設ける。演出終了の速いクライアントだけで次ターンへ進めない。待ち時間による自動行動、敗北、引き分けは導入しない。

例（requestIdは各入力共通）：

```json
{"type":"action","requestId":"r10","battle_id":"対戦ID","turn":1,"revision":0,"action":{"type":"move","moveId":"skill_007"}}
{"type":"battle_ack","requestId":"r11","battle_id":"対戦ID","revision":1}
{"type":"replace","requestId":"r12","battle_id":"対戦ID","turn":1,"revision":2,"index":1}
```

battle_updateのturnは処理したターン、state.turnと次のbattle_prompt.turnはエンジンの現在ターン。入力は必ず最新promptのturn/revisionへ対応させる。補充待ちでは同じturn内でもrevisionを進め、前の選択の再送を拒否する。

### 結果配信と情報保護

resolveTurnのcaptureFrameを使い、イベント発生時点の状態をサーバーで受信者別に複製する。サーバーが送るのは、その受信者用の表示データと操作候補だけ。生のbattle、raw events、両視点をまとめたframes、乱数、履歴、マスタMapを配信しない。

server/public-event.mjsは表示用のメッセージだけを整える。ダメージ・補正・状態異常の計算は持たない。技使用と実際の行動順、能力ランク変化、状態異常、継続効果、フィールド、パッシブ、へんしん、フォルム、交代、戦闘不能等を安全なログへ投影する。技の発動前に確定行動や技名を相手へ送らず、実際に実行したイベントから技名・演出を公開する。

相手のHP実数、EN実数、内部能力値、回避率、回復力、控えの詳細、秘密シードは送らない。相手HPは整数%のゲージ、ENは既存どおり7区画の点灯状態だけを送るため、ENを完全秘匿する方式ではない。ログからも相手のダメージ量・回復量・消費EN等の実数を除外する。自分のHP・EN・技・能力値は自分の操作に必要な情報として自分だけへ送る。へんしんでコピーした技・能力は、その時点の自分の性能として表示する。

属性相性の×表示はサーバーの共通moveWeaknessMultiplierを参照する。基本相性表は公開CSVの81組をそのまま表示し、クライアントで戦闘用の相性計算を別実装しない。画像はbattleAppearance／currentElementsから解決し、コペンの真の姿、クアンタムの属性画像、へんしんを反映する。

### 補充・特殊交代

pendingSwitchが返ったら、まずそこまでの確定イベントを両者へ演出する。両者のACK後、必要な本人へだけ合法な候補（自分の控えの名前・index・HP）を送る。他方には候補も選択indexも送らない。

continueSwitchがさらに次の選択待ちを返す場合、その継続イベントをサーバー内で保留する。必要な続行選択がすべて揃ってからまとめて配信するため、双方同時戦闘不能時に先に選ばれた後続が、もう一方の決定前に漏れない。通常交代、攻撃後交代、パワーリレー、テールパージ等も同じエンジンの継続処理に従い、自然回復・補充登場パッシブ・フィールドを二重に実行しない。

### クライアントと演出

online-battle-view.mjsは受信した状態を描画し、入力IDを送るだけ。ブラウザに戦闘エンジンや独自ダメージ計算をロードしない。技は既存同様の2段階カード（詳細→カード本体で確定、戻るあり）、回避・入替・強制スキップはサーバーが許可したときだけ選べる。相性表と自他の詳細は読み取り専用で、相手の詳細には実数を出さない。

技名を表示してから攻撃演出を開始する。CSV由来のアニメーション画像・フレーム情報を使用し、HP・EN・属性・画像・状態をイベント時点の順序で反映する。待機はコンポーネント内のTIMING定数へまとめ、GOの既存待機値を基準とする。演出Skipを維持し、チェック中はHPゲージのCSS待機も無効にする。演出中は入力を無効化し、最後にbattle_ackを送る。両者の演出速度が違っても、計算結果や乱数消費は変わらない。

実操作で確認した修正：戦闘テキストのレイヤーが選択ボタンを遮らないよう、演出中のみ表示する。スキップ時に最終HPの数値とゲージが一時的にずれないよう、ゲージ遷移もスキップする。

### 勝敗・退出・切断

既存エンジンのwinnerを自分視点のwin／lose／drawへ変換し、最終状態と結果を送る。終了後は新しい行動・補充を拒否し、「ルーム画面へ戻る（退出）」から戻れる。タイトルにも通常のルーム画面から戻れる。両者が退出したら部屋と対戦状態は削除する。

勝敗未確定で切断した場合は、入力待ちや演出を安全停止し、残った相手へ通知する。切断を独断で勝敗にしない。すでにエンジンが勝敗を確定した後の切断では、演出ACK待ちでもその勝敗を保持し、切断による中断で上書きしない。内部処理例外も当該試合だけを停止し、別ルームやサーバープロセスを巻き込まない。

本格的な再接続・復元や期限は未実装。片方がACK・行動・補充を送らない場合、現段階では相手を待つ。接続エラー用の待機はゲームの行動制限時間ではない。第4工程の送信バッファ上限は2MiB、戦闘中の入力は240メッセージ／10秒まで（ルーム編成中は従来30）。ゲーム性能値とは無関係の資源制限で、入力サイズ4096byteは維持する。

### 検証結果

最終実行結果：関連自動テスト250件成功、失敗0件。Edge＋Chromeの2クライアント検証は下記2戦を完走。演出速度差の検証は、両ブラウザの送受信記録から、遅い側のbattle_ack以前に次のchoiceが届かないことを確認した（検証中のタイミング依存アサーションを記録比較へ修正）。

関連テスト：`test/online-battle-flow.test.mjs`、`test/online-room.test.mjs`、`test/online-battle-adapter.test.mjs`と既存の`test/battle.test.mjs`・`test/data.test.mjs`。大規模対戦2ケースは除外する。第2・第3工程のルーム作成、準備、版確認、情報分離も回帰検証する。

```powershell
node --test --test-skip-pattern="1,024 seeded battles|GO AI seeded tournaments" test/online-battle-flow.test.mjs test/online-room.test.mjs test/online-battle-adapter.test.mjs test/battle.test.mjs test/data.test.mjs
node tools/check-online-battle.cjs
node tools/check-online-rooms.cjs
```

EdgeとChromeの実ブラウザを使い、正式CSVを変更せず、各自が編成・先発・準備・技カード・回避・交代・補充を操作して3対3を完走した。検証専用の選択スクリプトはtools/online-test-plan.cjsであり、本番AIには組み込まない。再現用シード44004の指定も検証ツール内だけで、本番サーバーは毎試合cryptoで生成する。

| シナリオ | 編成（ホスト／ゲスト） | 確定ターン | 結果 | 検証内容 |
|---|---|---:|---|---|
| 通常戦 | 003・016・043／002・009・008 | 11 | ホスト敗北・ゲスト勝利 | 通常技、回避、手動交代、補充、能力変化、演出速度差、勝敗一致 |
| 特殊効果戦 | 040・035・043／043・003・024 | 16 | ホスト敗北・ゲスト勝利 | 毒・睡眠・継続ダメージ、場、溜め、へんしん、コペンの真の姿、クアンタム雷等の画像、交代・補充 |

両画面でbattle_id・ターン・勝敗が一致し、受信した全イベントの相手視点から実数HP/EN等が除外されていることを確認。演出を遅くした側が完了するまで、速い側も次の入力へ進めないことを確認。技名の読了待ち後に実際の攻撃演出が始まること、PC／390px幅の表示、相手の詳細に数値が出ないこと、基本相性表9行、結果からの退出も確認した。

証跡：.cache/online-battle-browser.log、.cache/online-battles/、.cache/online-turn-regression.log、.cache/online-turn-lobby-browser.log。全テスト、本番負荷、外部WSS、スマートフォン実機は今回未実施。

### 変更ファイルと第5工程の残件

- 新規：server/battle-flow.mjs、server/public-event.mjs（通信制御と公開ログ）
- 更新：server/battle-adapter.mjs、server/room-server.mjs、server/package.json（共通エンジン接続、操作候補、結果投影）
- 更新：online-battle-view.mjs、online-room.js、online-room.css、online.html（入力、演出、状態詳細、相性、結果表示）
- 新規：test/online-battle-flow.test.mjs、tools/check-online-battle.cjs、tools/online-test-plan.cjs
- 更新：test/online-room.test.mjs、tools/check-online-rooms.cjs、README.md、本書

第5工程では、再接続用の本人確認・席予約、受理履歴の永続保存と同じルールセットでの再実行、ACK／選択待ちを含む復元を設計する必要がある。公開前にはクライアント／サーバーのビルド整合性、TLS/WSS・負荷・不正接続対策も検証する。未確定の時間切れ勝敗などはユーザー確認なしに決めない。今回は第4工程で止め、これらへ自動で着手しない。コミット・Pushも行わない。

## 第5-A工程：切断後の再接続と状態復元（2026-11-29）

本節を第4工程の「切断で即時停止」「再接続は未実装」という記述より優先する。戦闘計算・正式CSV・画像・AIは今回変更していない。作業開始時はmainの第2～第4工程が既にコミットされ、未コミット差分はなかった。作業再開時に増えていたCSV・素材・Excelのユーザー編集はそのまま保持する。

### 席と本人確認

入室した本人だけへresume_tokenを発行する。crypto由来32byte（256bit）、base64urlの43文字で、相手への通知・URL・通常ログには含めない。resumeには元のroomIdと本人用tokenを指定する。他ルーム・別サーバー・無効な資格は拒否する。合言葉では戦闘開始済みの席を取得できない。

一時切断では編成・戦闘オブジェクト・乱数状態・確定済み行動・ACK・交代継続generatorをメモリに保持する。同じタブのsessionStorageから資格情報を読み、通信復旧やページ再読み込みで自動復帰する。別タブや別ブラウザへの移行、タブを閉じて保存情報を失った場合の復旧は対象外。

猶予はサーバーの切断検出から60秒。DEFAULT_RECONNECT_GRACE_MSとcreateRoomServer({reconnectGraceMs})で管理し、起動時はGO_RECONNECT_GRACE_MS環境変数でも変更できる。再試行では期限を延長しない。半開き接続の検出は既存ping/pongに従う。

復帰時は旧接続を失効させ、旧接続のcloseや操作が復帰後の席に影響しないようにする。置換されたブラウザは自動再奪取を行わない。退出・期限切れ・部屋終了・サーバー停止でトークンを無効化する。勝敗画面表示中はルームが存続していれば確定結果を復元できる。

### フェーズと表示の復元

| 通知 | 用途 |
|---|---|
| resume_token | 本人だけへ資格情報・roomId・猶予設定を送信 |
| battle_connection | 接続状況・一時停止・サーバー側の期限を通知 |
| battle_restored | 本人向けstate・prompt・revision・paused・ackRequired・確定済みresultを復元 |

切断と接続の置換でrevisionを更新する。切断中はaction／replace／battle_ackを拒否し、復帰後も古いrevisionの入力を拒否する。本人の確定済み行動は保持し、相手には選択済みかどうかだけを公開する。両者切断時は片方だけ復帰しても進行しない。

復帰時は演出を再計算せず、最新の公開済み確定表示へ即時同期する。既存の受信者別公開フィルターを通した状態をBattleFlowに保持し、相手のHP・EN実数、控えの詳細、秘密シード、未公開行動は送らない。同時補充で一方の選択だけ内部的に進んでいても、未公開の交代先や継続イベントは復元へ含めない。現在必要な本人の候補だけをpromptで戻し、全選択後に従来どおり公開する。

演出途中の切断では古い演出を取り消す。受理済みACKは保持し、未受理の本人だけが新revisionでACKする。再接続でcreateBattle／resolveTurn／自然回復／登場時パッシブを再実行しない。過去ログ全文や途中演出の再生位置は復元しない。描画生成中に届く通知はキューに保持し、破棄した画面が後から状態を上書き・ACKしないようにする。

戦闘画面内へ切断・再接続中・復帰を表示する。通信断中の戦闘入力を無効化し、演出Skipは維持する。

### 猶予終了と制約

猶予終了では既存の安全停止へ移り、切断負け・引き分けを独断で新設しない。確定済み勝敗は保持する。両者不在なら席と部屋を削除する。明示的な退出は一時切断と区別し、従来どおり終了する。開始前の切断時の準備解除も維持する。

状態はプロセスメモリだけに保持する。サーバー再起動後の復元、アカウント、外部公開、持ち時間・レート・育成データ利用は対象外。外部公開時のWSS等の検証は別工程。

### 検証

新規test/online-reconnect.test.mjsは17件。選択前・片方確定後・双方切断・演出ACK・特殊交代・KO補充・同時補充の秘匿・無効資格・旧接続・旧revision・期限終了・双方不在の清掃・確定勝敗・別サーバーでの資格失効を検証する。期限テストは70msへ短縮し、既定値60,000msは別に確認する。状態と乱数の保持、既存入力履歴の再実行結果との一致も確認する。

前回検証：関連267件成功、失敗0件。Edge＋Chromeの実ブラウザでは、再接続を挟んだ通常3対3は11ターン、特殊効果戦は16ターンで双方の勝敗が一致した（検証専用シード44004）。選択前の再読み込み、片方確定後、演出途中、交代／補充待ち、双方切断、状態異常中、勝敗画面から復帰した。コペンの真の姿、クアンタム属性画像、へんしん・状態異常・継続ダメージ・場・溜めを維持した。390px幅とPC幅、既存ルーム操作、オフライン手動対戦のターン2進行も確認済み。

再開後のユーザー編集CSVでの再確認：267件中266件成功・1件失敗。再接続の新規17件はすべて成功。失敗はtest/data.test.mjsのアニメーションシート寸法検査で、追加されたasset/battle-animation/magic_sound02_custom.pngの実幅1447pxと、data/animation.csvの幅207×列数8＝1656pxが不一致だった。前回成功後に増えたユーザー編集であり、今回の再接続実装では画像・CSV・当該テストを変更していない。意図する列数または画像寸法の確認が残る。全テスト・大量対戦・スマートフォン実機・外部回線は今回未実施。

```powershell
node --test --test-skip-pattern="1,024 seeded battles|GO AI seeded tournaments" test/online-reconnect.test.mjs test/online-battle-flow.test.mjs test/online-room.test.mjs test/online-battle-adapter.test.mjs test/battle.test.mjs test/data.test.mjs
$env:GO_CHECK_RECONNECT='1'
node tools/check-online-battle.cjs
node tools/check-online-rooms.cjs
```

証跡：.cache/reconnect-regression.log、.cache/reconnect-current-regression.log、.cache/reconnect-browser.log、.cache/reconnect-offline-browser.log、.cache/online-battles/。ブラウザ検証ツールもトークンを記録しない。

変更ファイル：server/room-server.mjs、server/battle-flow.mjs、server/package.json、online-room.js、online-battle-view.mjs、online.html、test/online-room.test.mjs、新規test/online-reconnect.test.mjs、tools/check-online-battle.cjs、tools/check-online-rooms.cjs、README.md、本書。main上の未コミット状態で保持し、コミット・Push・マージは行わない。

再開後の実ブラウザ再確認も成功：現在のユーザー編集データを使い、Edge＋Chromeで再接続を挟んだ通常戦11ターン・特殊効果戦16ターンが完走し、双方の勝敗が一致した（.cache/reconnect-current-browser.log）。素材寸法検査の1件は別途残っており、「現在の全検査が成功」とは扱わない。構文検査・git diff --checkは成功、ステージ済み差分はなく、既存戦闘エンジン・AI・アダプター本体は変更していない。

## 第5-B工程：不正入力・通信遅延・期限管理（2026-11-29）

第5-A工程を維持し、通信層だけを補強した。開始時はmainがリモートと一致し、未コミット差分はなかった。途中でユーザーがアニメーション素材・CSVを更新していたため、その編集を保持した。CSV・性能値・戦闘計算・画像・AIには今回の変更を加えていない。

### 実装内容

- 技・EN・交代候補の判定は既存checkActionを使用する。通信層ではbattle_id・turn・revision・indexの型と範囲、操作の許可フィールドを検証する。プレイヤーの陣営は接続の席から決定し、クライアント指定のside／playerId等は拒否する。
- 確定行動、ターン、フェーズ、両者のACK、接続失効・再接続revisionは既存BattleFlowを再利用する。同じrequestIdを64件後に追い出して再受理する方式を廃止し、接続ごとに上限まで保持する。上限到達時は接続を閉じ、履歴を無制限に増やさない。
- 不正なデータ版では準備状態を変更せず、送信者へDATA_MISMATCHだけを返す。相手への不要な準備通知も行わない。
- 通常の検証エラーは固定のエラーコードだけを返す。想定外例外のmessageや内部情報を転送せずSERVER_ERRORへ置き換える。エンジン呼び出し中の内部例外も安全停止と資源解放へ接続し、別ルームへ波及させない。
- 再接続期限は既定60秒。タイマーの実行が遅れていても、復帰受付時のサーバー時計が期限以上なら拒否する。59,999msでは復帰、60,000msちょうどでは中止となる。勝敗を新設しない。既に確定した結果は維持する。
- 中止済み対戦の重い戦闘セッションを直ちに解放し、退出用のルームだけ残す。勝敗確定・中止済みルームは5分後にroom_expiredを通知して削除する。確定済み結果がある場合は通知にも結果を含める。画面はルーム画面へ戻り、手動退出も可能。タイマーは二重登録せず、削除・サーバー停止時に解除する。

### 通信制限

数値はserver/room-server.mjsのDEFAULT_LIMITSへ一元化し、createRoomServer({limits:{...}})で設定できる。これは戦闘性能値ではなく通信資源の制限。

| 項目 | 既定値 |
|---|---|
| 再接続猶予 | 60秒（既存設定を維持） |
| 入力サイズ | 4096byte |
| 出力バッファ | 2MiBを超える接続を切断 |
| 接続ごとの受信数 | 編成等30件／10秒、戦闘中240件／10秒 |
| 不正形式の連続送信 | 同じ10秒窓で8件に到達した接続を切断 |
| requestId保持上限 | 接続ごと4096件、超過時に切断 |
| 同一接続元の同時接続 | 20接続 |
| 同一接続元の接続試行 | 30件／10秒 |
| 合言葉・無効トークンの失敗 | 同一接続元で10件／60秒。その後の試行はRATE_LIMIT |
| 接続元の追跡上限 | 1024件、期限経過分を遅延削除 |
| 終了済みルーム保持 | 5分 |

全体の最大接続100・最大ルーム100、Origin明示許可リストは維持する。接続元はソケットのremoteAddressを使い、未検証のX-Forwarded-For等を信用しない。失敗数と接続試行数は接続を張り直しても引き継ぐ。既知の有効な本人用トークンは、同じNAT内の他者の失敗による認証停止だけを回避でき、既存席への正当な復帰を妨げない。メッセージ・接続数制限は引き続き適用する。

Originはブラウザからの不正利用を減らすための検査で、アカウント認証の代替ではない。外部公開時のTLS/WSS・リバースプロキシの信頼範囲・分散攻撃対策・負荷検証は別途必要。トークンをURL・通常ログへ記録しない既存方式を維持した。

### 放置ルームの有効期限案（未採用）

準備中ルームは最後の編成・参加操作から30分で警告後に閉じる案がある。ping/pongだけで期限を更新しない方式が適切。進行中対戦の無入力終了は双方への通知・中止扱い・再接続との優先順位をユーザー確認してから決める。今回は通常の技選択・3体選出・ACK待ちに持ち時間を導入しておらず、行動・勝敗を時間で自動確定しない。既存の最大ルーム数で資源量を制限する。

### 検証

新規test/online-security.test.mjsは24件。実WebSocketと注入可能なサーバー時計で、不正・未習得・EN不足の技、交代・補充、陣営偽装、重複、旧／未来ターン、逆順・遅延した入力とACK、59,999／60,000ms、双方切断、無効資格、接続・サイズ・頻度制限、総当たり、内部例外の秘匿、中止後の退出、勝敗維持、ルームとタイマーの解放を検証する。長い実時間待機は行わない。

関連291件の初回総合確認は290件成功・1件失敗。新規24件はすべて成功。失敗は従来のアニメーション寸法検査で、今回の実行ではmagic_sound02_custom.pngの実幅1442pxに対し、CSVの206×8列＝1648pxだった。前工程報告の1447／1656からユーザー編集が進んでいるが、今回この素材・CSV・寸法検査は修正していない。新規通信処理による失敗とは区別する。

Edge＋Chromeで再接続を挟んだ通常3対3は11ターン、特殊効果戦は16ターンで完走し、両画面の勝敗が一致した。演出中・補充待ち・双方切断からの復帰、へんしん・フォルム・状態異常などを維持した。既存ルーム操作・390px幅・オフライン手動戦闘のターン2進行も成功。外部公開、スマートフォン実機、全自動テスト、大量対戦は今回未実施。

```powershell
node --test test/online-security.test.mjs
node --test --test-skip-pattern="1,024 seeded battles|GO AI seeded tournaments" test/online-security.test.mjs test/online-reconnect.test.mjs test/online-battle-flow.test.mjs test/online-room.test.mjs test/online-battle-adapter.test.mjs test/battle.test.mjs test/data.test.mjs
$env:GO_CHECK_RECONNECT='1'
node tools/check-online-battle.cjs
node tools/check-online-rooms.cjs
```

証跡：.cache/online-5b-security.log、.cache/online-5b-regression.log、.cache/online-5b-browser.log、.cache/online-5b-offline-browser.log。
変更ファイル：server/room-server.mjs、server/battle-flow.mjs、server/package.json、online-room.js、online.html、test/online-room.test.mjs、新規test/online-security.test.mjs、本書。main上で未コミットとして保持し、コミット・Push・マージは行わない。
最終再確認も291件中290件成功・既知の素材寸法不一致1件。通信関連の追加失敗はなく、CSV・素材・既存戦闘エンジン・AIの差分はない。

## 通信対戦の開始操作改善（2026-11-29）

### 自動接続設定

新規online-config.mjsをクライアントとNodeサーバーの共通設定元にした。既定のローカルhost=127.0.0.1、port=8787、path=/wsは従来どおり。localhost／127.0.0.1／IPv6ループバック上の画面では、既定の接続先を自動設定する。HTTPS画面ではWSSだけを使用する。PORT／HOSTを環境変数で独自に変更した開発環境では、共通設定または開発者向け手動設定も対応させる必要がある。

公開時はONLINE_CONFIG.publicServerUrlに実際の公開WSS URLを運営側で設定する。現在は未確定なので空欄のままにした。GitHub Pages等で未設定の場合は「通信対戦用の公開サーバーは準備中です」と案内し、作成・参加を無効化する。架空の接続先やプレイヤーへのURL入力要求は追加しない。設定済みなら一般プレイヤーは入力せず利用できる。HTTPSでWSしか設定されていれば、運営側にWSS設定が必要であることを表示する。

開発者向けの折りたたみ手動設定は維持する。通信サーバーが停止している場合は接続できない旨とローカルで起動を確認する旨を表示する。新規契約・デプロイ・公開URLの決定は行っていない。外部公開時は従来どおりサーバー側の許可Origin設定も必要。

### 4文字合言葉

本節を過去工程の16文字という記述より優先する。使用文字はABCDEFGHJKLMNPQRSTUVWXYZ23456789の32文字（0/O・1/Iを除外）、長さ4文字固定。crypto.randomBytes(4)から各byteの下位5bitを使い、偏りなく生成する。同時に使用中のコードと衝突したら再抽選し、32回続けて衝突しても無限ループせず失敗する。コードの割り当てはサーバー上の同期処理で行う。

入力は前後空白を除き大文字へ正規化する。小文字や貼り付けは受け付けるが、内部空白・ハイフン・紛らわしい禁止文字・4文字以外は拒否する。画面のコードを大きく表示し、コピーボタンを追加した。コピー権限が得られなければ手動コピーを案内する。部屋が削除されたら同じコードを再利用できる。戦闘終了画面のルーム保持中はまだ使用中とし、双方退出・既存の保存期限等による部屋削除後に解放する。

コード空間は32^4=1,048,576通り（20bit）であり、旧80bitより推測耐性は低い。最大100部屋ではランダムな1回の推測がいずれかに一致する確率は最大約0.00954%。そこで既存の接続・メッセージ制限に加え、参加失敗は接続元ごと毎分5件までへ強化した（DEFAULT_LIMITS.joinFailures）。上限は既存authFailuresとの小さい方を採用し、試験で既存制限をさらに厳しくした場合も維持する。接続し直しても失敗数は引き継ぐ。

再接続用トークンは従来の32byte／256bitのまま。合言葉は本人の席を復旧する秘密情報には使わない。4文字コードは知人同士の参加を簡便にするもので、アカウント認証の代替ではない。分散した推測への対策・実公開時の負荷と安全性は別途確認する。

### 検証結果

- 新規test/online-connection.test.mjsは13件成功。自動接続、未設定公開環境、設定済みWSS、HTTPS制約、開発者設定、4文字生成、強制衝突時の再試行、削除後の再利用、小文字貼り付け、不正入力、毎分5回の制限、256bitトークンの維持を確認した。
- 通信関連103件は成功。既存データ検査68件を加えた実行は171件中170件成功・1件失敗。失敗は既存のアニメーションシート寸法検査で、attack_slash02.pngの実幅360pxに対するCSV指定480pxの不一致。コミット済みHEADの素材・CSVにも同じ不一致があり、今回の変更による失敗ではない。素材・CSV・寸法検査は変更していない。
- Edge＋Chromeで接続先を入力せず作成・参加し、4文字コードのクリップボードコピー、小文字参加、PC／390px幅を確認。合成HTTPSテスト環境で公開URL未設定時の案内と操作無効化を確認（GitHub Pagesへのデプロイではない）。テスト用のローカル可変ポートはブラウザ検証内だけで共通設定の応答へ反映し、正式ファイルを書き換えない。
- 再接続を挟んだ通常3対3は11ターン、特殊効果戦は16ターンで完走し、双方の勝敗が一致。既存のオフライン手動対戦もターン2へ進行した。全テスト・大量対戦・スマートフォン実機・外部公開は未実施。

証跡：.cache/online-easy-related.log、.cache/online-easy-regression.log、.cache/online-easy-browser.log、.cache/online-easy-battle.log。
変更ファイル：新規online-config.mjs、新規test/online-connection.test.mjs、online-room.js、online.html、online-room.css、server/room-server.mjs、server/package.json、test/online-room.test.mjs、test/online-security.test.mjs、tools/check-online-rooms.cjs、README.md、本書。main上の未コミット状態で保持し、コミット・Push・マージは行わない。

## 第6-A工程：公開用構成の準備（2026-11-29）

登録・契約・デプロイ・GitHub Pages設定変更は一切行っていない。第5-B工程と開始操作改善の未コミット変更を引き継いだ。以下は公開前の構成案とローカル検証結果であり、インターネットで稼働中という意味ではない。

### 公式情報による候補比較

確認日2026-11-29、料金は米ドル。税・帯域・ビルド等の超過料金は別。実際の使用量・契約条件は申込時に再確認する。

| サービス | Node／WSS・管理 | 無料枠と月額目安 | GOでの制約 |
|---|---|---|---|
| Render | Nodeネイティブ、管理TLS、GitHub連携・health設定が容易 | Free $0、月750時間をworkspaceで共有。有料0.5c-512mbは$7/月、Hobby workspaceは$0＋compute | 無料は15分無通信で休止、次の接続時の復帰に約1分。常時稼働の有料でも保守・デプロイ時は接続が切れ、メモリ状態を失う |
| Railway | Node・WSS対応、GitHub連携と環境変数が容易 | Freeは毎月$1枠、初回30日$5試用。Hobbyは最低$5/月（$5の利用込み）、超過分は従量 | Freeは外向き通信がないと5～10分で休止。常時稼働にはHobby以上で休止設定を避ける。月額はCPU・メモリ等を計測して確定 |
| Fly.io | NodeをMachineで実行、WSS対応。VM・リージョン・autostop等の管理が必要 | 米国の512MB常時Machineは$3.69/30日目安、地域・通信等で変動。Freeはカードなし初回$1/7日、カード登録で月$5枠 | 現行公式Free枠を超えるとPay As You Goへ移り、その月全体が標準料金になる点に注意。autostopやデプロイは対戦メモリ喪失。既定の複数Machineを1台に制限する必要がある |

推奨はRenderの0.5c-512mb（0.5 CPU／512MB、旧Starter相当）を1台、Hobby workspaceで利用する案。少人数向けに管理の容易さ、月額基本額の分かりやすさ、休止回避を優先した。基本予算は$7/月＋超過・税等。512MBでの多数同時対戦上限は未計測で、必要に応じて縦方向へ増強する。無料枠は接続試験用であり、休止により進行中の状態を保持できないため本命にしない。

公式出典：
- [Render価格](https://render.com/pricing.md)、[Free制約](https://render.com/docs/free)、[WebSocketと切断](https://render.com/docs/websocket)、[ポート・アドレス](https://render.com/docs/web-services)、[Blueprint仕様](https://render.com/docs/blueprint-spec)
- [Railway価格](https://railway.com/pricing)、[ネットワーク仕様](https://docs.railway.com/networking/public-networking/specs-and-limits)
- [Fly.io価格](https://docs.fly.io/about/pricing)、[現行Free枠](https://docs.fly.io/about/free-plan)、[WebSocketとautostop](https://fly.io/learn/websockets-workers-cron/)

Fly.ioの旧「2VM時間の7日試用」情報とは現行ページの説明が異なるため、本記録では現行Free Planページを採用した。ホスティング価格や無料枠は固定仕様ではない。

### 用意した構成

render.yamlは未適用の構成案。native Node.js 24、リポジトリ全体をcheckout、単一インスタンス、Singapore（日本からの接続先候補、遅延未計測）、自動デプロイ無効、health=/healthとする。リージョンはサービス作成前に決定する。serverだけをRoot Directoryにすると共通エンジン・CSV・画像参照が欠けるので、Root Directoryはリポジトリ直下のままにする。

```sh
# RenderのBuild Command（server/pnpm-lock.yamlを使用）
npx --yes pnpm@11.25.0 --dir server install --frozen-lockfile --prod
# Start Command（リポジトリ直下）
node server/room-server.mjs
```

依存は既存のws@8.23.1のみ。追加のサーバーフレームワークやデータベースは導入していない。ローカルで同じ固定pnpm／lockfileからのproduction依存導入を確認した（検証時は--ignore-scriptsも指定）。クラウドBlueprintの適用・クラウド上のビルド・Linux実機での起動は未実施。

server/runtime-config.mjsにサーバー専用の環境変数検証と接続元判定を追加した。既存プロトコル・エンジン・CSV・AIは変更していない。

| 環境変数 | ローカル | 公開用 |
|---|---|---|
| NODE_ENV | developmentまたは未設定 | production |
| PORT | 既定8787 | 必須。Renderが指定するPORTを使用（既定10000）。Blueprintで上書きしない |
| HOST | 既定127.0.0.1 | 既定0.0.0.0。Blueprintにも明記 |
| GO_ALLOWED_ORIGINS | 既定localhost／127.0.0.1:8000 | 明示必須・HTTPSのみ。例：https://b16e17f18.github.io。/GENE-ORDER等のパスは含めない |
| GO_RECONNECT_GRACE_MS | 60000 | 60000を維持 |
| GO_TRUSTED_PROXY_CIDRS | 空（転送ヘッダーを信用しない） | 検証済みの実際の入口プロキシIP／CIDRだけを設定。未確認なら空 |

productionではPORT・Origin未設定、HTTP Origin、Originのワイルドカードやパス付き値、不正なポート等を起動エラーにする。ローカルOriginへ黙ってフォールバックしない。server/.env.exampleは非秘密の設定例であり、そのまま適用するものではない。Nodeは.envを自動読込しない。必要ならローカルでコピーして編集し、次のように指定する（コピー先server/.envはgitignore対象）。

```sh
node --env-file=server/.env server/room-server.mjs
```

/healthは既存のGETエンドポイントを維持し、200とstatus／protocolだけを返す。ルーム・トークン・シードを返さず、サーバーは静的ゲームファイルを公開しない。公開HTTPS/WSSはホスティング側のTLS終端から、同じNode HTTPポートの/wsへ転送する。アプリに秘密鍵を埋め込まない。

### リバースプロキシと制限

[Renderの公式説明](https://render.com/articles/how-render-handles-ddos-attacks)では、ソケットには入口プロキシのIPが見え、実クライアント情報はX-Forwarded-Forにある。無条件で先頭値を採用すると偽装による制限回避が起こり得るため、今回もデフォルトでは転送ヘッダーを無視する。

GO_TRUSTED_PROXY_CIDRSを明示した場合だけ、ソケットの接続元がその範囲に入ることを確認してから、チェーンを右から左へ調べ、最初の信頼外IPをクライアントとして採用する。IPv4-mapped IPv6やIPv6表記も正規化する。不正・欠損・過大なチェーンは拒否し、全世界を信頼する/0指定は設定エラーにする。[XFFの安全な扱い](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Forwarded-For)に従う。

Renderの入口CIDRや転送段数を推測で登録していない。公開前に実際の入口経路・ヘッダー追加／上書き方法・直接到達の可否を確認して設定する。公開のoutbound IP一覧を入口の信頼範囲として流用しない。空欄のままでも制限は無効にならず、プロキシ単位の共有枠として厳しめに働くため、少人数でも誤制限が出ないか公開時に確認する。

Origin検査・4文字コード・256bitトークン・参加失敗毎分5件・接続／メッセージ制限・再接続60秒は維持する。秘密トークン・シード・環境変数全文は通常ログへ出さない。許可OriginやCIDRはサーバー環境変数で管理し、公開JSへ秘密を渡さない。

### GitHub Pages接続と再起動制約

公開先決定後に、発行された実際のWSS URL（末尾/ws）だけをonline-config.mjsのpublicServerUrlへ設定する。このURL自体は公開情報である。現在は空欄を維持し、公開画面は従来どおり「準備中」。ローカル自動接続・HTTPSからWSを拒否する処理・開発者向け手動設定も維持する。

サーバーは1プロセス・1インスタンスとする。ルーム、確定入力、交代generator、秘密トークン、再接続猶予はメモリ上だけに存在する。デプロイ・保守・再起動・休止で失われ、別プロセスへ60秒以内に接続しても復元できない。状態はCSVやディスクへ保存しておらず、ディスク追加だけでは復旧しない。再起動後の永続復元は別工程。Renderのローリング更新で新旧プロセスが一時並存しても状態は共有されないため、進行中対戦がある時間のデプロイは避ける。自動デプロイは切ってあるが、サービス側の保守再起動までは防げない。

### 公開までの残作業

1. ユーザーがサービス・料金・リージョンを決定し、別途登録／契約／デプロイを承認する。
2. ユーザーが現在の未コミット変更を確認・コミットし、サーバーとPagesが同じCSV版を使うようにする。
3. Render設定を作成し、実際のPages Origin、PORT、1インスタンス、TLS／WSS、入口プロキシ設定を確認する。
4. 実URLを取得してpublicServerUrlへ設定し、承認後にPagesへ反映する。
5. 実PCとiPhoneの外部回線でWSS、ルーム参加、切断復帰、通常／特殊効果戦、料金・メモリ・帯域・起動時間を確認する。
6. ユーザー編集中のアニメーション寸法不一致は別作業で解決する。本工程では修正しない。

### ローカル検証

新規test/online-deployment.test.mjsは15件成功。実Node子プロセスをdevelopment／productionそれぞれ異なるPORTで起動し、0.0.0.0待受とhealth応答を確認した。起動時の設定エラー、禁止Origin、信頼プロキシの接続元判定、偽装プレフィックスによる制限回避の拒否、転送を信頼しない場合の共有制限、Blueprintの必須設定も確認した。Blueprintのホスティング側スキーマ検証・実環境WSS・iPhone実機確認は未実施。

関連回帰と実ブラウザの最終結果は以下へ追記する。全テスト・大量対戦は今回実施しない。
変更ファイル（本工程分）：server/runtime-config.mjs（新規）、server/room-server.mjs、server/package.json、render.yaml（新規）、server/.env.example（新規）、test/online-deployment.test.mjs（新規）、README.md、本書。前工程の未コミット変更は保持する。コミット・Push・マージ・外部公開は行わない。

第6-A工程の最終結果：関連186件中185件成功・1件失敗。新規15件と通信関連118件はすべて成功。失敗は既存のattack_slash02.png実幅360px／CSV指定480pxの寸法検査であり、変更せず保持した。Edge＋Chromeで再接続を挟んだ通常3対3は11ターン、特殊効果戦は16ターンで完走し、双方の勝敗が一致。4文字コード・コピー・小文字参加・自動接続・公開未設定案内・390px幅・オフライン手動対戦のターン2進行も成功した。
証跡：.cache/online-6a-install.log、.cache/online-6a-deployment.log、.cache/online-6a-regression.log、.cache/online-6a-browser.log、.cache/online-6a-offline-browser.log。公開用設定は準備済みだが、実サービスへの適用・実際のTLS/WSS経路・入口CIDR・PC/iPhone外部回線検証は、公開先決定と別途承認後に行う。
