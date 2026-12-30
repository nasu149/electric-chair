# 通信・データ設計書 — REST / Socket.IO / セキュリティ

版 0.1 / 2026-12-31 / protocolVersion=1

## 1. ネットワーク
PCのNodeサーバーは標準で 0.0.0.0:3000 にbind。ホストは http://127.0.0.1:3000/host、スマホは選択したPCの家庭内IPv4アドレス（例 http://192.168.1.50:3000/join#...）にアクセス。例のIPは実環境値ではない。両スマホは同じWi-Fi/PCから到達できるLANに参加。ネットワーク設定、AP isolationやゲストWi-Fiはトラブルシュート項目。
環境変数 PORT (1024..65535, default 3000), BIND_HOST (0.0.0.0 or 127.0.0.1, default 0.0.0.0), LOG_LEVEL (info|warn|error|debug, default info), LAN_IP (optional RFC1918かつ実NICアドレス) を採用。LAN_IP未指定ならNICの非internalなprivate IPv4を列挙・重複除外、ホストが選択。127.0.0.1は開発/自動試験に限り選択できるよう明示的なTEST_MODE=trueをtest環境で許可（本番で指定禁止）。IPv6、ホスト名解決、外部リバースプロキシはMVP対象外。NICが変化したら部屋を閉じ再作成、または再起動。
PC/スマホのアプリファイル・WebSocketは同一オリジンに配信。Socket.IO path=/socket.io、標準namespace、WebSocket優先、ポーリングfallback。公開サービスに置かない。ヘルスチェックはLANから匿名可。
Windowsのファイアウォールはプライベートネットワークのみ許可、ルーターポート開放なし。HTTPは暗号化なし、同じLAN内の悪意ある相手・盗聴には耐えない。信頼済み家庭内でのみ利用する。強い認証/TLS/公開運用は別設計。

## 2. トークンと参加シーケンス
| 識別子 | 形式 | 生成/保存 | 寿命 |
|---|---|---|---|
| roomId/matchId/requestId | 32桁小文字hex（128bit） | サーバーIDはcrypto.randomBytes、requestIdはブラウザgetRandomValues | room/match/1操作 |
| hostToken/playerToken | 64桁小文字hex（256bit） | クライアントでgetRandomValues、serverにはSHA-256 digest、ブラウザsessionStorage | 部屋終了まで |
| inviteToken A/B | 64桁小文字hex | server randomBytes、未claimのみhostへの再表示用の生tokenとdigestをメモリ保持 | 15分・一枠一度 |
| socketId | Socket.IO発行 | server activeSocketId[role] | 接続 |

トークン比較は固定長バイトのtimingSafeEqual、形式異常は先に拒否。URL queryに認証tokenを含めずCookieも使わない。部屋作成時hostTokenは送信前にsessionStorageへ置く。join時playerTokenもclaim前に生成、joinDraftとしてroomId,inviteTokenとともにsessionStorageに保存（成功後inviteTokenを削除）。LAN HTTPでも使えるcrypto.getRandomValuesで32 byte生成しhex化、crypto.randomUUIDに依存しない。生成またはsessionStorageが失敗したら操作禁止し案内表示（弱い乱数にfallbackしない）。保存キー: pg:host:v1={hostToken,lanIp,roomId|null}, pg:joinDraft:v1={roomId,inviteToken,playerToken}, pg:player:v1={roomId,playerId,playerToken}, pg:settings:v1={muted,volume,reduceMotion,vibrationEnabled}。すべて当該origin/tab内、資格情報をlocalStorageへ保存しない。CLOSED/ROOM_NOT_FOUNDの確認後に対応資格を消去し、次回部屋は新token。REPLACED時は資格を保持するが自動再接続しない。
部屋に紐づくtokenの衝突は拒否（HOST/A/Bでhashの重複なし）。同一tokenによる複数タブは最新socketのみ。旧socketへ session.replaced を送って切断。クライアントは自動再接続を停止し「別タブで接続中」表示。ユーザーの明示再接続のみ可（自動取り合い禁止）。旧socketの切断イベントはactiveSocketIdに一致しなければ無視。

```mermaid
sequenceDiagram
  participant H as PC Host
  participant S as Node Server
  participant A as Phone A
  participant B as Phone B
  H->>S: POST /api/rooms (hostToken, lanIp)
  S-->>H: roomId, invite links A/B
  H->>S: Socket.IO handshake (roomId, hostToken)
  S-->>H: snapshot (sync)
  Note over H,A: A reads QR (slot A)
  A->>S: POST /api/join (roomId, inviteToken, playerToken)
  S-->>A: playerId A
  A->>S: Socket.IO handshake (roomId, playerToken)
  S-->>A: snapshot (sync)
  Note over H,B: B reads QR (slot B)
  B->>S: POST /api/join (roomId, inviteToken, playerToken)
  S-->>B: playerId B
  B->>S: Socket.IO handshake (roomId, playerToken)
  S-->>H: snapshot (live presence)
  S-->>B: snapshot (sync)
  A->>S: player.update / player.ready
  B->>S: player.update / player.ready
  H->>S: match.start
  S-->>H: public snapshot
  S-->>A: role A snapshot
  S-->>B: role B snapshot
```

## 3. REST API
全JSONはUTF-8、厳格Zod schema、unknown key拒否。POSTはapplication/json、body上限8 KiB。成功は下表、失敗は共通 { "error": {"code":"...", "message":"日本語"} }。ログにbody/tokenを出さない。responseにはCache-Control: no-store。APIの400/401/403/409/410/413/415/429/500はHTTPで返す。存在しないAPIパス404（SPA fallbackさせない）。

| Method / Path | 認証・入力 | 成功と副作用 |
|---|---|---|
| GET /api/health | 匿名 | 200 {status:"ok",protocolVersion:1} |
| GET /api/config | loopbackのみ | 200 {protocolVersion:1, port, lanCandidates:string[]}（秘密なし） |
| POST /api/rooms | loopback、{hostToken,lanIp} | 201 {roomId,joinBaseUrl,invites:[{playerId,joinUrl,expiresAt}]}、LOBBY生成。既存と同じhostToken・lanIpなら200（未claimの招待のみ返す）。別tokenの既存部屋は409 ROOM_EXISTS。 |
| POST /api/rooms/current/invites/:playerId | loopback、Authorization: Bearer hostToken、{roomId} | 200 {playerId,joinUrl,expiresAt}、LOBBYかつ未claimのみ。旧招待無効化・version+1・snapshot更新。 |
| POST /api/join | {roomId,inviteToken,playerToken} | 200 {roomId,playerId}。LOBBY/期限内/未claimの席を原子的に確保、招待消費、Seat.claimed=true、version+1。 |
 
joinUrl形式 http://LAN_IP:PORT/join#room=ROOM_ID&invite=INVITE_TOKEN。fragmentにすることで通常のHTTP request pathや参照元送信を避ける。ページロード時にnew URLSearchParams(location.hash.slice(1))で厳密にparseし、joinDraftをsessionStorageに書いた後history.replaceStateでfragmentを除去。招待が異なる既存セッションに当たった場合はユーザー確認後に切り替える。QRはPCでローカル生成、外部サービスに送らない。PCでQRを撮影/共有しないよう注意表示。expiryはサーバーUTC ISO時刻。UIの残り時間は目安で、サーバー時刻を正とする。
- inviteはroleに紐づく。クライアントからplayerIdを選ばせない。
- 同じinviteToken digest + 同じplayerToken digestでclaim成功済みなら、同じ200を返す（応答喪失に備え、ルーム終了まで消費済みdigestを保持）。他tokenからの同招待は409 INVITE_USED。期限切れは410 INVITE_EXPIRED。rotate前の招待は401 INVALID_INVITE。claim済みafter-startでも同じ成功の再応答のみ許容。
- host作成応答喪失時、保持した同じhostToken+lanIpで再試行。同一ルームを返す。hostがsessionStorageを失った場合、MVPはPCプロセス再起動でのみ復旧（対戦喪失）。playerがtokenを完全に失った場合はホストが部屋を閉じ再作成。勝手に席を奪い直せない。ルームはユーザー終了/プロセス停止まで有効、永続化なし。

## 4. Socket.IO 認証・イベント
client io({path:'/socket.io', auth:{protocolVersion:1,roomId,token}, reconnection:true, reconnectionDelay:500, reconnectionDelayMax:3000, randomizationFactor:0.5, timeout:5000, transports:['websocket','polling'], tryAllTransports:true})。Socket.IO >=4.8系を実装時固定。retriesオプションは設定しない（アプリで再送制御）。server connectionStateRecoveryは無効（秘密情報の再送を避けてprojectionを再構築）。pingInterval 10000ms、pingTimeout 5000ms。物理切断から検知まで遅延し得るため、presenceは検知済み状態を示す。
ハンドシェイクのZod parse、roomId/token照合、HOSTはremoteAddress loopbackでなければ拒否。成功時roleをsocket.dataに格納し、active socket登録/connected更新。初回・再接続はrole別の最新 snapshot kind=sync を必ず送る。既存socketへpresence変化があればlive snapshot。ロールはクライアントの指定を信用しない。
 
| イベント | 方向 | データ |
|---|---|---|
| command | client→server | CommandEnvelope、ACK必須 |
| snapshot | server→client | {kind:"live"|"sync",view:Snapshot} |
| sync.request | client→server | {protocolVersion:1,roomId}、最新sync snapshot送信、変更なし。ACKなし |
| session.replaced | server→client | {code:"SESSION_REPLACED"}、旧接続停止 |
| connect_error | server→client | socket.io標準、data.codeエラー |
| disconnect | 双方 | socket.io標準、presence変更 |

新規接続は同期snapshot後に操作可。serverが割り当てたactiveSocketIdのみコマンド実行可。切断検知時version+1・presence=false・他端末へlive DTO。再接続でversion+1・true（すでに同roleオンラインなら置換だけ、version変更不要）・個別sync。socket.ioの送達は既定at-most-onceなのでアプリでack/再同期を扱う。

## 5. コマンド契約
Zodで discriminatedUnion を type で定義。以下のbody以外のキーは拒否。requestIdとroomIdは32hex、matchIdは32hex|null、expectedVersionは0以上のsafe integer。nameはtrim+NFC後1〜16 Unicodeコードポイント、制御文字(C0/C1)・双方向制御文字を拒否、HTMLエスケープではなくReactのtext描画（dangerouslySetInnerHTML禁止）。セルは厳密enum。draft.set picks min0 max2重複なし、sortはdomainで行う。null payloadではなく全てobject。phaseごとのroleチェックはサーバー必須。
 
```ts
type CommandEnvelope = {
  protocolVersion: 1;
  roomId: string;
  matchId: string|null;
  requestId: string;
  expectedVersion: number;
  body: CommandBody;
};
type CommandBody =
  | { type:'player.update'; payload:{name:string} }
  | { type:'player.ready'; payload:{ready:boolean} }
  | { type:'match.start'; payload:{} }
  | { type:'trap.lock'; payload:{cellId:CellId} }
  | { type:'draft.set'; payload:{picks:CellId[]} }
  | { type:'collect.lock'; payload:{} }
  | { type:'turn.reveal'; payload:{} }
  | { type:'match.next'; payload:{} }
  | { type:'match.rematch'; payload:{} }
  | { type:'room.close'; payload:{} };
type Ack =
  | {ok:true;requestId:string;version:number}
  | {ok:false;requestId:string|null;code:ErrorCode;message:string;currentVersion?:number};
```

コマンド例（値は架空）
```json
{
  "protocolVersion":1,
  "roomId":"0123456789abcdef0123456789abcdef",
  "matchId":"1234567890abcdef1234567890abcdef",
  "requestId":"abcdef0123456789abcdef0123456789",
  "expectedVersion":17,
  "body":{"type":"trap.lock","payload":{"cellId":"C5"}}
}
```
ACK例 { "ok":true, "requestId":"abcdef0123456789abcdef0123456789", "version":18 }。ACKにtrap/スコア/状態の生オブジェクトは入れない。
ACK timeout=2000ms、同online接続で同一 envelopeを最大1回再送可。別requestIdで再送しない。失敗した時はsync.requestで状態確認/再操作。接続断時保留送信を破棄し再接続時にsync。socket.connectedかつsnapshot同期済みだけemitし、transportバッファによる切断中の送信を抑えるためcommandはvolatile emit + ACK（失われても同一ID再試行可能）を利用。expectedVersion競合時は自動更新して再実行せず、最新snapshotを受けてユーザーに再確定を求める。期限切れの古いコマンドはmatchId/versionで拒否。

## 6. Snapshot 契約・マスキング
```ts
type PublicTurn = {
  turnNumber:number;
  collector:PlayerId; setter:PlayerId;
  panels:Panel[]; // always 9
  draft:CellId[]; // CHOOSE public tentative selection
  lockedPicks:CellId[]|null;
};
type PublicMatch = {
  id:string; firstCollector:PlayerId; totalTurns:10;
  turn:PublicTurn;
  stats:Record<PlayerId,Stats>;
  history:TurnResult[]; // completed only
  outcome:'A'|'B'|'DRAW'|null;
};
type Snapshot = {
  protocolVersion:1; rulesId:'pulse-grid-v1';
  roomId:string; viewer:Role; version:number; phase:Phase;
  players:Record<PlayerId, {name:string|null;claimed:boolean;ready:boolean}>;
  connected:Record<Role,boolean>;
  match:PublicMatch|null;
  // only in setter view during SET_TRAP/CHOOSE/WAIT_REVEAL
  privateTurn?:{trap:CellId|null};
};
```
HOST QR情報はcreate/rotate RESTのみ、Snapshotに招待や認証tokenは含めない。未claim枠のリンク保持はHOSTのsessionStorageではなくメモリ（画面再読込時に同hostTokenでPOST /api/roomsし再取得）。スマホはrole viewerを表示するだけでコマンド権限付与には使わない。privateTurnは判定後に不要、TurnResultのtrapはその時点から全員へ公開。turnNumberとhistoryによりRESULT/FINISHEDの最新結果を表示。
 
| フィールド | HOST | Collector | Setter |
|---|---|---|---|
| 盤面/得点/役割 | 可 | 可 | 可 |
| draft/lockedPicks | 可 | 可 | 可 |
| privateTurn.trap（判定前） | キーなし | キーなし | 可（SET_TRAPではnull） |
| 結果/確定後の罠履歴 | 可 | 可 | 可 |
| 相手の認証情報/招待 | DTOなし | DTOなし | DTOなし |

## 7. エラーコード
| Code | 発生条件 | HTTP (該当時) | UI |
|---|---|---|---|
| BAD_REQUEST | JSON、schema、name、cell違反 | 400 | 入力確認 |
| PROTOCOL_MISMATCH | protocolVersion不一致 | 400 | ページ更新・バージョン確認 |
| UNAUTHORIZED | token不一致/形式、socket未認証 | 401 | QRからやり直す |
| FORBIDDEN | role、origin、loopback違反 | 403 | 操作不可 |
| ROOM_EXISTS | 既存部屋と異なるhost | 409 | PC側の既存部屋を閉じる |
| ROOM_NOT_FOUND | roomId不一致/終了/再起動 | 410 | 新しい部屋案内 |
| INVALID_INVITE | 不明/無効招待 | 401 | 最新QR |
| INVITE_EXPIRED | 未claim期限切れ | 410 | ホストで再発行 |
| INVITE_USED | 他tokenで消費済み/claimed枠再発行 | 409 | ホストに確認 |
| BAD_PHASE | 状態不適切、join締切、再発行状態 | 409 | 最新状態確認 |
| WRONG_ROLE | 相手の役割の操作 | — | 操作不可 |
| NOT_READY | 部屋作成済でも両名準備未完了 | — | 相手待ち |
| PEER_OFFLINE | gameplayに必要なrole切断検知済 | — | 復帰待ち |
| INVALID_SELECTION | 候補0で確定、重複等の業務違反 | — | 選択を修正 |
| STALE_VERSION | versionまたはmatchId違い | — | 同期後再選択 |
| ID_REUSE | 成功済みrequestIdの異なる内容 | — | 同期、操作再生成 |
| SESSION_REPLACED | 古いsocket | — | 自動再接続停止 |
| RATE_LIMIT | rate制限 | 429 | 少し待つ |
| PAYLOAD_TOO_LARGE | サイズ超過 | 413 | 入力縮小 |
| UNSUPPORTED_MEDIA | JSON以外 | 415 | 正しいアプリを使用 |
| ERROR_INTERNAL | 不変条件/想定外エラー | 500 | ホスト再起動案内 |
client sync: STALE_VERSION時にsync.requestを送る。全拒否は状態不変。拒否応答currentVersionは認証済・正しい部屋に限る。エラー文に秘密や内部stack traceなし。joinの同一token retryの成功は期限より先に評価。

## 8. セキュリティ・負荷制限
- Hostヘッダは実bind候補の明示IP+port/127.0.0.1+portだけ許可（配布では127.0.0.1のURLを使用）。不一致拒否。逆プロキシのX-Forwarded-*を信頼しない。Express trustProxy=false。
- POSTはブラウザOriginと正規化済Hostのhttp://originが一致する場合のみ。Socket.IO/Engine.IO allowRequestでもOriginがあれば同様に厳密一致、WebSocketはOrigin必須、同一オリジンpolling GETでOrigin省略の場合は許可済Host・handshake認証必須。nullや他オリジン拒否。CORS wildcardなし。テストclientはOriginを明示。
- CSP: default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; img-src 'self' data:; style-src 'self'; connect-src 'self' と検証済みHostのws://origin（ローカルQRはdata URL）。Referrer-Policy no-referrer、X-Content-Type-Options nosniff。HTML内に外部スクリプト/フォントをロードしない。静的素材はrepoまたはローカルバンドル。
- HTTP max 8KiB、Socket.IO maxHttpBufferSize=16KiB。1roleのcommand 10/秒 burst20、sync.request 2/秒 burst4（超過は無返信可）、HTTP join/rooms/rotateはIP単位10/分 burst10。固定最大256のIP rate entry＋60秒非活動TTLで掃除（満杯時新IP拒否）。未認証Socket接続数上限12、認証成功済の有効接続は3。新規接続制御はHost allowRequestと接続試行制限（IP単位10/分）で実装。
- raw tokenやinvite URLをHTTPアクセスログへ出さない。error.messageはコードから生成。名前をHTMLとしてレンダリングしない。プロセスが停止すると状態・資格全消失。HTTPSなしで秘密を保護できるという保証はしない。

## 9. 検証・出典
- [Socket.IO Delivery guarantees](https://socket.io/docs/v4/delivery-guarantees/)（順序とat-most-once、再同期設計の根拠）
- [Socket.IO server options](https://socket.io/docs/v4/server-options/)（allowRequest、buffer制限など）
- [MDN Crypto.getRandomValues](https://developer.mozilla.org/en-US/docs/Web/API/Crypto/getRandomValues)（非secure contextで利用可能な暗号乱数API）
- 実際の依存固定・スマホ互換と接続性能の検証は実装時に行う。ここで示した値は設計値。
