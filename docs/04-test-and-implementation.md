# テスト仕様書・実装計画 — Pulse Grid MVP

版 0.2 / 2026-12-31 / 実装前
本書は実装前の試験計画。実装後の実行結果と未実施項目は [05-implementation-report.md](05-implementation-report.md) を参照。

## 1. テスト戦略・完了基準
- Unit (Vitest): 純粋なゲームルールと状態遷移、入力schema、得点集計、DTO projection。engine/scoringの分岐100%を目標。
- Integration (Vitest + 実Express/Socket.IO client): 実サーバーを自動起動、隔離されたroom/port、全ロールのwire messageを検証。host loopback、認証・切断・再送・競合。乱数は注入。
- E2E (Playwright Chromium + WebKit): 1つのPC相当contextと2つのモバイルcontext（独立sessionStorage）でQR相当URLより参加。UI操作で複数の勝敗パターンを完走、再戦、エラー表示。Playwright WebKitはiOS実機と同一でないため別実機試験必要。
- Manual: Windows/macOS/Linuxのうち実利用PCと実iPhone/Android（可能な範囲）、家庭内LAN。QR、実際のSafari、音の許可、画面サイズ、接続復帰。
- MVP受入: 以下のP0が全合格、P1は問題一覧を残してレビュー。公開URL/クラウド/特別なハードがなく、PC+スマホ2台で遊べる。機密漏洩、二重得点、役割違反は未解消ならリリース不可。

## 2. 単体試験
| ID | 優先 | 項目/入力 | 期待値 |
|---|---|---|---|
| U01 | P0 | match.start | available=1..12（昇順・重複なし）、両者得点0/被弾0/ヒント未使用 |
| U02 | P0 | first=A/B、n=1..16 | 交互（奇数は先手）、17以上/0/非整数は生成拒否 |
| U03 | P0 | 罠5、選択9、score=8 | collector17点、安全+1、9除外、5残存、setter変化なし |
| U04 | P0 | score=29で11成功 / 30で11成功 | 40/41点、直ちに回収役勝利 TARGET_SCORE |
| U05 | P0 | score=28で11成功 | 39点、他の終了条件なしなら継続 |
| U06 | P0 | score=0/1/8/39、罠=選択11 | score=0、deltas=0/-1/-8/-39、被弾+1、11残存、setter得点変化なし |
| U07 | P0 | セル0/13/小数/文字列/複数/除外済み | schemaまたはdomain拒否、状態変更なし |
| U08 | P0 | draft=null、collect.lock | INVALID_SELECTION |
| U09 | P0 | draft=null→1→12→1→null | 公開draft全置換、確定まで自由変更 |
| U10 | P0 | trap.lock後再lock、collect.lock後draft/hint.use、RESULTからreveal | BAD_PHASE |
| U11 | P0 | 被弾1→2、2→3 | 2回までは継続、3回でsetter勝利 THREE_MISSES |
| U12 | P0 | 残り2枚で安全を選択、得点A>B/A<B/A=B | 残り1枚でLAST_PANEL、outcome A/B/DRAW。最後の番号は選択不可 |
| U13 | P0 | match.next after RESULT/FINISHED | 残存番号・stats維持、新ターンのみ生成 / 拒否 |
| U14 | P0 | rematch | match=null、ready=false、次match.startで全12枚/両得点・被弾・hintUsedリセット |
| U15 | P0 | 前試合first=Aで再戦start | first=B |
| U16 | P0 | 全command×各role×全phase | 仕様表にない操作拒否 |
| U17 | P0 | 罠確定/ヒント使用後のHOST/Collector/Setterへ投影 | HOSTにprivateTurnなし、Collectorにtrapなし、SetterにhintSafeなし |
| U18 | P0 | history fixtureと改竄state | 正常pass、得点・被弾・盤面・hintUsed・turn/role不整合を検知 |
| U19 | P0 | name空、17codepoints、制御文字、未知キー、非法hex、unsafe version | schema拒否、正常な日本語/emojiは受理 |
| U20 | P1 | frozen stateでapplyCommand | 入力不変、出力のみ更新 |
| U21 | P0 | 準備なし/未claim/host切断 | start拒否 |
| U22 | P0 | 15ターン以内の全決着、純粋evaluateEndの合成turn16 | 通常16は到達不能。防御的TURN_LIMIT時は得点比較 |
| U23 | P0 | UI許可関数 pending/role/phase/presence/残存番号 | 表示と操作可否一致 |
| U24 | P1 | 名前のタグ風文字列、emoji | textのみ描画、HTML実行なし |
| U25 | P0 | available=[1,4,9,12], trap=9、ヒント未使用、FakeRandom index=0/1/2 | 1/4/12のいずれか、9は返さない。本人hintUsed=true、draft/点/被弾/盤面不変 |
| U26 | P0 | available=[2,12], trap=2 | ヒント=12、本人が明示選択まで得点なし |
| U27 | P0 | 前ターン使用済み→次の自身の回収ターンでhint.use | HINT_ALREADY_USED、再抽選なし、相手は自身の未使用分を使える |
| U28 | P0 | hint.use後に罠を選ぶ | 通常どおり0点・被弾+1、ヒント消費は維持 |
| U29 | P0 | hint.use後のdraft変更・解除・確定、結果後次ターン | ヒント自体は自動選択せず、本人表示は今ターンのみ、historyには残る |
| U30 | P0 | TARGET_SCOREとLAST_PANELを同時に満たす合成state | TARGET_SCORE優先（THREE_MISSES対他条件も順序検証） |
| U31 | P0 | 罠役/ホストのhint.use、罠確定前、確定後 | WRONG_ROLE/BAD_PHASE、秘密情報なし |
| U32 | P0 | 現在のhintSafeがtrapと等しい／除外済み／2回使用の改竄state | 不変条件違反 |
| U33 | P0 | 判定後のsnapshot、未判定でのCLOSED | 判定済みhistoryのみ罠・ヒント公開、未判定private値はCLOSEDでも非公開 |

## 3. 対戦の正例（Golden tests）
全fixture共通: 初手A、初期得点0:0・被弾0:0、available=1..12、hintUsed=false。各行で trap.lock → 必要ならhint.use（FakeRandom指定）→ draft.set → collect.lock → turn.reveal。未決着の場合のみmatch.next。各ターンで結果のavailableBefore/After、pick/trap/hintSafe、deltas、scoresAfter、missesAfter、history、phaseを検証。

### G01 40点ちょうどに到達・ヒント使用
| ターン | 回収 | 罠 | 選択 | ヒント | 判定 | 得点 A:B | 被弾 A:B | 残数 |
|---:|---|---:|---:|---:|---|---|---|---:|
| 1 | A | 9 | 12 | 12 | safe | 12:0 | 0:0 | 11 |
| 2 | B | 11 | 1 | — | safe | 12:1 | 0:0 | 10 |
| 3 | A | 10 | 11 | — | safe | 23:1 | 0:0 | 9 |
| 4 | B | 3 | 2 | — | safe | 23:3 | 0:0 | 8 |
| 5 | A | 7 | 10 | — | safe | 33:3 | 0:0 | 7 |
| 6 | B | 8 | 3 | — | safe | 33:6 | 0:0 | 6 |
| 7 | A | 4 | 7 | — | safe | 40:6 | 0:0 | 5 |
期待: A40/B6、A勝利 TARGET_SCORE、残数5・残存番号4,5,6,8,9、history=7。Aのヒントのみ使用済み。別fixtureで最終選択を8（罠4）とすればA41点でも勝つ（残存には7が代わりに残る）。

### G02 累積得点消失・被弾3回で決着
| ターン | 回収 | 罠 | 選択 | ヒント | 判定 | 得点 A:B | 被弾 A:B | 残数 |
|---:|---|---:|---:|---:|---|---|---|---:|
| 1 | A | 9 | 12 | — | safe | 12:0 | 0:0 | 11 |
| 2 | B | 11 | 1 | — | safe | 12:1 | 0:0 | 10 |
| 3 | A | 11 | 11 | — | hit | 0:1 | 1:0 | 10 |
| 4 | B | 11 | 2 | — | safe | 0:3 | 1:0 | 9 |
| 5 | A | 11 | 11 | — | hit | 0:3 | 2:0 | 9 |
| 6 | B | 11 | 3 | — | safe | 0:6 | 2:0 | 8 |
| 7 | A | 11 | 11 | — | hit | 0:6 | 3:0 | 8 |
期待: B勝利 THREE_MISSES、Aの12点はturn3で消失（deltaA=-12）。11は3回被弾しても残る。Bは6点、被弾0、履歴7件。

### G03 15ターン目の残り1枚・引き分け
| ターン | 回収 | 罠 | 選択 | ヒント | 判定 | 得点 A:B | 被弾 A:B | 残数 |
|---:|---|---:|---:|---:|---|---|---|---:|
| 1 | A | 12 | 12 | — | hit | 0:0 | 1:0 | 12 |
| 2 | B | 12 | 12 | — | hit | 0:0 | 1:1 | 12 |
| 3 | A | 12 | 12 | — | hit | 0:0 | 2:1 | 12 |
| 4 | B | 12 | 12 | — | hit | 0:0 | 2:2 | 12 |
| 5 | A | 2 | 1 | — | safe | 1:0 | 2:2 | 11 |
| 6 | B | 2 | 5 | — | safe | 1:5 | 2:2 | 10 |
| 7 | A | 2 | 3 | — | safe | 4:5 | 2:2 | 9 |
| 8 | B | 2 | 6 | — | safe | 4:11 | 2:2 | 8 |
| 9 | A | 2 | 4 | — | safe | 8:11 | 2:2 | 7 |
| 10 | B | 2 | 7 | — | safe | 8:18 | 2:2 | 6 |
| 11 | A | 2 | 8 | — | safe | 16:18 | 2:2 | 5 |
| 12 | B | 2 | 9 | — | safe | 16:27 | 2:2 | 4 |
| 13 | A | 2 | 10 | — | safe | 26:27 | 2:2 | 3 |
| 14 | B | 2 | 11 | — | safe | 26:38 | 2:2 | 2 |
| 15 | A | 2 | 12 | 12 | safe | 38:38 | 2:2 | 1 |
期待: A38/B38、DRAW/LAST_PANEL、残り2のみ（盤面1枚）。turn14終了では2枚残存・双方被弾2、turn15で必ず決着。このfixtureの最後のpickを罠2に変更した場合、ヒントで12が安全と知っていても、Aの被弾が3回となりBが即勝利、残り2枚のまま。

追加case: G03の最後を迎える前にA/Bのどちらもヒントを使わない場合も同じ通常ルールで対戦可能。ヒントの残数は試合開始で両者各1、使用後0、再戦開始で1を確認する。数値は設計例であり、未実装のアプリを動作検証した結果ではない。

## 4. 結合・セキュリティ試験
| ID | 優先 | 操作 | 期待 |
|---|---|---|---|
| I01 | P0 | loopbackからcreate、join A/B | 各枠へ一意参加、3ロール同期 |
| I02 | P0 | create同token+IP再試行/別token | 同部屋200/別は409 |
| I03 | P0 | LANの非loopback host create / host socket | 403/FORBIDDEN |
| I04 | P0 | 同じ招待を異なるtokenで競合POST | 片方だけ200、片方INVITE_USED |
| I05 | P0 | claim成功後同tokenで再試行 | 同role200、version不変 |
| I06 | P0 | 期限境界、期限切れ、rotate前token | 期限到達が失効、再発行後だけ参加 |
| I07 | P0 | HOST/collectorでtrap.lock、Setterでcollect.lock/hint.use | WRONG_ROLEまたはBAD_PHASE、状態不変 |
| I08 | P0 | malformed token, guessed roomId, payload role偽装 | handshake/schema拒否 |
| I09 | P0 | trap.lockのwire snapshotを3接続で収集 | HOST privateTurnキーなし、Collector privateTurnにtrapキーなし、historyにも未判定罠なし |
| I10 | P0 | reveal後3接続のhistory比較 | 罠・pick・点・被弾・残存番号・ヒントが一致 |
| I11 | P0 | 同requestId・同内容のrevealを2連続 | 同versionのack、得点一回、history一件 |
| I12 | P0 | requestId再利用でpayloadだけ変更 | ID_REUSE、状態不変 |
| I13 | P0 | 同versionから異なるrevealを並行 | 1成功、他STALE_VERSION |
| I14 | P0 | stale phase/version/前matchId/別roomId | 拒否、次ターン・新roomへ影響なし |
| I15 | P0 | CHOOSEでヒント使用後collector切断検知 | presence false、操作停止、再接続syncで候補・ヒント番号・消費状態復元 |
| I16 | P0 | WAIT_REVEALでSetter切断検知 | HOSTは判定不可、復帰で罠・確定候補復元 |
| I17 | P0 | reveal commit後、ack到達前に切断 | 再接続snapshotに1結果、二重加算なし |
| I18 | P0 | 同roleの新socket接続→旧socket disconnect | 新socket active、presenceはtrue、旧操作拒否 |
| I19 | P0 | すべての状態でHOST close | room解放、token失効、他端末終了/再認証失敗 |
| I20 | P0 | rematch create新matchId、旧コマンド | 旧matchId拒否、点0/被弾0/ヒント未使用/12番号に戻る、ready再設定 |
| I21 | P0 | 非許可Host/Origin、null Origin、WS originなし | 拒否（許可済同一origin polling GETは例外） |
| I22 | P0 | size上限超過、rate超過、unknown JSON key | 拒否・応答またはtransport close、状態不変 |
| I23 | P0 | serverログ captureで通常play/authエラー | token/未公開trap/hintSafe/player名/生bodyなし |
| I24 | P0 | process再起動後旧token | ROOM_NOT_FOUND、復元不可表示 |
| I25 | P0 | claim後に同枠rotate | INVITE_USED |
| I26 | P1 | 100件のコマンドでLAN遅延計測 | p95目標300ms（PCブラウザ観測時刻基準、別端末時計の差を使わない） |
| I27 | P0 | ACKタイムアウト、sync.request, live順序競合 | 最終snapshot一致、古いversion破棄 |
| I28 | P0 | 両HTTP join requestが同playerToken | 他roleとの資格衝突拒否 |
| I29 | P0 | token保存不可 | 参加ボタン無効、弱乱数fallbackなし |
| I30 | P0 | hint.useの同requestId再送（ACK喪失） | 同versionのACK、同一hintSafe、二重消費/再抽選なし |
| I31 | P0 | 異なるrequestIdで同versionのhint.useを競合 | 1成功、他STALE_VERSION。新versionで再使用はHINT_ALREADY_USED |
| I32 | P0 | ヒント使用直後に全3socketのraw DTO/ACK収集 | 使用フラグは公開、番号はCollectorのみ（SetterとHOSTのprivates/ACK/履歴なし） |
| I33 | P0 | 終了直前にヒント残・罠を設定後close | CLOSEDに未判定の秘密なし |
| I34 | P0 | 成功で除外済み番号を次ターンにtrap.lock/draft.set | INVALID_SELECTION、状態不変 |
| I35 | P0 | 40到達/3回被弾/残1枚で判定→match.nextまたはreveal | FINISHED、以降の操作拒否・勝敗不変 |

## 5. E2E・実機試験
| ID | 優先 | シナリオ |
|---|---|---|
| E01 | P0 | PCでルーム作成→QR URLを別contextで開く→名前→ready→start。3画面のrole・盤面が一致 |
| E02 | P0 | Setterロック、Collector候補選び直し（1→2→1）、確定、判定。スマホ固有画面とホストの公開候補を確認 |
| E03 | P0 | G01の7ターンをUIで実行、40:6でA勝利。到達した瞬間FINISHED、次ターン不可 |
| E04 | P0 | G03のDRAW、rematch、再準備、先手反転、点0/被弾0/12パネル復元/ヒント残1 |
| E05 | P0 | スマホをoffline→online、別端末操作disable、再開、既確定選択保持 |
| E06 | P0 | ページreload（各phase）、既判定再生なし・罠復元はSetterのみ・ヒント番号復元はCollectorのみ |
| E07 | P0 | QR再発行/期限切れ/使用済みURLからの案内 |
| E08 | P0 | 連打、2タブ、ACK喪失、閉室時のUI |
| E09 | P1 | 320〜430px縦長、1280×720/1920×1080横長、日本語長名前、文字拡大、キーボード/スクリーンリーダー |
| E10 | P0 | G02の途中失敗で得点0・番号残存、3回目被弾で即終了、残存番号が正常 |
| E11 | P0 | ヒント確認で1回消費、他端末で安全番号非表示、候補は自分で指定、前ターンの使用分を次の自分の番で再利用不能 |
| M01 | P0 | 実PCを起動、2実スマホでQR読み込み・同一LAN on iOS Safariを最優先確認 |
| M02 | P0 | 音の許可/拒否、ミュート、iOS振動非対応でも操作可能、Android対応時は本人オプトインのみ |
| M03 | P0 | Wi-Fi切断/バックグラウンド/復帰、Safari再読込、結果の二重演出なし |
| M04 | P1 | 実対面で3〜5試合、所要時間・楽しさ・罠ヒット率・ヒント使用タイミング・先手偏りを観測 |
| M05 | P1 | PCのPrivate Wi-Fi設定と接続トラブルシュート（AP isolation、IP違い、FW）。公衆Wi-Fi利用禁止の文言も確認 |

M04の数値は設計妥当性検証であり、ゲームバランスは未保証。例えば残り2枚までヒントを温存する戦略に偏る場合は記録し、調整は利用者合意を得て別ruleIdで行う。MVPのゲーム途中に変更しない。

## 6. 実装タスク（順序・成果）
| ID | 依存 | 内容 | 完了条件 |
|---|---|---|---|
| T01 | - | npm workspaces/TS strict、Node24、React/Vite/Express/Socket.IO、CI骨格 | npm ci/build/typecheckが成功 |
| T02 | 01 | sharedルールschemaと純粋engine/scoring、RandomSource | U01〜U16/U18/U20/U22/U25〜U33の対象ケース合格 |
| T03 | 02 | RoomService、認証、REST、version、cache、projection | I01〜I14/U17/U19/U21の対応範囲合格 |
| T04 | 03 | Socket transport、presence、sync、rate/security、終了/log | 結合P0に合格 |
| T05 | 03 | Host UI、QR/参加管理、Board/Scoreboard | H01〜H05の操作可能 |
| T06 | 04,05 | Player UI、接続復帰、操作確認/ACK | P01〜P06、E01/E02/E05〜E08/E11 |
| T07 | 06 | 演出、設定、レスポンシブ、アクセシビリティ | E09/M02 |
| T08 | 02〜07 | E2E、実機確認、README運用 | テストP0すべて合格、M04レビュー |
| T09 | 08 | リリース前レビュー・タグv1.0.0 | 設計と実装差分解消、残P1明示 |

各タスクは小さなコミット/PR。docsの変更とテストを同じPRに含める。main保護設定は別途判断（自動マージなし）。APIとゲームルールはテスト先行。MVP完了後のみ安全な外部振動などの別ADRを検討する。

## 7. 起動方法（実装で提供すべき手順）
PC: Node.js 24.x LTSを用意、信頼されたネットワークで以下（初回は依存取得にインターネット必要）。

```bash
git clone https://github.com/nasu149/electric-chair.git
cd electric-chair
npm ci
npm run build
npm start
```
serverはポート3000で起動し、consoleに http://127.0.0.1:3000/host とLAN候補を表示。PCブラウザで開いてルームを作成。スマホは同一LANでQRを読み取る。名前設定・準備後、PCの開始。終了時はルーム終了ボタン→PC Ctrl+C。
ポート競合時は PORT 変更（PowerShellなら一時環境変数設定、POSIXなら PORT=3001 npm start）。LAN候補が複数なら実際のWi-Fi/有線と同じNICを選ぶ。Windowsでは家庭内プライベートネットワークでのみ該当ポート許可。QRが開けなければLAN IP、Wi-Fiゲスト分離、ファイアウォール、VPN、PCスリープを確認。実行時に外部リソース取得不要。WSL/VMはLAN側到達性が別途必要になるため初回はWindowsのNode直接起動等を推奨。LAN HTTPにつき外部公開禁止。

## 8. CI・品質
GitHub Actions: ubuntu-latest、Node24、npm ci (lockfile cache)、npm run format:check / npm run lint / npm run typecheck / npm run coverage（単体・結合） / npm run build / npm run test:e2e。Playwright chromium+webkit install --with-deps（CIのみ）。PR/push mainで実行。最小permissions contents:read。coverageを確認、engine/scoring分岐100%目標。テストレポートは失敗時に人工データのトレースのみ保存。実家/家庭ネットワークの情報や本物の生tokenをCIに送らない。CIテストはtemp localhost port、外部APIや実機なし。

## 9. レビュー時の未確認・決定事項
- 1〜12・40点・累積0点リセット・3回被弾敗北と、各自1試合1回のヒントは利用者合意済み。ヒントは本人だけに安全番号を提示する方式、同点引き分けは設計判断（未プレイ検証）。
- Node/依存パッチ版はT01で確定。iOS Safari、LAN性能、音は実装後に検証する。
- セキュアでない信頼LAN HTTP、プロセス再起動時のゲーム消失、認証tokenの完全喪失時はルーム作り直しを許容する。
- 体に電流を流す装置との連動は実装しない。スマホ振動が利用できない環境は音・視覚表示のみ。
- 既存企画の調査と新規ルールは別に管理。実装は設計01〜03の独自ゲーム仕様に従う。
