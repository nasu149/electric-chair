# 詳細設計書 — サーバー・ゲームエンジン・UI

版 0.2 / 2026-12-31 / 実装仕様
基本設計 01、プロトコル 03、テスト 04 と併用。曖昧な箇所が出た場合は設計更新とテストを先に行う。

## 1. ソース構成
単一リポジトリのnpm workspaces。ESM・strict TypeScript、noUncheckedIndexedAccess。Node 24.x、npm同梱版を実装時に確認し、package-lock.jsonをコミット。React StrictMode有効。依存方向は shared <- server / web。sharedにサーバー固有トークン・秘密・Node依存を置かない。

```text
electric-chair/
  package.json              # workspaces, scripts, engines
  package-lock.json
  tsconfig.base.json
  .nvmrc                    # 24
  .gitignore
  packages/
    shared/
      src/
        rules.ts            # RULES_V1, phase / role / panel constants
        schemas.ts          # Zod schemas, DTO, command, ack
        index.ts
    server/
      src/
        main.ts             # main / graceful shutdown
        config.ts           # CLI/env parsing, address validation
        app.ts              # Express routes, middleware, static serving
        transport/socket.ts # socket auth, commands/ack, presence
        transport/http.ts   # health/create/claim/invite endpoints
        domain/types.ts     # internal Room/Match/Turn, not exported to web
        domain/engine.ts    # pure deterministic domain transitions
        domain/scoring.ts   # pure scoring / final outcome
        domain/random.ts    # injected secure rng; fixed rng tests
        domain/invariants.ts
        service/room.ts     # one room, sync mutation, commit, dedupe
        service/auth.ts     # token lifecycle, hash, socket replacement
        service/projection.ts # explicit per-role DTO
        service/logger.ts
      test/
    web/
      src/
        main.tsx
        routes/Host.tsx
        routes/Join.tsx
        routes/Play.tsx
        routes/NotFound.tsx
        components/Board.tsx
        components/Scoreboard.tsx
        components/History.tsx
        components/HintButton.tsx
        components/ConnectionBanner.tsx
        components/ResultPanel.tsx
        components/JoinQr.tsx
        state/clientStore.ts # latest DTO / command / connection state
        net/api.ts
        net/socket.ts
        net/session.ts      # sessionStorage, token generation
        effects/feedback.ts
        styles/
      test/
  tests/e2e/
  .github/workflows/ci.yml
  docs/
```

実装時依存: server = express, socket.io, zod(shared)、web = react, react-dom, socket.io-client, qrcode, zod(shared)、dev = vite, tsx, typescript, vitest, playwright, eslint/types。sharedは型とZod実行時schemaをdistにビルドし workspace packageのexportsで参照。serverはtscでESM dist出力、Node起動。webはVite buildで静的distを生成。ルートnpm run buildはshared -> web -> serverの順、開発時はshared watch + server tsx watch + Vite dev server（Vite proxyで /api・/socket.ioを同一オリジンに見せる）。本番起動と実機試験は単一Express配信を利用する。

## 2. ドメイン型（疑似TypeScript）
```ts
type PlayerId = 'A'|'B';
type Role = 'HOST'|PlayerId;
type Phase = 'LOBBY'|'SET_TRAP'|'CHOOSE'|'WAIT_REVEAL'|'RESULT'|'FINISHED'|'CLOSED';
type CellId = 1|2|3|4|5|6|7|8|9|10|11|12;
type Outcome = PlayerId|'DRAW';
type EndReason = 'TARGET_SCORE'|'THREE_MISSES'|'LAST_PANEL'|'TURN_LIMIT';
type Seat = { name: string|null; claimed: boolean; ready: boolean };
type Stats = {
  score: number;
  safeTurns: number; missedTurns: number; // 累積成功回数 / 被弾回数
  hintUsed: boolean; // 試合中に一度でもhint.useを成功させたか
};
type Turn = {
  number: number; collector: PlayerId; setter: PlayerId;
  trap: CellId|null;
  draft: CellId|null; // 公開の候補番号
  lockedPick: CellId|null;
  hintSafe: CellId|null; // 罠でない番号。判定前はCollectorのみ閲覧可能
};
type TurnResult = {
  matchId: string; turnNumber: number; collector: PlayerId; setter: PlayerId;
  availableBefore: CellId[]; availableAfter: CellId[];
  trap: CellId; pick: CellId; hit: boolean; hintSafe: CellId|null;
  deltas: Record<PlayerId,number>;
  scoresAfter: Record<PlayerId,number>;
  missesAfter: Record<PlayerId,number>;
};
type Match = {
  id: string; firstCollector: PlayerId; turn: Turn;
  available: CellId[]; // 全12番号のうち残存。昇順・重複なし
  stats: Record<PlayerId,Stats>; history: TurnResult[];
  outcome: Outcome|null; endReason: EndReason|null;
};
type GameState = {
  roomId: string; version: number; phase: Phase;
  seats: Record<PlayerId,Seat>; connected: Record<Role,boolean>;
  previousFirstCollector: PlayerId|null; match: Match|null;
};
```

内部Roomは GameState + auth state + activeSocketId[role] + accepted request cache。gameId類はランダム128bitの32桁小文字hex。versionはroom単位で0から増加する安全な整数。match.idは対戦開始ごとに生成し再使用禁止。turn.numberは1始まり、1〜16を防御的上限とする。回戦はMath.ceil(turn.number / 2)。Roleは認証情報から特定しpayloadに含めない。番号IDと得点価値は同じ数値なので、別のvalue属性を持たない。

## 3. 固定ルールと純粋関数
```ts
const RULES_V1 = {
  id: 'pulse-grid-hint-v1',
  cells: [1,2,3,4,5,6,7,8,9,10,11,12],
  winScore: 40,
  maxMisses: 3,
  minRemaining: 1,
  maxTurns: 16,
  hintsPerPlayer: 1
} as const;
type EndDecision = {outcome: Outcome; endReason: EndReason}|null;
interface RandomSource {
  int(maxExclusive: number): number;
  id(): string;
}
function createTurn(n: number, first: PlayerId): Turn;
function chooseHint(available: readonly CellId[], trap: CellId, rng: RandomSource): CellId;
function scoreTurn(stats: Record<PlayerId, Stats>, available: readonly CellId[], turn: Turn):
  { nextStats: Record<PlayerId,Stats>; nextAvailable: CellId[]; result: Omit<TurnResult,'matchId'> };
function evaluateEnd(stats: Record<PlayerId,Stats>, available: readonly CellId[], turn: Turn): EndDecision;
function applyCommand(state: GameState, actor: Role, command: CommandBody,
                      rng: RandomSource): GameState; // throws DomainError
function assertInvariants(state: GameState): void;
```

### 3.1 初期化・乱数
- match.start: Match.id=rng.id()、available=[1..12]の新配列、両者score/safeTurns/missedTurns=0、hintUsed=false、history=[]、outcome/endReason=null。初戦の firstCollector は rng.int(2) === 0 ? 'A' : 'B'。再戦は previousFirstCollector の逆。
- createTurn: nが1〜16の整数でない場合は例外。奇数ならfirstがCollector・相手がSetter、偶数なら逆。trap/draft/lockedPick/hintSafe=null。盤面の再生成・シャッフルは行わない。
- RandomSource本番は node:crypto randomInt / randomBytes。テスト用FakeRandomを注入し、先手・ID・ヒント選択を固定。判定結果そのものは乱数で変えない。

### 3.2 ヒント（独自機能）
- 前提: phase=CHOOSE、actor=turn.collector、全員online、stats[actor].hintUsed=false、turn.trap非null、available.length>=2。
- chooseHint: 昇順availableからtrapを除外したsafe配列を作る。safe.length>=1を条件とし、rng.int(safe.length)の添字の番号を返す。相手の過去選択や得点に応じた操作はしない。
- hint.use: 上記を検証後、turn.hintSafe=選出番号、stats[collector].hintUsed=trueを同一更新で反映。draftは変更しない。phase=CHOOSE維持。使用済みならHINT_ALREADY_USED。キャンセルは送信前のみ。選出番号が利用者の候補と重なっても正常。
- 判定前にヒントの使用フラグのみ公開、番号はCollector専用DTOで送信。判定後は履歴に保存・公開。hintSafeは次ターンのcreateTurnでnullに戻るがhintUsedは維持。再戦の新試合のみ両者リセット。再送が同一requestIdなら再抽選・二重消費なし。

### 3.3 判定（疑似コード）
```text
scoreTurn(stats, available, turn):
  assert trap != null && lockedPick != null
  assert trap in available && lockedPick in available
  hit = lockedPick == trap
  nextStats = deep copy(stats)
  nextAvailable = copy(available)
  if hit:
    nextStats[collector].score = 0
    nextStats[collector].missedTurns += 1
  else:
    nextStats[collector].score += lockedPick
    nextStats[collector].safeTurns += 1
    nextAvailable = available.filter(n => n != lockedPick)
  # setterの得点・被弾・hintUsedは変更しない
  deltas[p] = nextStats[p].score - stats[p].score  for p in A,B
  result = {turnNumber, collector, setter, availableBefore: copy(available),
            availableAfter: copy(nextAvailable), trap, pick: lockedPick,
            hit, hintSafe, deltas, scoresAfter, missesAfter}
  return {nextStats,nextAvailable,result}
```
scoreTurnは比較・得点を行う純粋関数。trapとlockedPickが現在残存しなければ例外（通常は事前の検証で拒否）。ヒント利用は得点に直接影響しない。0点から失敗した場合delta=0だが被弾回数は増加する。結果のavailableBefore/Afterはコピーして履歴に固定する。

### 3.4 勝敗判定
```text
evaluateEnd(nextStats, nextAvailable, turn):
  if nextStats[collector].score >= 40:
    return {outcome: collector, endReason: TARGET_SCORE}
  if nextStats[collector].missedTurns >= 3:
    return {outcome: setter, endReason: THREE_MISSES}
  if nextAvailable.length == 1:
    return {outcome: compareScores(nextStats), endReason: LAST_PANEL}
  if turn.number >= 16:
    return {outcome: compareScores(nextStats), endReason: TURN_LIMIT}
  return null
compareScores(stats):
  if A.score > B.score: return A
  if B.score > A.score: return B
  return DRAW
```
turn.reveal内でscoreTurn→resultへmatchId付与→履歴追記→evaluateEndの順で1回だけ実行。return != nullならFINISHEDへ直行（outcome/endReasonを格納）。nullならRESULTへ。match.nextはRESULTのときのみ受理し、同じavailableとstatsを維持して新ターンを生成。最後の1枚は選択対象にしない。正常なルールでは15ターン以内に決着するためTURN_LIMIT分岐は防御的テスト対象（到達を目的に試合ルールを変更しない）。

全関数は入力を変更しない。engineはTransport/時計/ログ/RoomStoreを参照しない。version更新はRoomServiceの責務。実行済みコマンドの再送時、ID・乱数の再生成は禁止。

## 4. 状態遷移
```mermaid
stateDiagram-v2
    [*] --> LOBBY
    LOBBY --> SET_TRAP: match.start
    SET_TRAP --> CHOOSE: trap.lock
    CHOOSE --> CHOOSE: draft.set
    CHOOSE --> CHOOSE: hint.use (once per player)
    CHOOSE --> WAIT_REVEAL: collect.lock
    WAIT_REVEAL --> RESULT: turn.reveal / continue
    WAIT_REVEAL --> FINISHED: turn.reveal / win or draw
    RESULT --> SET_TRAP: match.next
    FINISHED --> LOBBY: match.rematch
```
CLOSEDは任意の生存状態からroom.closeで遷移し終了。

| コマンド | 実行者 | 状態 | 処理・遷移 |
|---|---|---|---|
| player.update | A/B（自分のみ） | LOBBY | 名前trim・正規化、更新時ready=false |
| player.ready | A/B | LOBBY | 名前設定済みでtrue可、false可 |
| match.start | HOST | LOBBY | 両席claimed/ready/全員online、Match生成、先手決定、ターン1開始 |
| trap.lock | Setter | SET_TRAP | cellIdがavailableにあること確認、trap=cellId、CHOOSE。後から変更なし |
| draft.set | Collector | CHOOSE | cellIdがnullまたはavailable内ならdraftを全置換 |
| hint.use | Collector | CHOOSE | 未使用条件確認、安全番号取得、hintUsed=true、hintSafe保存。CHOOSE維持 |
| collect.lock | Collector | CHOOSE | draftがnullでなくavailable内ならlockedPick=draft、WAIT_REVEAL |
| turn.reveal | Setter | WAIT_REVEAL | scoreTurn→history→evaluateEnd、決着ならFINISHED、他はRESULT |
| match.next | HOST | RESULT | turn.number+1、createTurn、SET_TRAP。available/stats/history維持 |
| match.rematch | HOST | FINISHED | previousFirstCollector保持、match=null、readyをfalse、LOBBY |
| room.close | HOST | 任意（CLOSED除外） | 確認後CLOSED、認証失効、Roomを解放 |

全員（HOST/A/B）がonline必須となるのは match.start, trap.lock, draft.set, hint.use, collect.lock, turn.reveal, match.next, match.rematch。LOBBYのプレイヤー自身の更新は相手online不要。room.closeは他端末offlineでも可。Match開始時にpreviousFirstCollectorを更新し、再戦開始時は反転。名前同一可（A/Bラベルを常に併記）。nameが同値ならno-opでも成功versionを1増やす。phaseとpresenceは独立。切断時点までの確定操作は巻き戻さない。

## 5. RoomService（競合・冪等）
すべてのRoom変更は単一の同期処理で行う。IO待ちのawaitを検証/コミット間に置かない。Node単一プロセスのイベントループ上で順次呼ばれる。socket接続・切断、席claim/招待rotateも同じ更新関数を通る。新しいstateを計算→不変条件検証→version+1→正本交換→ack/配信。失敗時は正本を変更しない。正常なロールtoken置換も同一処理、旧socketのdisconnectはactiveSocketの一致検証で無視する。

```text
handleCommand(socket, raw, ack):
  1. origin/auth/active socket/rate size check; parse strict Zod envelope
  2. roomId / authenticated role / active room check
  3. look up (role,requestId) accepted cache
       same canonical full envelope -> return original ack, no changes
       different envelope -> ID_REUSE
  4. matchId equals current match.id or null; version == current version
  5. phase and actor authorization; required presence; command payload checks
  6. next = applyCommand(state,actor,body,rng)
  7. assertInvariants(next); next.version = old.version + 1
  8. commit; acceptedCache.put(key,fingerprint,ack); send ack, broadcast projections
  9. room.close only: send CLOSED DTO and ack, revoke credentials/clear room,
       then disconnect sockets (lost terminal message -> next auth fails)
```
成功キャッシュはロールごと512件FIFO、ルーム終了で破棄。失敗はキャッシュしない。hashはschema parse後のキー順を正規化したJSON全文からSHA-256。同一requestIdで同じ成功応答を返す（応答versionは元の値）。古い成功キャッシュ削除後もversion/matchIdチェックで再実行されない。room.closeの再送は部屋喪失エラーで終了画面へ。server内不変条件失敗はERROR_INTERNAL、結果は変更せずホストに再起動指示を表示する。

### 5.1 不変条件
- playerIdsはA/Bのみ。activeSeatの重複なし。claimed=falseならready=false、name=null、connected=false。各score/safeTurns/missedTurnsは非負整数、score<=78、missedTurns<=3。hintUsedはboolean。
- LOBBYならmatch=null、SET_TRAP/CHOOSE/WAIT_REVEAL/RESULT/FINISHEDならmatchあり。
- availableは1..12の部分集合（昇順・重複なし）。1<=turn.number<=16、setterはcollectorの相手、firstと偶奇で役割一致。
- SET_TRAPではtrap/draft/lockedPick/hintSafe=null。CHOOSEではtrap非null・available内、draft=nullまたはavailable内、lockedPick=null。WAIT_REVEALではtrapとlockedPickがavailable内、lockedPick=draft。RESULT/FINISHEDでは判定前availableをhistory末尾.availableBeforeと照合（safe時のpickは現availableにない）。
- hintSafeが非nullなら、そのターンのtrap以外で判定前available内、stats[collector].hintUsed=true。history中で各人のhintSafe非nullは最大1件（現在未判定のhintSafeも計数）。
- version単調増加。history.turnNumberは1..lengthで欠番・重複なし。SET_TRAP/CHOOSE/WAIT_REVEAL: history.length=turn.number-1。RESULT/FINISHED: history.length=turn.number。
- historyを初期のavailable=[1..12]、両score/misses/safe=0、hintUsed=falseから再生し、各resultのavailableBefore/After、hit、deltas、得点・被弾・役割を検証。現在のmatch.availableとstatsに一致。現在の未判定ターンのhintSafeだけは履歴に未反映なので、再集計時に当該hintUsedを加味する。
- 非終了のactive phaseとRESULTはavailable.length>=2、全員score<40、missedTurns<3、outcome/endReason=null。FINISHEDはhistory末尾にevaluateEndを適用した決着内容とoutcome/endReasonが一致。FINISHEDの前に決着した履歴が存在してはならない。
- CLOSEDは直前stateの終了スナップショットのみ。クローズ後は新しい部屋のversionと比較しない。

## 6. 投影・情報漏洩防止
project(state, viewer) は新規DTOをフィールド列挙で構築する。内部stateのspread/serialize禁止。HOST/A/B向けをそれぞれ個別socket.emitで送信する。room一斉配信で秘密情報を送らない。共通DTOはavailable（除外番号は1..12との差で表示）、公開draft/lockedPick、役割、得点、被弾、hintUsed、history（判定済みのみ）、phase、presence、名前、version等。
- 判定前のSET_TRAP/CHOOSE/WAIT_REVEALではSetterにprivateTurn={trap}のみ（SET_TRAPではnull）、CollectorにはprivateTurn={hintSafe}のみ（未使用または今ターンのヒントなしならnull）。HOSTにはprivateTurnキーなし。互いのprivate fieldを混ぜない。
- 判定後RESULT/FINISHEDおよびLOBBY/CLOSEDのprivateTurnは全ロールで省略（閉室で未判定の秘密を公開しない）。履歴からそのターンのtrap/pick/hintSafeが公開される。次ターンは秘密が初期化される。
- hint使用済みフラグや使用イベントによるversion変化は公開する仕様。ただし提示番号は本人のsnapshotのみで取得し、ACK・ログ・他ロールの履歴や例外・URLには出さない。

## 7. UI詳細
### 7.1 ルーティング
/host : PCホスト専用。localhost/127.0.0.1で起動（実運用は127.0.0.1）。
/join : 招待QRからの参加。fragmentを非表示URLへ置換後claimに利用。
/play : 参加済みスマホ。sessionStorageの資格情報を復元。
/ : 接続案内（PCでは/host、スマホはQR案内）。存在しないパスはNotFound。

### 7.2 画面項目
| 画面 | UIコンポーネントと制御 |
|---|---|
| H01 | LAN IP選択（複数候補）、起動案内、ルーム作成ボタン。作成中disabled |
| H02 | A/B QR、残り時間、名前/接続/ready状態、未参加のみ招待再発行。開始ボタンは両名ready/online |
| H03 | Scoreboard（名前+役割、score/40、被弾x/3、ヒント残0/1）、Board（12番号 fixed grid、除外番号disabled、公開候補を枠表示）、回戦/ターン、phase待ち文言、履歴 |
| H04 | ResultPanel: 成否、trap/pick、増減と新score、被弾回数、除外有無・残存数、使用されたヒント（判定後）。次へ。音量・消音 |
| H05 | 勝者/引分、endReason（40点到達／3回被弾／残り1枚で得点比較／上限で得点比較）、両score・被弾・全履歴、再戦または終了（確認dialog） |
| P01 | 1〜16文字name、ready、相手待ち、音・振動を試す/無効、ルール導線 |
| P03 | SET_TRAP時のみ残存番号の単一選択（端末内draft）、確認→ロック。CHOOSE時は公開候補を読み取り表示。相手に提示されたヒントの番号は見えない。WAIT_REVEALで判定ボタン |
| P04 | 初期は罠確定待ち。CHOOSEで残存番号タップ→候補変更、同じ番号タップで解除。未使用ならヒント確認→hint.use、受信privateTurn.hintSafeを「安全な番号」と本人のみ表示。draftは自動変更しない。確定はdraft非null・pendingなし、確認後collect.lock。WAIT_REVEALで候補固定 |
| P05/P06 | 判定済み結果、履歴、次/再戦待ち。操作なし |
| X01 | 「接続断・操作停止」、再接続中、復帰、期限切れや部屋終了の案内。再接続後のスナップショットを受けるまで操作禁止 |

候補公開の通信を明示「候補は相手にも表示されます」。罠選択中は「あなたにだけ見えます」。ヒントボタンは「残り1回・今使うと試合中は再使用できません」と表示し、確認ダイアログで送信。提示番号は本人の画面にテキストとマークで表示（色のみで伝えない）。端末が同じ部屋でも覗き見は物理的に避ける。操作はタップ→確認→送信。ホストの終了/開始/再戦も確認操作（次へは単押し、pending制御）。スマホの戻る/再読込で罠選択前ローカルdraftは失われるがロック済みは復元。localTrapはmatchId/turnNumberが変わったときやSET_TRAP終了時に消去する。ネット断の中断時は直前確定済み内容のみ保持。

### 7.3 clientStore
{ connection: 'CONNECTING'|'ONLINE'|'OFFLINE'|'REPLACED'|'CLOSED'; snapshot: View|null; pending: CommandEnvelope|null; error: ErrorCode|null; localTrap: CellId|null; lastFeedbackKey: string|null; settings: Settings }。
snapshotは唯一の画面正本。同roomIdで旧versionは破棄。同versionは再接続基準同期として許容するが演出なし。別roomIdは新セッション確立時のみ受理。scoreはクライアントで再計算しない。
操作可否はonline+snapshot受領済+allowed phase+role+presence+pending=null。draft.setはタップごとに番号またはnullを送信し、ACKと該当version以降のsnapshot到着まで操作を一時disable。快速タップのローカルキューは作らない。pending中の画面は正本状態を保持+処理中表示。
ACKのみで点数やphaseを更新しない。ACK成功かつsnapshot.version>=ack.versionでpendingを解除（snapshot先着も可）。タイムアウト時は同じrequestIdで1回再送してよい（onlineのみ）。2回目失敗時pending解除せずsync.requestで再同期; 新snapshotが届けばpending解除、状態を確認の上再操作可能。ネット切断時はpending破棄・自動再送禁止、再接続後stateから復帰。

### 7.4 演出
feedback(key, hit) はライブで新規turnResultを受信した端末だけ実行。key=matchId:turnNumber。初回・sync・再接続・ページ再読込は既存結果を表示のみ。テンポ: 結果据置（ユーザーが次へ）、公開時短い視覚変化と得点表示。HOSTは成否の短い電子SE（自作/非楽曲、音量既定30%、ユーザー操作でAudioContext.resume）、スマホは既定ミュート。スマホ対応時の振動は既定オフ、本人が有効化した場合に回収役の失敗時のみ短い単発（100ms以下）。navigator.vibrateの機能検出と戻り値で判断、拒否/非対応は画面演出のみ。誰かが遠隔で強度や継続時間を設定できるAPIは設けない。生体刺激装置は非対応。アクセシビリティ: reduce-motion時アニメなし、aria-liveは結果/接続の簡潔な文言、演出非依存。

## 8. ログ・エラー・運用
JSON構造化ログ（日付ISO UTC、level、event、role、roomId短縮、version、code、elapsedMs）、console出力のみ。受信payload、生token、名前、罠、確定前の選択およびヒント番号はログ禁止。サーバーの致命障害時は終了コード1、Ctrl+C/SIGTERMで受信停止とsocket閉鎖後終了。再起動復元はなし。
無効入力はACK/HTTP error、phase変化なし。clientは日本語メッセージで再操作を案内。接続断中は判定保留、タイムアウト自動進行なし。デバッグビルドでもprivate情報の共通投影禁止。
