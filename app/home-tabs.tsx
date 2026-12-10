"use client";

import { useState, type ReactNode } from "react";

/**
 * トップ画面のタブ（スキャンして登録 / 部署の文書）。
 * スキャン中の内容が消えないよう、切り替えても両方とも描画したまま、見えない方を隠す。
 */
export default function HomeTabs({ scan, docs, docsLabel }: { scan: ReactNode; docs: ReactNode; docsLabel: string }) {
  const [tab, setTab] = useState<"scan" | "docs">("scan");
  const tabClass = (t: typeof tab) =>
    `rounded-t-md border border-b-0 px-3 py-1.5 text-sm ${
      tab === t ? "border-neutral-300 bg-white font-semibold" : "border-transparent text-neutral-600 hover:text-neutral-900"
    }`;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="tablist" className="flex shrink-0 gap-1 border-b border-neutral-300">
        <button type="button" role="tab" aria-selected={tab === "scan"} className={tabClass("scan")} onClick={() => setTab("scan")}>
          スキャンして登録
        </button>
        <button type="button" role="tab" aria-selected={tab === "docs"} className={tabClass("docs")} onClick={() => setTab("docs")}>
          {docsLabel}
        </button>
      </div>
      <div role="tabpanel" className={tab === "scan" ? "flex min-h-0 flex-1 flex-col pt-3" : "hidden"}>
        {scan}
      </div>
      <div role="tabpanel" className={tab === "docs" ? "min-h-0 flex-1 overflow-y-auto pt-3" : "hidden"}>
        {docs}
      </div>
    </div>
  );
}
