# Pulse Grid — electric-chair

PCを共通スクリーンにして、2台のスマートフォンで遊ぶ家庭内LAN専用のオリジナル心理戦ゲームです。インターネット公開・アカウント・専用コントローラー・データベースは不要です。

## 遊び方

1. 回収役と罠役に分かれ、同じ盤面の1〜12の番号を使います。
2. 罠役は残っている番号1つに秘密の罠を確定。回収役は番号を1つ選んで確定します（確定前の候補は公開）。
3. 罠役が判定します。安全なら回収役の得点に番号分を加算し、番号を盤面から除外。ハズレなら回収役の得点を0に戻し、被弾を1回増やします。ハズレの番号は残ります。
4. 回収役と罠役を毎ターン交代。先に40点以上で勝利、被弾3回で敗北。残り1枚になった場合は得点比較（同点は引き分け）。
5. 独自ルール：各プレイヤーは1試合に1回だけ、回収役のときに安全な番号を1つ、本人のスマホだけで確認できます。自動選択はされません。

刺激は画面、非音楽の電子効果音、端末が対応している場合だけの振動です。電気ショック装置との接続や人体への通電は行いません。効果音・振動をオフにできます。

## 必要なもの

- PC（Windows/macOS/Linux）、Node.js 24.x（npm 同梱）、Git
- スマートフォン2台のブラウザ（Safari/Chrome）
- PCとスマホが同じ信頼できる家庭内ネットワークに接続されていること

## インストール・起動

```bash
git clone https://github.com/nasu149/electric-chair.git
cd electric-chair
# PRレビュー中の場合は、実装があるブランチを取得する
# git switch docs/initial-design
npm ci
npm run build
npm start
```

1. PC上で **http://127.0.0.1:3000/host** を開く。
2. PCのWi-FiにつながっているプライベートIPv4を選択し、ルーム作成。
3. それぞれのスマホで A/B の異なる招待QRを読み取る。表示名を保存し、「準備完了」を押す。
4. PCから「対戦開始」。各ターンはスマホで罠設定、選択、判定、PCで次のターンへ進む。
5. 終了後は「再戦」または「部屋を終了」。再戦時は準備完了を押し直し、先手と後手が交代します。

接続できない場合は、同じWi-Fi、PCのIP選択、OSファイアウォールのプライベートネットワークでのTCP 3000許可、ゲストWi-Fiの端末間通信制限、VPN／仮想NICの選択を確認してください。ファイアウォール全体の無効化やルーターのポート転送は不要です。ポートを変更するなら `PORT` を設定して起動し、表示されたURLを使用します。

- PowerShell: `$env:PORT='3100'; npm start`
- bash: `PORT=3100 npm start`

## システム構成

```mermaid
flowchart LR
    A[スマホ A] -->|HTTP / Socket.IO| S[PC Node.js サーバー]
    B[スマホ B] -->|HTTP / Socket.IO| S
    H[PC ブラウザ] -->|ループバック| S
    S --> E[ゲームルール・状態管理]
    E --> P[ロール別公開データ生成]
    P --> S
```

| パッケージ | 責務 |
|---|---|
| `packages/shared` | 型、ルール定数、Zodスキーマ、エラーコード |
| `packages/server` | Express / Socket.IO、認証、状態機械、判定、公開範囲管理 |
| `packages/web` | React / Vite、PCとスマホのレスポンシブUI、QR、再接続、演出 |
| `tests/e2e` | Playwrightの3ブラウザセッション対戦試験 |

サーバー側だけが正本です。罠・ヒントは必要なロールだけに配信し、招待は1回限り（15分有効）。確定操作の競合・再送はバージョンとリクエストIDで保護します。スマホの同一タブをリロードすれば認証を保持して再同期します。別タブに移動した場合やタブを閉じた場合、元の認証が保存されないことがあります。

**運用境界：** HTTPの家庭内LAN専用であり、通信は暗号化されません。信頼できないネットワーク、WAN公開、ポート転送、リバースプロキシでの公開はサポートしません。ホスト操作はPC自身（ループバック）に限定されます。1プロセス1部屋、データはメモリ保持で、サーバー停止・再起動で失われます。iOSなど振動API非対応端末では画面と効果音のみになります。

## 開発・試験

```bash
npm run format:check
npm run lint
npm run typecheck
npm test                 # 単体 + 結合
npm run coverage         # domain/serviceのカバレッジ
npm run build
npx playwright install chromium webkit
npm run test:e2e         # Chromium + WebKit（Linuxで不足する依存は --with-deps）
```

PC内での開発時は `npm run dev` でVite（127.0.0.1:5173）とサーバーが起動します。実際の3端末試験は本番ビルド＋`npm start` を使います。

| 設定 | デフォルト | 説明 |
|---|---|---|
| `PORT` | `3000` | HTTP / Socket.IO 共通ポート |
| `BIND_HOST` | `0.0.0.0` | `127.0.0.1` でループバック閉域（通常はスマホ接続不可） |
| `LAN_IP` | 自動検出 | PCの候補IPv4の1つへの固定 |
| `LOG_LEVEL` | `info` | `debug/info/warn/error` |

`NODE_ENV=test TEST_MODE=true` は自動試験専用。家庭内での通常運用には設定しないでください。

## 文書

- [公開ルール調査](docs/00-rule-research.md)
- [基本設計書](docs/01-basic-design.md)
- [詳細設計書](docs/02-detailed-design.md)
- [通信・データ設計書](docs/03-protocol-design.md)
- [テスト仕様・実装計画](docs/04-test-and-implementation.md)
- [実装報告・残作業](docs/05-implementation-report.md)

既存の固有の名称・画面・音源・素材は使っていません。
