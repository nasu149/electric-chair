# 詳細設計書 — サーバー・ゲームエンジン・UI

版 0.1 / 2026-12-31 / 実装仕様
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
        rules.ts            # RULES_V1, phase / role / cell constants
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
type PlayerId = 'A' | 'B';
type Role = 'HOST' | PlayerId;
type Phase = 'LOBBY'|'SET_TRAP'|'CHOOSE'|'WAIT_REVEAL'|'RESULT'|'FINISHED'|'CLOSED';
type CellId = 'C1'|'C2'|'C3'|'C4'|'C5'|'C6'|'C7'|'C8'|'C9';
type Panel = { id: CellId; value: 1|2|3|4|5 };
type Seat = { name: string|null; claimed: boolean; ready: boolean };
type Stats = { score: number; safeTurns: number; missedTurns: number };
type Turn = {
  number: number; collector: PlayerId; setter: PlayerId;
  panels: Panel[]; // 9, row-major IDs
  trap: CellId|null;
  draft: CellId[]; // public tentative picks, canonical row-order
  lockedPicks: CellId[]|null;
};
type TurnResult = {
  matchId: string; turnNumber: number; collector: PlayerId; setter: PlayerId;
  panels: Panel[]; trap: CellId; picks: CellId[]; hit: boolean;
  deltas: Record<PlayerId, number>; scoresAfter: Record<PlayerId, number>;
};
type Match = {
  id: string; firstCollector: PlayerId; turn: Turn;
  stats: Record<PlayerId, Stats>; history: TurnResult[];
  outcome: 'A'|'B'|'DRAW'|null;
};
type GameState = {
  roomId: string; version: number; phase: Phase;
  seats: Record<PlayerId, Seat>;
  connected: Record<Role, boolean>;
  previousFirstCollector: PlayerId|null;
  match: Match|null;
};
```

内部Roomは GameState + auth state + activeSocketId[role] + accepted request cache。gameId類はランダム128bitの32桁小文字hex。versionはroom単位で0から増加する安全な整数。match.idは対戦開始ごとに生成し再使用禁止。turn.numberは1〜10。Roleは認証情報から特定しpayloadに含めない。

## 3. 固定ルールと純粋関数
```ts
const RULES_V1 = {
  id: 'pulse-grid-v1',
  values: [1,1,2,2,3,3,4,4,5],
  totalTurns: 10,
  minPicks: 1, maxPicks: 2,
  missPenalty: 3, setterBonus: 2
} as const;

interface RandomSource {
  int(maxExclusive: number): number;
  id(): string;
}
function createTurn(n: number, first: PlayerId, rng: RandomSource): Turn;
function scoreTurn(stats: Record<PlayerId, Stats>, turn: Turn):
  { nextStats: Record<PlayerId, Stats>; result: Omit<TurnResult,'matchId'> };
function evaluateOutcome(stats: Record<PlayerId, Stats>): 'A'|'B'|'DRAW';
function applyCommand(state: GameState, actor: Role, command: CommandBody,
                      rng: RandomSource): GameState; // throws DomainError
function assertInvariants(state: GameState): void;
```

- RandomSource本番は node:crypto randomInt / randomBytes、Fisher-Yatesを末尾から実施。IDはプレースホルダー生成ではなくランダム。テスト用FakeRandomを注入し固定配列・IDを作る。乱数は判定に使用しない。
- createTurn: nが1〜10の整数でない場合は例外、値を複製・シャッフルし固定IDに対応。nが奇数なら first が回収役、偶数なら逆。trap=null、draft=[]、lockedPicks=null。
- scoreTurn: 前提trapとlockedPicksが存在、pick 1〜2、重複・範囲を検証済み。hit = picks.includes(trap)。成功なら collector.score += sum(values of picks)、safeTurns++。失敗なら collector.score = max(0, old-3)、missedTurns++、setter.score += 2。deltasは新旧の差、0未満も正確に返す。両者scoreは整数。
- evaluateOutcome: 得点比較、同点DRAW。途中では呼ばない。
- 全関数は入力を変更しない。engineはTransport/時計/ログ/RoomStoreを参照しない。version更新はRoomServiceの責務。新規ID/乱数の再生成は実行済みコマンドの再送時に行わない。

## 4. 状態遷移
```mermaid
stateDiagram-v2
    [*] --> LOBBY
    LOBBY --> SET_TRAP: match.start
    SET_TRAP --> CHOOSE: trap.lock
    CHOOSE --> CHOOSE: draft.set
    CHOOSE --> WAIT_REVEAL: collect.lock
    WAIT_REVEAL --> RESULT: turn.reveal (1..9)
    WAIT_REVEAL --> FINISHED: turn.reveal (10)
    RESULT --> SET_TRAP: match.next
    FINISHED --> LOBBY: match.rematch
```
CLOSEDは任意の生存状態からroom.closeで遷移し終了。

| コマンド | 実行者 | 状態 | 処理・遷移 |
|---|---|---|---|
| player.update | A/B（自分のみ） | LOBBY | 名前trim・正規化、更新時ready=false |
| player.ready | A/B | LOBBY | 名前設定済みでtrue可、false可 |
| match.start | HOST | LOBBY | 両席claimed/ready/全員online、Match生成、先手決定、ターン1開始 |
| trap.lock | Setter | SET_TRAP | trap=cellId、CHOOSE。後から変更なし |
| draft.set | Collector | CHOOSE | draftを全置換（0〜2セル）、ID順に正規化 |
| collect.lock | Collector | CHOOSE | draftが1〜2なら確定、lockedPicks=copy(draft)、WAIT_REVEAL |
| turn.reveal | Setter | WAIT_REVEAL | scoreTurn、履歴追記（turn.number一致）、1〜9ならRESULT、10ならoutcome計算しFINISHED |
| match.next | HOST | RESULT | turn.number+1、createTurn、SET_TRAP |
| match.rematch | HOST | FINISHED | previousFirstCollector保持、match=null、readyをfalse、LOBBY |
| room.close | HOST | 任意（CLOSED除外） | 確認後CLOSED、認証失効、Roomを解放 |

選択前に全員（HOST/A/B）がonline必須となるのは match.start, trap.lock, draft.set, collect.lock, turn.reveal, match.next, match.rematch。LOBBYのプレイヤー自身の更新は相手online不要。room.closeは他端末offlineでも可。Match開始時にpreviousFirstCollectorを更新し、再戦開始時は反転。名前同一可（A/Bラベルを常に併記）。nameが同値ならno-opでも成功versionを1増やす。phaseとpresenceは独立。切断時点までの確定操作は巻き戻さない。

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
- rank: playerIdsはA/Bのみ。activeSeatの重複なし。claimed=falseならready=false、name=null、connected=false。全score >=0。
- phase LOBBYならmatch=null、phase SET_TRAP/CHOOSE/WAIT_REVEAL/RESULT/FINISHEDならmatchあり。
- 盤面は9セル固定順、価値multiset一致。1<=turn.number<=10。setterはcollectorの相手。turn rolesはfirstと偶奇で一致。
- SET_TRAP ではtrap=null, draft=[], locked=null。CHOOSEはtrap非null、draft0〜2、locked=null。WAIT_REVEAL以降はtrapとlocked非null、locked=draft（集合と順序）。
- versionは単調増加。履歴のturnNumberは1..history.lengthで欠番・重複なし。
- SET_TRAP/CHOOSE/WAIT_REVEAL: history.length=turn.number-1。RESULT/FINISHED: history.length=turn.number。
- historyから初期0より得点・成功失敗数を再集計してstats一致。最終ターン10のみFINISHED、outcome非null。RESULTは1..9。match=nullか途中ならoutcome=null。
- CLOSEDは直前stateの終了スナップショットのみ。クローズ後は新しい部屋のversionと比較しない。

## 6. 投影・情報漏洩防止
project(state, viewer) は新規DTOをフィールド列挙で構築する。内部stateのspread/serialize禁止。HOST/A/B向けをそれぞれ個別socket.emitで送信する。room一斉配信で秘密情報を送らない。共通DTOにあるのは公開盤面、公開draft/確定候補、役割、得点、history（判定済みのみ）、phase、presence、名前、version等。
trap位置のprivateフィールドはそのターンのSetterのみ、かつSET_TRAPではnull（端末ローカル未確定）、CHOOSE/WAIT_REVEALでは設定値。HOST/Collectorにはキー自体を含めない。RESULT/FINISHEDで前ターン結果にtrapが含まれるのは意図的公開。次ターンでtrapは非公開に戻る。private DTOを他端末へのログ/ACK/例外/URLに含めない。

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
| H03 | Scoreboard（名前+役割+score+失敗統計）、Board（公開候補を枠/チェック表示）、phaseごとの待ち文言、turn x/10、履歴トグル |
| H04 | ResultPanel: 成否、罠セル、picks、増減と新score。次へ。音量・消音 |
| H05 | 勝者/引分、両score、10件履歴、再戦または終了（確認dialog） |
| P01 | 1〜16文字name、ready、相手待ち、音・振動を試す/無効、ルール導線 |
| P03 | SET_TRAP時のみ9枚タップ（単一選択、端末内draft）、確認→ロック。CHOOSE時は公開候補を読み取り表示、WAIT_REVEALで判定ボタン |
| P04 | 初期は罠確定待ち。CHOOSEでタップトグル、0〜2、3枚目は選択拒否・説明。確定は1〜2かつpendingなし、確認後collect.lock。WAIT_REVEALで候補固定 |
| P05/P06 | 判定済み結果、履歴、次/再戦待ち。操作なし |
| X01 | 「接続断・操作停止」、再接続中、復帰、期限切れや部屋終了の案内。再接続後のスナップショットを受けるまで操作禁止 |

候補公開の通信を明示「候補は相手にも表示されます」。罠選択中は「あなたにだけ見えます」。端末が同じ部屋でも覗き見は物理的に避ける。操作はタップ→確認→送信。ホストの終了/開始/再戦も確認操作（次へは単押し、pending制御）。スマホの戻る/再読込で罠選択前ローカルdraftは失われるがロック済みは復元。localTrapはmatchId/turnNumberが変わったときやSET_TRAP終了時に消去する。ネット断の中断時は直前確定済み内容のみ保持。

### 7.3 clientStore
{ connection: 'CONNECTING'|'ONLINE'|'OFFLINE'|'REPLACED'|'CLOSED'; snapshot: View|null; pending: CommandEnvelope|null; error: ErrorCode|null; localTrap: CellId|null; lastFeedbackKey: string|null; settings: Settings }。
snapshotは唯一の画面正本。同roomIdで旧versionは破棄。同versionは再接続基準同期として許容するが演出なし。別roomIdは新セッション確立時のみ受理。scoreはクライアントで再計算しない。
操作可否はonline+snapshot受領済+allowed phase+role+presence+pending=null。draft.setはタップごとに全候補配列送信し、ACKと該当version以降のsnapshot到着まで操作を一時disable。快速タップのローカルキューは作らない。pending中の画面は正本状態を保持+処理中表示。
ACKのみで点数やphaseを更新しない。ACK成功かつsnapshot.version>=ack.versionでpendingを解除（snapshot先着も可）。タイムアウト時は同じrequestIdで1回再送してよい（onlineのみ）。2回目失敗時pending解除せずsync.requestで再同期; 新snapshotが届けばpending解除、状態を確認の上再操作可能。ネット切断時はpending破棄・自動再送禁止、再接続後stateから復帰。

### 7.4 演出
feedback(key, hit) はライブで新規turnResultを受信した端末だけ実行。key=matchId:turnNumber。初回・sync・再接続・ページ再読込は既存結果を表示のみ。テンポ: 結果据置（ユーザーが次へ）、公開時短い視覚変化と得点表示。HOSTは成否の短い電子SE（自作/非楽曲、音量既定30%、ユーザー操作でAudioContext.resume）、スマホは既定ミュート。スマホ対応時の振動は既定オフ、本人が有効化した場合に回収役の失敗時のみ短い単発（100ms以下）。navigator.vibrateの機能検出と戻り値で判断、拒否/非対応は画面演出のみ。誰かが遠隔で強度や継続時間を設定できるAPIは設けない。生体刺激装置は非対応。アクセシビリティ: reduce-motion時アニメなし、aria-liveは結果/接続の簡潔な文言、演出非依存。

## 8. ログ・エラー・運用
JSON構造化ログ（日付ISO UTC、level、event、role、roomId短縮、version、code、elapsedMs）、console出力のみ。受信payload、生token、名前、罠、確定前の選択はログ禁止。サーバーの致命障害時は終了コード1、Ctrl+C/SIGTERMで受信停止とsocket閉鎖後終了。再起動復元はなし。
無効入力はACK/HTTP error、phase変化なし。clientは日本語メッセージで再操作を案内。接続断中は判定保留、タイムアウト自動進行なし。デバッグビルドでもprivate情報の共通投影禁止。
