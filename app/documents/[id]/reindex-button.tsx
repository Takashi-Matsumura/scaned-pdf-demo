"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function ReindexButton({ documentId }: { documentId?: number }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="text-xs">
      <button
        type="button"
        className="text-sky-700 underline"
        onClick={async () => {
          const res = await fetch("/api/admin/reindex", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(documentId ? { documentId } : {}),
          });
          const d = (await res.json().catch(() => ({}))) as { queued?: number; error?: string };
          setMsg(res.ok ? `${d.queued ?? 0} 件を読み直します` : (d.error ?? `HTTP ${res.status}`));
          router.refresh();
        }}
      >
        {documentId ? "読み直す" : "失敗した文書を読み直す"}
      </button>
      {msg && <span className="ml-2 text-neutral-600">{msg}</span>}
    </span>
  );
}
