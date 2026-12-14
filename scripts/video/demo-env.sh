#!/usr/bin/env bash
# 撮影用のデモ環境（本番とは別のコンテナと空のデータ）を作る・片付ける。
# 使い方: scripts/video/demo-env.sh up | down
# - up:   空のデータでコンテナを起動し、架空の部署（総務部）と、登録者・確認者・部署管理者・閲覧者のデモ用アカウントを作る
# - down: コンテナとデータを削除する
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../.." && pwd)"
WORK="${VIDEO_WORK:-$ROOT/.video}"
NAME="${DEMO_CONTAINER:-scaned-pdf-video}"
IMAGE="${DEMO_IMAGE:-scaned-pdf-demo:latest}"
BASE="${DEMO_BASE_URL:-http://127.0.0.1:8021}"
PORT="${BASE##*:}"
VOLUME="$NAME-data"

down() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker volume rm "$VOLUME" >/dev/null 2>&1 || true
}

case "${1:-}" in
  down) down; echo "撮影用のデモ環境を削除しました" ;;
  up)
    down
    mkdir -p "$WORK"
    # デモ用アカウントのパスワード（作業フォルダにだけ置く。Git には入れない）
    [ -f "$WORK/demo_pw" ] || { node -e 'console.log("Demo-" + require("crypto").randomBytes(9).toString("base64url"))' > "$WORK/demo_pw"; chmod 600 "$WORK/demo_pw"; }
    # BoX3 のボタンを映すための架空の OIDC 設定（押さないので、どこにもつながらない）
    docker run -d --name "$NAME" -p "127.0.0.1:$PORT:3000" \
      -e VLM_BASE_URL="${DEMO_VLM_BASE_URL:-http://host.docker.internal:8084}" \
      -e OCR_BASE_URL="${DEMO_OCR_BASE_URL:-http://host.docker.internal:8087}" \
      -e EMBEDDING_BASE_URL="${DEMO_EMBEDDING_BASE_URL:-http://host.docker.internal:8088}" \
      -e OWN_COMPANY_NAME="株式会社サンプル商事" \
      -e APP_BASE_URL="$BASE" -e OIDC_ISSUER=https://box3.example.invalid -e OIDC_CLIENT_ID=demo -e OIDC_CLIENT_SECRET=demo \
      -v "$VOLUME:/app/data" "$IMAGE" >/dev/null
    for _ in $(seq 1 30); do curl -sf -o /dev/null "$BASE/login" && break; sleep 1; done
    ADMIN_PW="$(docker exec "$NAME" node scripts/create-admin.mts demo-admin デモ管理者 2>/dev/null | sed -n 's/^初期パスワード: //p')"
    ADMIN_PW="$ADMIN_PW" DEMO_PW="$(cat "$WORK/demo_pw")" DEMO_BASE_URL="$BASE" node "$DIR/setup.mjs"
    ;;
  *) echo "使い方: $0 up | down"; exit 1 ;;
esac
