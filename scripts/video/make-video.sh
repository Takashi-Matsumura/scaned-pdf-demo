#!/usr/bin/env bash
# 操作説明の動画を作る（撮影用のデモ環境の起動 → ナレーション → 録画 → 合成 → 片付け）。
# 使い方: scripts/video/make-video.sh [出力先.mp4]
#   GUIDE=registrant（既定）… 登録者の操作説明
#   GUIDE=department      … 部署での文書管理の流れ（登録者・確認者・部署管理者・閲覧者）
#   GUIDE=accounting      … 経理部向け：サンプルの書類で見る機能と動き（正常な登録・二重申請・スキャンの失敗）
# 詳しくは scripts/video/README.md を参照。
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../.." && pwd)"
export GUIDE="${GUIDE:-registrant}"
case "$GUIDE" in
  registrant) WORK_DEFAULT="$ROOT/.video"; NAME="registrant-guide"; export NARRATION="narration.json"; RECORD="record.mjs" ;;
  department) WORK_DEFAULT="$ROOT/.video/department"; NAME="department-flow"; export NARRATION="narration-department.json"; RECORD="record-department.mjs" ;;
  accounting) WORK_DEFAULT="$ROOT/.video/accounting"; NAME="accounting-samples"; export NARRATION="narration-accounting.json"; RECORD="record-accounting.mjs"
    export DEMO_DEPT_CODE="${DEMO_DEPT_CODE:-ACCT}" DEMO_DEPT_NAME="${DEMO_DEPT_NAME:-経理部}" ;;
  *) echo "GUIDE は registrant・department・accounting のいずれかです"; exit 1 ;;
esac
export VIDEO_WORK="${VIDEO_WORK:-$WORK_DEFAULT}"
export DEMO_BASE_URL="${DEMO_BASE_URL:-http://127.0.0.1:8021}"
export VOICEVOX_URL="${VOICEVOX_URL:-http://127.0.0.1:50021}"
OUT="${1:-$VIDEO_WORK/$NAME.mp4}"
mkdir -p "$VIDEO_WORK"

# ---- 前提の確認 ----
command -v ffmpeg >/dev/null || { echo "ffmpeg が必要です（brew install ffmpeg）"; exit 1; }
command -v docker >/dev/null || { echo "docker が必要です"; exit 1; }
docker image inspect "${DEMO_IMAGE:-scaned-pdf-demo:latest}" >/dev/null 2>&1 || { echo "イメージ ${DEMO_IMAGE:-scaned-pdf-demo:latest} がありません。先に docker-compose build を実行してください"; exit 1; }
curl -sf "$VOICEVOX_URL/version" >/dev/null || { echo "VOICEVOX（$VOICEVOX_URL）に接続できません"; exit 1; }
node -e 'require(process.env.PLAYWRIGHT_CORE || "playwright-core")' 2>/dev/null || { echo "playwright-core が見つかりません。PLAYWRIGHT_CORE に playwright-core のパスを指定してください（README 参照）"; exit 1; }
[ -f "$ROOT/samples/04-blank-p3.pdf" ] || (cd "$ROOT" && npm run samples >/dev/null)

# ---- 作る ----
echo "1/5 ナレーション（VOICEVOX）"
python3 "$DIR/tts.py"
echo "2/5 撮影用のデモ環境"
"$DIR/demo-env.sh" up
trap '"$DIR/demo-env.sh" down' EXIT
if [ "$GUIDE" = department ]; then
  echo "    ダミーの書類と、撮影の前に済ませておく申請・確定"
  node "$DIR/make-demo-docs.mjs"
  node "$DIR/seed-department.mjs"
elif [ "$GUIDE" = accounting ]; then
  echo "    経理書類のサンプル"
  node "$DIR/make-accounting-docs.mjs" >/dev/null
fi
echo "3/5 録画（数分かかります）"
node "$DIR/$RECORD"
echo "4/5 タイトル・エンド画面"
node "$DIR/cards.mjs"
echo "5/5 合成"
python3 "$DIR/compose.py" "$OUT"
echo "できました: $OUT"
