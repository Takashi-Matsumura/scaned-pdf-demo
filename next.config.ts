import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Docker で動かすため、必要なファイルだけを .next/standalone にまとめる
  output: "standalone",
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
