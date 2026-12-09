"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { documentCode } from "@/lib/docs/metadata";
import { inputClass, subButtonClass } from "../../form-ui";

export type LinkView = {
  id: number;
  direction: "out" | "in";
  relation: string;
  otherId: number;
  label: string;
};

export default function LinksPanel({
  documentId,
  links,
  relations,
  canEdit,
}: {
  documentId: number;
  links: LinkView[];
  relations: readonly string[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [to, setTo] = useState("");
  const [relation, setRelation] = useState(relations[0]);
  const [error, setError] = useState<string | null>(null);

  const call = async (url: string, method: string, body?: unknown) => {
    const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error ?? `HTTP ${res.status}`);
      return false;
    }
    setError(null);
    router.refresh();
    return true;
  };

  return (
    <section className="rounded-lg border border-neutral-300 bg-white p-4 text-sm">
      <h3 className="font-bold">関連文書</h3>
      {links.length === 0 ? (
        <p className="mt-1 text-xs text-neutral-500">ひも付いた文書はありません。</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {links.map((l) => (
            <li key={`${l.direction}-${l.id}`} className="flex items-start gap-2">
              <span className="shrink-0 rounded bg-neutral-100 px-1.5 text-xs">
                {l.direction === "out" ? l.relation : `この文書を「${l.relation}」とする文書`}
              </span>
              <Link href={`/documents/${l.otherId}`} className="text-sky-700 underline">
                {documentCode(l.otherId)}
              </Link>
              <span className="text-xs text-neutral-600">{l.label}</span>
              {canEdit && (
                <button
                  type="button"
                  className="ml-auto shrink-0 text-xs text-neutral-500 underline"
                  onClick={() => call(`/api/documents/${documentId}/links/${l.id}`, "DELETE")}
                >
                  外す
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form
          className="mt-3 flex flex-wrap items-center gap-2 border-t border-neutral-200 pt-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await call(`/api/documents/${documentId}/links`, "POST", { to, relation })) setTo("");
          }}
        >
          <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="D000123" className={`${inputClass} w-28 font-mono`} required />
          <span className="text-xs">を、この文書の</span>
          <select value={relation} onChange={(e) => setRelation(e.target.value)} className={`${inputClass} w-36`}>
            {relations.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
          <button type="submit" className={`${subButtonClass} py-1.5 text-xs`}>
            としてひも付ける
          </button>
          {error && <p className="w-full text-xs text-red-700">{error}</p>}
        </form>
      )}
    </section>
  );
}
