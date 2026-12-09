import Link from "next/link";
import { Suspense } from "react";
import { requirePageUser } from "@/lib/auth/session";
import { audit } from "@/lib/db";
import { indexerSummary, kickIndexer } from "@/lib/ai/indexer";
import { answerQuestion, keywordSearch, semanticSearch, type Hit } from "@/lib/ai/search";
import AppHeader from "../app-header";
import { buttonClass, inputClass, Loading } from "../form-ui";

type Mode = "keyword" | "semantic" | "ask";
const MODES: Array<{ key: Mode; label: string; hint: string }> = [
  { key: "keyword", label: "キーワード", hint: "本文にその語が書かれているページを探します（空白で区切ると、すべてを含むページ）" },
  { key: "semantic", label: "意味で探す", hint: "言い回しが違っても、内容の近いページを探します" },
  { key: "ask", label: "質問する", hint: "登録済みの文書の本文をもとに、AI が答えます。根拠の文書とページを必ず確かめてください" },
];

export default function SearchPage({ searchParams }: PageProps<"/search">) {
  return (
    <main className="flex w-full flex-1 flex-col px-4 py-4">
      <Suspense fallback={<Loading />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

function one(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v)?.trim().slice(0, 500) ?? "";
}

async function Content({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser();
  const raw = await searchParams;
  const q = one(raw.q);
  const mode: Mode = MODES.find((m) => m.key === one(raw.mode))?.key ?? "keyword";
  kickIndexer();
  const s = indexerSummary();
  const pending = (s.queued ?? 0) + (s.running ? 1 : 0);

  return (
    <>
      <AppHeader user={user} current="search" />
      <div className="mx-auto w-full max-w-4xl space-y-4">
        <form className="space-y-3 rounded-lg border border-neutral-300 bg-white p-4" action="/search">
          <div className="flex flex-wrap gap-4 text-sm">
            {MODES.map((m) => (
              <label key={m.key} className="flex items-center gap-1.5">
                <input type="radio" name="mode" value={m.key} defaultChecked={m.key === mode} />
                {m.label}
              </label>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              name="q"
              defaultValue={q}
              maxLength={500}
              placeholder="例：自動更新の条項がある契約 / 解約の通知期限は？"
              className={inputClass}
              autoFocus
            />
            <button type="submit" className={`${buttonClass} shrink-0`}>
              検索
            </button>
          </div>
          <p className="text-xs text-neutral-500">{MODES.find((m) => m.key === mode)?.hint}</p>
          <p className="text-xs text-neutral-500">
            対象は登録済みの文書の本文（スキャン画像から読み取った文字）です。本文を読み取った文書：{s.done ?? 0} 件
            {pending > 0 && `（読み取り中・待ち：${pending} 件）`}
            {(s.error ?? 0) > 0 && <span className="text-red-700">（読み取りに失敗：{s.error} 件）</span>}
            。AI の処理はすべて社内のサーバの中で行います。
          </p>
        </form>

        {q && (
          <Suspense key={`${mode}:${q}`} fallback={<Loading />}>
            <Results userId={user.id} mode={mode} q={q} />
          </Suspense>
        )}
      </div>
    </>
  );
}

type Outcome =
  | { kind: "answer"; answer: string; sources: Hit[] }
  | { kind: "hits"; hits: Hit[] }
  | { kind: "error" };

async function run(userId: number, mode: Mode, q: string): Promise<Outcome> {
  try {
    if (mode === "ask") {
      const { answer, sources } = await answerQuestion(q);
      audit("ai_search", userId, null, { mode, q, sources: sources.map((h) => `${h.code}:${h.page}`) });
      return { kind: "answer", answer, sources };
    }
    const hits = mode === "semantic" ? await semanticSearch(q) : keywordSearch(q);
    audit("ai_search", userId, null, { mode, q, count: hits.length });
    return { kind: "hits", hits };
  } catch (e) {
    console.error(e);
    return { kind: "error" };
  }
}

async function Results({ userId, mode, q }: { userId: number; mode: Mode; q: string }) {
  const r = await run(userId, mode, q);
  if (r.kind === "error") {
    return (
      <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
        検索に失敗しました。AI のサーバ（ベクトル化・言語モデル）が動いているかを管理者に確認してください。
      </p>
    );
  }
  if (r.kind === "answer") {
    return (
      <div className="space-y-4">
        <section className="rounded-lg border border-sky-300 bg-sky-50 p-4">
          <h2 className="mb-2 text-sm font-bold">AI の回答</h2>
          <p className="whitespace-pre-wrap text-sm leading-relaxed">
            <Cited text={r.answer} sources={r.sources} />
          </p>
          <p className="mt-3 text-xs text-neutral-600">
            AI の回答は誤ることがあります。判断に使う前に、下の根拠の文書で原文を確かめてください。
          </p>
        </section>
        {r.sources.length > 0 && /\[\d{1,2}\]/.test(r.answer) && <HitList title="根拠にした本文" hits={r.sources} numbered />}
      </div>
    );
  }
  return r.hits.length === 0 ? (
    <p className="text-sm text-neutral-600">見つかりませんでした。</p>
  ) : (
    <HitList title={`${r.hits.length} 件のページ`} hits={r.hits} showScore={mode === "semantic"} />
  );
}

/** 回答中の [1] などを、根拠の文書へのリンクにする */
function Cited({ text, sources }: { text: string; sources: Hit[] }) {
  return text.split(/(\[\d{1,2}\])/).map((part, i) => {
    const m = /^\[(\d{1,2})\]$/.exec(part);
    const h = m ? sources[Number(m[1]) - 1] : undefined;
    return h ? (
      <Link key={i} href={`/documents/${h.documentId}`} className="text-sky-700 underline" title={`${h.code} ${h.page}ページ目`}>
        {part}
      </Link>
    ) : (
      <span key={i}>{part}</span>
    );
  });
}

function Highlighted({ text }: { text: string }) {
  return text.split(/(\u0001[^\u0002]*\u0002)/).map((part, i) =>
    part.startsWith("\u0001") ? (
      <mark key={i} className="bg-amber-200">
        {part.slice(1, -1)}
      </mark>
    ) : (
      <span key={i}>{part}</span>
    ),
  );
}

function HitList({ title, hits, numbered, showScore }: { title: string; hits: Hit[]; numbered?: boolean; showScore?: boolean }) {
  return (
    <section className="rounded-lg border border-neutral-300 bg-white">
      <h2 className="border-b border-neutral-200 px-4 py-2 text-sm font-bold">{title}</h2>
      <ol className="divide-y divide-neutral-100">
        {hits.map((h, i) => (
          <li key={`${h.documentId}-${h.page}-${i}`} className="px-4 py-3 text-sm">
            <div className="flex flex-wrap items-baseline gap-x-2">
              {numbered && <span className="font-bold">[{i + 1}]</span>}
              <Link href={`/documents/${h.documentId}`} className="font-mono text-sky-700 underline">
                {h.code}
              </Link>
              <span className="text-xs text-neutral-500">{h.page}ページ目</span>
              <span className="font-semibold">{h.title || h.docType}</span>
              <span className="text-xs text-neutral-600">
                {h.counterparty}・{h.txnDate}・{h.departmentName}
              </span>
              {showScore && <span className="ml-auto text-xs tabular-nums text-neutral-400">近さ {h.score.toFixed(2)}</span>}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-neutral-700">
              <Highlighted text={h.snippet} />
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
