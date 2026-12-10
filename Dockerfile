# 社内サーバ（Colima など）で動かすためのイメージ。使い方は README の「Docker で動かす」を参照

ARG NODE_VERSION=26

# ---- 依存パッケージ（sharp などは Linux 用のバイナリが必要なため、イメージの中で入れる）----
FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ---- ビルド ----
FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ---- 実行 ----
FROM node:${NODE_VERSION}-bookworm-slim AS runner
# PDF の処理に poppler（pdfinfo / pdfimages / pdftoppm）を使う
RUN apt-get update \
  && apt-get install -y --no-install-recommends poppler-utils ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATA_ROOT=/app/data

COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# 最初のシステム管理者を作るスクリプト（node: のモジュールだけを使う）
COPY --from=build --chown=node:node /app/scripts/create-admin.mts ./scripts/create-admin.mts
COPY --from=build --chown=node:node /app/lib/db/core.ts ./lib/db/core.ts
COPY --from=build --chown=node:node /app/lib/auth/password.ts ./lib/auth/password.ts

# データベースと PDF の置き場所（ボリュームをつなぐ）
RUN mkdir -p /app/data && chown node:node /app/data
VOLUME ["/app/data"]

USER node
EXPOSE 3000
CMD ["node", "server.js"]
