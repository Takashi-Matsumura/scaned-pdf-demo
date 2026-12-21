# 操作説明の動画づくり

操作説明の動画（1920×1080、ナレーション付き）を作るスクリプトです。撮影用のデモ環境を立て、ブラウザの操作を録画し、VOICEVOX のナレーションと合成します。動画は 3 本あり、`GUIDE` で選びます。

| `GUIDE` | 動画 | 長さ |
|---|---|---|
| `registrant`（既定） | 登録者の操作説明（スキャン → AI チェック → 目視での確認 → 申請） | 約 3 分 |
| `department` | 部署での文書管理の流れ（登録者の申請 → 確認者の確定・差し戻し・原本の廃棄の記録 → 文書検索・AI 検索 → 部署管理者の訂正・削除・廃棄の申請 → 閲覧者）。システム管理者の操作は扱わない | 約 5 分 |
| `accounting` | 経理部向け：架空の経理書類のサンプルで見る機能と動き（正常な請求書・和暦の領収書の登録 → 二重申請の警告 → スキャンの失敗 8 種の見つけ方）。部署は経理部 | 約 4 分 |

```bash
scripts/video/make-video.sh                              # .video/registrant-guide.mp4 に出力
scripts/video/make-video.sh ~/Desktop/guide.mp4
GUIDE=department scripts/video/make-video.sh             # .video/department/department-flow.mp4 に出力
GUIDE=accounting scripts/video/make-video.sh             # .video/accounting/accounting-samples.mp4 に出力
```

## 必要なもの

- このアプリの Docker イメージ（`docker-compose build` で作る `scaned-pdf-demo:latest`）
- 画像チェック用の VLM（llama-server）。撮影用のコンテナからは `http://host.docker.internal:8084` を使う（`DEMO_VLM_BASE_URL` で変更可）
- `department` では AI 検索も映すため、OCR（`:8087`）と埋め込み（`:8088`）の llama-server も使う（`DEMO_OCR_BASE_URL`・`DEMO_EMBEDDING_BASE_URL` で変更可）
- [VOICEVOX](https://voicevox.hiroshiba.jp/) のエンジン（既定 `http://127.0.0.1:50021`）
- ffmpeg、Python 3、Node.js
- Playwright のブラウザ操作ライブラリ（`playwright-core`）と Chromium
  - このリポジトリの依存には入れていません。`npx playwright install chromium` などで入れ、`PLAYWRIGHT_CORE` に `playwright-core` のパスを指定します（例: `PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core`）
  - インストール済みの Google Chrome を使うなら `PLAYWRIGHT_CHANNEL=chrome`。`department` は文書の詳細画面の PDF（ブラウザの PDF ビューア）を映すため、既定で Google Chrome を使う（Chromium では PDF が映らない）
- タイトル画面の文字には macOS のヒラギノ角ゴシックを使います

## 流れ

| スクリプト | すること |
|---|---|
| `make-video.sh` | 以下をまとめて実行し、最後に撮影用の環境を片付ける |
| `tts.py` | `narration.json` の原稿を VOICEVOX で読み上げ、手順ごとの音声と長さを作る |
| `demo-env.sh up` / `down` | 撮影用のコンテナを空のデータで起動し、架空の部署（総務部）とデモ用アカウント（登録者・確認者・部署管理者・閲覧者）を作る（`setup.mjs`）／削除する |
| `record.mjs` | 登録者としてログインし、ダミーの契約書（`samples/04-blank-p3.pdf`）を読み込んで、チェック・目視確認・ファイル名の確認・申請・部署の文書・二重申請の警告と破棄までを録画する |
| `make-demo-docs.mjs` | （`department`）架空の見積書・請求書・保守契約書・押印前の契約書（案）の PDF を作る |
| `make-accounting-docs.mjs` | （`accounting`）架空の請求書・領収書・見積書・納品書・注文書・契約書と、スキャンの失敗を仕込んだ版（16 件）を作る。`node scripts/video/make-accounting-docs.mjs <出力先>` で勉強会の配布用にも使える |
| `record-accounting.mjs` | （`accounting`）経理部の登録者として、サンプルを順に読み込んで録画する。AI の読み取りが外れたときは、画面上で正しい値に直してから申請する |
| `seed-department.mjs` | （`department`）撮影の前に、4 件の申請と 3 件の確定を済ませ、本文の読み取りを待つ（録画しない） |
| `record-department.mjs` | （`department`）4 人を切り替えながら録画する。`browser-lib.mjs` は準備と録画で共通の操作 |
| `cards.mjs` | タイトル画面とエンド画面（`department` は登場人物の画面と、役割が変わるところの区切りの画面も）を画像にする |
| `compose.py` | 最初の画面・録画・エンド画面をつなげ、ナレーションを手順の開始時刻に置いて MP4 にする。録画の中の AI の待ち時間は切り取る |

- 撮影は本番とは別のコンテナ（既定 `127.0.0.1:8021`、`DEMO_BASE_URL` で変更可）で行い、実際の書類やアカウントは使いません
- 音声・録画・デモ用アカウントのパスワードなどは作業フォルダ `.video/`（Git に入れない）に置きます
- 原稿を直すときは `narration.json`（`department` は `narration-department.json`）を、操作を変えるときは `record.mjs`（`record-department.mjs`）の手順を直します。手順の `id` は原稿と録画でそろえてください
- 画面に出る判定や AI が読み取る値は、その時の VLM の結果です。画面の文言が変わると、録画の操作（文言で要素を探している）も直す必要があります

## クレジット

ナレーションは VOICEVOX:四国めたん です（話者は `VOICEVOX_SPEAKER` で変更可。既定は 2）。VOICEVOX の利用規約により、動画にはクレジットが必要です。タイトル画面とエンド画面に入れています。話者を変えたら `cards.mjs` のクレジットも直してください。
