import type { Metadata } from "next";
import "./globals.css";

// 機微な書類を扱うため、外部のフォント配信などには接続しない（システムフォントのみ）

export const metadata: Metadata = {
  title: "そのスキャンは正しい？",
  description: "スキャンした PDF の品質をローカル AI でチェックします",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ja" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
