# 操作説明の動画づくり

登録者向けの操作説明の動画（約 3 分、1920×1080、ナレーション付き）を作るスクリプトです。撮影用のデモ環境を立て、ブラウザの操作を録画し、VOICEVOX のナレーションと合成します。

```bash
scripts/video/make-video.sh                 # .video/registrant-guide.mp4 に出力
scripts/video/make-video.sh ~/Desktop/guide.mp4
```

## 必要なもの

- このアプリの Docker イメージ（`docker-compose build` で作る `scaned-pdf-demo:latest`）
- 画像チェック用の VLM（llama-server）。撮影用のコンテナからは `http://host.docker.internal:8084` を使う（`DEMO_VLM_BASE_URL` で変更可）
- [VOICEVOX](https://voicevox.hiroshiba.jp/) のエンジン（既定 `http://127.0.0.1:50021`）
- ffmpeg、Python 3、Node.js
- Playwright のブラウザ操作ライブラリ（`playwright-core`）と Chromium
  - このリポジトリの依存には入れていません。`npx playwright install chromium` などで入れ、`PLAYWRIGHT_CORE` に `playwright-core` のパスを指定します（例: `PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core`）
  - インストール済みの Google Chrome を使うなら `PLAYWRIGHT_CHANNEL=chrome`
- タイトル画面の文字には macOS のヒラギノ角ゴシックを使います

## 流れ

| スクリプト | すること |
|---|---|
| `make-video.sh` | 以下をまとめて実行し、最後に撮影用の環境を片付ける |
| `tts.py` | `narration.json` の原稿を VOICEVOX で読み上げ、手順ごとの音声と長さを作る |
| `demo-env.sh up` / `down` | 撮影用のコンテナを空のデータで起動し、架空の部署とデモ用アカウントを作る（`setup.mjs`）／削除する |
| `record.mjs` | 登録者としてログインし、ダミーの契約書（`samples/04-blank-p3.pdf`）を読み込んで、チェック・目視確認・ファイル名の確認・申請・部署の文書・二重申請の警告と破棄までを録画する |
| `cards.mjs` | タイトル画面とエンド画面を画像にする |
| `compose.py` | タイトル・録画・エンド画面をつなげ、ナレーションを手順の開始時刻に置いて MP4 にする |

- 撮影は本番とは別のコンテナ（既定 `127.0.0.1:8021`、`DEMO_BASE_URL` で変更可）で行い、実際の書類やアカウントは使いません
- 音声・録画・デモ用アカウントのパスワードなどは作業フォルダ `.video/`（Git に入れない）に置きます
- 原稿を直すときは `narration.json` を、操作を変えるときは `record.mjs` の手順を直します。手順の `id` は原稿と録画でそろえてください
- 画面に出る判定や AI が読み取る値は、その時の VLM の結果です。画面の文言が変わると、録画の操作（文言で要素を探している）も直す必要があります

## クレジット

ナレーションは VOICEVOX:四国めたん です（話者は `VOICEVOX_SPEAKER` で変更可。既定は 2）。VOICEVOX の利用規約により、動画にはクレジットが必要です。タイトル画面とエンド画面に入れています。話者を変えたら `cards.mjs` のクレジットも直してください。
