# テスト仕様書・実装計画 — Pulse Grid MVP

版 0.1 / 2026-12-31 / 実装前
本書のコマンドやテスト項目はこれから実装するもの。現時点でテスト実行・実機動作確認は未実施。

## 1. テスト戦略・完了基準
- Unit (Vitest): 純粋なゲームルールと状態遷移、入力schema、得点集計、DTO projection。engine/scoringの分岐100%を目標。
- Integration (Vitest + 実Express/Socket.IO client): 実サーバーを自動起動、隔離されたroom/port、全ロールのwire messageを検証。host loopback、認証・切断・再送・競合。乱数は注入。
- E2E (Playwright Chromium + WebKit): 1つのPC相当contextと2つのモバイルcontext（独立sessionStorage）でQR相当URLより参加。UI操作で10ターン完走、再戦、エラー表示。Playwright WebKitはiOS実機と同一でないため別実機試験必要。
- Manual: Windows/macOS/Linuxのうち実利用PCと実iPhone/Android（可能な範囲）、家庭内LAN。QR、実際のSafari、音の許可、画面サイズ、接続復帰。
- MVP受入: 以下のP0が全合格、P1は問題一覧を残してレビュー。公開URL/クラウド/特別なハードがなく、PC+スマホ2台で遊べる。機密漏洩、二重得点、役割違反は未解消ならリリース不可。

## 2. 単体試験
| ID | 優先 | 項目/入力 | 期待値 |
|---|---|---|---|
| U01 | P0 | 盤面生成1000 seed相当 | 毎回C1〜C9重複なし・値multiset一致 |
| U02 | P0 | first=A/B、n=1..10 | 交互、各5回ずつ。n>=11は生成拒否 |
| U03 | P0 | 罠C5、1枚安全C9=5 | collector+5、setter変化なし、安全+1 |
| U04 | P0 | 罠C5、2枚安全C8=4/C9=5 | collector+9 |
| U05 | P0 | score=8、罠を含む2枚 | collector=5、setter+2、失敗+1、回収価値なし |
| U06 | P0 | score=0/1/2/3、hit | score=0、deltas=0/-1/-2/-3 |
| U07 | P0 | pick重複、3個、範囲外、null | 拒否、状態変更なし |
| U08 | P0 | draft空、collect.lock | INVALID_SELECTION |
| U09 | P0 | draftを空→1→2→1→空 | 公開draftの全置換、確定まで変更可 |
| U10 | P0 | trap.lock後の再lock、collect.lock後draft、RESULTからreveal | BAD_PHASE、拒否 |
| U11 | P0 | turn9、turn10のreveal | RESULT、FINISHED。最終turnのみoutcome |
| U12 | P0 | スコア A>B、A<B、A=B | outcome A/B/DRAW |
| U13 | P0 | match.next at RESULT / FINISHED | 新ターン生成 / 拒否 |
| U14 | P0 | rematch | match=null、ready=false、seat/previousFirst保持 |
| U15 | P0 | 前試合first=Aで再戦start | first=B |
| U16 | P0 | 全command×各role×全phaseの組合せ | 仕様表にないものは拒否 |
| U17 | P0 | game状態からHOST/collector/Setterを投影 | trap指定後も対象者以外のprivateTurnなし、招待/資格なし |
| U18 | P0 | history fixtureと改竄state | 正常はpass、誤差・turn欠番・role違反を不変条件で検知 |
| U19 | P0 | name空、17codepoints、制御文字、未知キー、非法hex、unsafe version | schema拒否、正常な日本語/emojiは受理 |
| U20 | P1 | frozen stateを入力してapplyCommand | 入力不変、出力のみ更新 |
| U21 | P0 | 両名readyでない/未claim/host切断 | start拒否 |
| U22 | P0 | 途中の得点差大/複数miss | 早期勝敗なし、10ターンまで継続 |
| U23 | P0 | UI許可関数 pending/role/phase/presence | 表示と操作可否一致 |
| U24 | P1 | UI namesのタグ風文字列、mix emoji | textのみ描画、HTML実行なし |

## 3. 10ターン正例（Golden test）
テスト用盤面は全ターン値を [1,1,2,2,3,3,4,4,5] に固定。ID C1〜C9の順（本番はシャッフル）。初手A固定、初期得点0:0。各行は trap.lock -> draft.set -> collect.lock -> turn.reveal -> (必要ならmatch.next) を実行。以下の結果をhistoryとstateの両方で検証。

| turn | 回収役 | 罠 | 確定候補 | 判定 | ΔA | ΔB | 累積A | 累積B |
|---:|---|---|---|---|---:|---:|---:|---:|
| 1 | A | C5 | C8,C9 | safe | 9 | 0 | 9 | 0 |
| 2 | B | C1 | C9 | safe | 0 | 5 | 9 | 5 |
| 3 | A | C9 | C8,C9 | hit | -3 | 2 | 6 | 7 |
| 4 | B | C5 | C5 | hit | 2 | -3 | 8 | 4 |
| 5 | A | C1 | C9 | safe | 5 | 0 | 13 | 4 |
| 6 | B | C1 | C7,C9 | safe | 0 | 9 | 13 | 13 |
| 7 | A | C3 | C3 | hit | -3 | 2 | 10 | 15 |
| 8 | B | C9 | C1,C2 | safe | 0 | 2 | 10 | 17 |
| 9 | A | C7 | C8,C9 | safe | 9 | 0 | 19 | 17 |
| 10 | B | C9 | C2 | safe | 0 | 1 | 19 | 18 |

期待: FINISHED、勝者A、history.length=10、A safe3/miss2、B safe4/miss1。turn10の候補のみC3に変えた別fixtureは19:19のDRAW。盤面値だけでなくmatchId/turnNumber、picks順正規化、deltas/scoresAfterを比較する。

## 4. 結合・セキュリティ試験
| ID | 優先 | 操作 | 期待 |
|---|---|---|---|
| I01 | P0 | loopbackからcreate、join A/B | 各枠へ一意参加、3ロール同期 |
| I02 | P0 | create同token+IP再試行/別token | 同部屋200/別は409 |
| I03 | P0 | LANの非loopback host create / host socket | 403/FORBIDDEN |
| I04 | P0 | 同じ招待を異なるtokenで競合POST | 片方だけ200、片方INVITE_USED |
| I05 | P0 | claim成功後同tokenで再試行 | 同role200、version不変 |
| I06 | P0 | 期限境界、期限切れ、rotate前token | 期限到達が失効、再発行後だけ参加 |
| I07 | P0 | HOST/collectorでtrap.lock、Setterでcollect.lock | WRONG_ROLEまたはBAD_PHASE、状態不変 |
| I08 | P0 | malformed token, guessed roomId, payload role偽装 | handshake/schema拒否 |
| I09 | P0 | trap.lockのwire snapshotを3接続で収集 | HOST/collector JSONのprivateTurnキー不存在、historyにも未判定罠なし |
| I10 | P0 | reveal後3接続のhistory比較 | 罠・picks・点が一致 |
| I11 | P0 | 同requestId・同内容のrevealを2連続 | 同versionのack、得点一回、history一件 |
| I12 | P0 | requestId再利用でpayloadだけ変更 | ID_REUSE、状態不変 |
| I13 | P0 | 同versionから異なるrevealを並行 | 1成功、他STALE_VERSION |
| I14 | P0 | stale phase/version/前matchId/別roomId | 拒否、次ターン・新roomへ影響なし |
| I15 | P0 | CHOOSEでcollector切断検知 | presence false、判定停止、再接続syncで候補復元 |
| I16 | P0 | WAIT_REVEALでSetter切断検知 | HOSTは判定不可、復帰で罠・確定候補復元 |
| I17 | P0 | reveal commit後、ack到達前に切断 | 再接続snapshotに1結果、二重加算なし |
| I18 | P0 | 同roleの新socket接続→旧socket disconnect | 新socket active、presenceはtrue、旧操作拒否 |
| I19 | P0 | すべての状態でHOST close | room解放、token失効、他端末終了/再認証失敗 |
| I20 | P0 | rematch create新matchId、旧コマンド | 旧matchId拒否、点0、ready再設定 |
| I21 | P0 | 非許可Host/Origin、null Origin、WS originなし | 拒否（許可済同一origin polling GETは例外） |
| I22 | P0 | size上限超過、rate超過、unknown JSON key | 拒否・応答またはtransport close、状態不変 |
| I23 | P0 | serverログ captureで通常play/authエラー | token/未公開trap/player名/生bodyなし |
| I24 | P0 | process再起動後旧token | ROOM_NOT_FOUND、復元不可表示 |
| I25 | P0 | claim後に同枠rotate | INVITE_USED |
| I26 | P1 | 100件のコマンドでLAN遅延計測 | p95目標300ms（PCブラウザ観測時刻基準、別端末時計の差を使わない） |
| I27 | P0 | ACKタイムアウト、sync.request, live順序競合 | 最終snapshot一致、古いversion破棄 |
| I28 | P0 | 両HTTP join requestが同playerToken | 他roleとの資格衝突拒否 |
| I29 | P0 | token保存不可 | 参加ボタン無効、弱乱数fallbackなし |

## 5. E2E・実機試験
| ID | 優先 | シナリオ |
|---|---|---|
| E01 | P0 | PCでルーム作成→QR URLを別contextで開く→名前→ready→start。3画面のrole・盤面が一致 |
| E02 | P0 | Setterロック、Collector候補選び直し（1→2→1）、確定、判定。スマホ固有画面とホストの公開候補を確認 |
| E03 | P0 | Golden testと同じ操作をUIで10ターン完走、最終得点19:18、履歴10、先手交互 |
| E04 | P0 | final DRAW、rematch、再準備、先手反転、点0 |
| E05 | P0 | スマホをoffline→online、別端末操作disable、再開、既確定選択保持 |
| E06 | P0 | ページreload（各phase）、既判定再生なし・秘密復元はSetterのみ |
| E07 | P0 | QR再発行/期限切れ/使用済みURLからの案内 |
| E08 | P0 | 連打、2タブ、ACK喪失、閉室時のUI |
| E09 | P1 | 320〜430px縦長、1280×720/1920×1080横長、日本語長名前、文字拡大、キーボード/スクリーンリーダー |
| M01 | P0 | 実PCを起動、2実スマホでQR読み込み・同一LAN on iOS Safariを最優先確認 |
| M02 | P0 | 音の許可/拒否、ミュート、iOS振動非対応でも操作可能、Android対応時は本人オプトインのみ |
| M03 | P0 | Wi-Fi切断/バックグラウンド/復帰、Safari再読込、結果の二重演出なし |
| M04 | P1 | 実対面で3〜5試合、所要時間・楽しさ・罠ヒット率・1/2枚選択割合・先手偏りを観測 |
| M05 | P1 | PCのPrivate Wi-Fi設定と接続トラブルシュート（AP isolation、IP違い、FW）。公衆Wi-Fi利用禁止の文言も確認 |

M04の数値は設計妥当性検証であり、ゲームバランスは未保証。例えば多くの回収役が常に2枚を選ぶ/低価値が無意味などなら独自ルールの調整案をレビューし、新ruleIdにする。MVPのゲーム途中に変更しない。

## 6. 実装タスク（順序・成果）
| ID | 依存 | 内容 | 完了条件 |
|---|---|---|---|
| T01 | - | npm workspaces/TS strict、Node24、React/Vite/Express/Socket.IO、CI骨格 | npm ci/build/typecheckが成功 |
| T02 | 01 | sharedルールschemaと純粋engine/scoring、RandomSource | U01〜U16/U18/U20/U22合格 |
| T03 | 02 | RoomService、認証、REST、version、cache、projection | I01〜I14/U17/U19/U21の対応範囲合格 |
| T04 | 03 | Socket transport、presence、sync、rate/security、終了/log | 結合P0に合格 |
| T05 | 03 | Host UI、QR/参加管理、Board/Scoreboard | H01〜H05の操作可能 |
| T06 | 04,05 | Player UI、接続復帰、操作確認/ACK | P01〜P06、E01/E02/E05〜E08 |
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
GitHub Actions: ubuntu-latest、Node24、npm ci (lockfile cache)、npm run lint / npm run typecheck / npm run test:unit / npm run test:integration / npm run build / npm run test:e2e。Playwright chromium+webkit install --with-deps（CIのみ）。PR/push mainで実行。最小permissions contents:read。coverageを確認、engine/scoring分岐100%目標。テストレポートは失敗時に人工データのトレースのみ保存。実家/家庭ネットワークの情報や本物の生tokenをCIに送らない。CIテストはtemp localhost port、外部APIや実機なし。

## 9. レビュー時の未確認・決定事項
- ゲームの値配分、減点3、罠役+2、10ターン、同点引き分けは独自設計値（未プレイ検証）。
- Node/依存パッチ版はT01で確定。iOS Safari、LAN性能、音は実装後に検証する。
- セキュアでない信頼LAN HTTP、プロセス再起動時のゲーム消失、認証tokenの完全喪失時はルーム作り直しを許容する。
- 体に電流を流す装置との連動は実装しない。スマホ振動が利用できない環境は音・視覚表示のみ。
- 既存企画の調査と新規ルールは別に管理。実装は設計01〜03の独自ゲーム仕様に従う。
