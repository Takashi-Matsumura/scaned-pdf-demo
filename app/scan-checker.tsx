"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Issue, Job, PageResult, Verdict } from "@/lib/scan/types";
import { PageImage, mark, numberIssues } from "./page-image";
import PageViewer from "./page-viewer";
import Link from "next/link";
import { documentCode } from "@/lib/docs/metadata";
import RegisterPanel, { type RegisterContext } from "./register-panel";
import { reviewItems, reviewKey, type ReviewItem } from "@/lib/scan/review";

type Entry =
  | { key: string; fileName: string; state: "uploading" }
  | { key: string; fileName: string; state: "failed"; error: string }
  | { key: string; fileName: string; state: "tracking"; job: Job | null; id: string };

/** 画面に出す判定。「要確認」の指摘をすべて目視で確認したら reviewed（問題なし）として表示する */
type Shown = Verdict | "reviewed";

const VERDICT_LABEL: Record<Shown, string> = {
  pending: "判定中",
  ok: "OK",
  warn: "要確認",
  ng: "再スキャン",
  reviewed: "問題なし",
};

const VERDICT_STYLE: Record<Shown, string> = {
  pending: "bg-neutral-200 text-neutral-700",
  ok: "bg-emerald-100 text-emerald-800",
  warn: "bg-amber-100 text-amber-900",
  ng: "bg-red-600 text-white",
  reviewed: "bg-emerald-100 text-emerald-800",
};

const BORDER_STYLE: Record<Shown, string> = {
  pending: "border-neutral-300",
  ok: "border-emerald-400",
  warn: "border-amber-400",
  ng: "border-red-500",
  reviewed: "border-emerald-400",
};

/** ページの「要確認」の指摘のキー */
function pageReviewKeys(page: PageResult): string[] {
  return page.issues.flatMap((issue, i) => (issue.severity === "warn" ? [reviewKey(page.page, i, issue)] : []));
}

function shownPageVerdict(page: PageResult, reviewed: Set<string>): Shown {
  if (page.verdict !== "warn") return page.verdict;
  const keys = pageReviewKeys(page);
  return keys.length > 0 && keys.every((k) => reviewed.has(k)) ? "reviewed" : "warn";
}

function shownJobVerdict(job: Job, reviewed: Set<string>): Shown {
  if (job.verdict !== "warn" || job.status !== "done") return job.verdict;
  const items = reviewItems(job);
  return items.length > 0 && items.every((it) => reviewed.has(it.key)) ? "reviewed" : "warn";
}

function Badge({ verdict }: { verdict: Shown }) {
  return (
    <span className={`inline-block shrink-0 rounded px-2 py-0.5 text-xs font-bold ${VERDICT_STYLE[verdict]}`}>
      {VERDICT_LABEL[verdict]}
    </span>
  );
}

function entryVerdict(e: Entry): Verdict {
  if (e.state === "failed") return "ng";
  if (e.state === "uploading") return "pending";
  return e.job?.verdict ?? "pending";
}

export default function ScanChecker({ registerContext }: { registerContext: RegisterContext }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  /** ファイルごとの「目視で確認した」指摘（ファイルを切り替えても残す） */
  const [reviews, setReviews] = useState<Record<string, string[]>>({});
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const sources = useRef(new Map<string, EventSource>());

  useEffect(() => {
    const map = sources.current;
    return () => {
      for (const es of map.values()) es.close();
    };
  }, []);

  const update = useCallback((key: string, next: Entry) => {
    setEntries((prev) => prev.map((e) => (e.key === key ? next : e)));
  }, []);

  const track = useCallback(
    (key: string, fileName: string, id: string) => {
      const es = new EventSource(`/api/jobs/${id}/events`);
      sources.current.set(key, es);
      es.addEventListener("job", (ev) => {
        const job = JSON.parse((ev as MessageEvent<string>).data) as Job;
        update(key, { key, fileName, state: "tracking", job, id });
        const settled =
          job.status !== "processing" && job.extraction.status !== "waiting" && job.extraction.status !== "running";
        if (settled) {
          es.close();
          sources.current.delete(key);
        }
      });
      es.onerror = () => {
        // 完了後にサーバが接続を閉じた場合も onerror が呼ばれるため、閉じるだけにする
        es.close();
        sources.current.delete(key);
      };
    },
    [update],
  );

  const upload = useCallback(
    async (files: FileList | File[]) => {
      let first = true;
      for (const file of Array.from(files)) {
        const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        setEntries((prev) => [...prev, { key, fileName: file.name, state: "uploading" }]);
        // 投入した最初のファイルをすぐ確認画面に出す
        if (first) setSelectedKey(key);
        first = false;
        try {
          const body = new FormData();
          body.append("file", file);
          const res = await fetch("/api/jobs", { method: "POST", body });
          const data = (await res.json()) as { id?: string; error?: string };
          if (!res.ok || !data.id) throw new Error(data.error ?? `HTTP ${res.status}`);
          update(key, { key, fileName: file.name, state: "tracking", job: null, id: data.id });
          track(key, file.name, data.id);
        } catch (e) {
          update(key, {
            key,
            fileName: file.name,
            state: "failed",
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }
    },
    [track, update],
  );

  const router = useRouter();
  const markRegistered = useCallback(
    (key: string, documentId: number) => {
      setEntries((prev) =>
        prev.map((e) =>
          e.key === key && e.state === "tracking" && e.job
            ? { ...e, job: { ...e.job, registeredDocumentId: documentId } }
            : e,
        ),
      );
      // トップ画面の「部署の文書」に申請した文書がすぐ出るよう、サーバ側の表示だけ取り直す（スキャン中の内容は残る）
      router.refresh();
    },
    [router],
  );

  /** 申請しないスキャンを破棄して一覧から外す（サーバのチェック結果も消す）。失敗したらエラー文を返す */
  const discardEntry = async (key: string, jobId: string): Promise<string | null> => {
    const res = await fetch(`/api/jobs/${jobId}`, { method: "DELETE" });
    if (!res.ok) return String(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`);
    sources.current.get(key)?.close();
    sources.current.delete(key);
    setEntries((prev) => prev.filter((e) => e.key !== key));
    setReviews((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setSelectedKey(null);
    return null;
  };

  const selected = entries.find((e) => e.key === selectedKey) ?? entries[entries.length - 1] ?? null;
  const hasEntries = entries.length > 0;

  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: () => setDragging(false),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      if (e.dataTransfer.files.length > 0) void upload(e.dataTransfer.files);
    },
  };

  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept="application/pdf,.pdf"
      multiple
      className="hidden"
      onChange={(e) => {
        if (e.target.files) void upload(e.target.files);
        e.target.value = "";
      }}
    />
  );

  if (!hasEntries) {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") inputRef.current?.click();
        }}
        {...dropHandlers}
        className={`flex flex-1 cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-24 text-center transition-colors ${
          dragging ? "border-sky-500 bg-sky-50" : "border-neutral-300 bg-white hover:border-neutral-400"
        }`}
      >
        <p className="text-lg font-medium">スキャンした PDF をここにドロップ</p>
        <p className="mt-1 text-sm text-neutral-500">またはクリックして選択（複数可・1ファイル 100MB まで）</p>
        {fileInput}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" {...dropHandlers}>
      {/* ファイルの切り替えと追加 */}
      <div className="flex shrink-0 items-center gap-2 overflow-x-auto">
        {entries.map((e) => (
          <button
            key={e.key}
            type="button"
            onClick={() => setSelectedKey(e.key)}
            className={`flex max-w-72 shrink-0 items-center gap-2 rounded-md border px-3 py-1.5 text-sm ${
              selected?.key === e.key
                ? "border-neutral-800 bg-white font-semibold"
                : "border-neutral-300 bg-neutral-50 hover:bg-white"
            }`}
          >
            <Badge
              verdict={
                e.state === "tracking" && e.job ? shownJobVerdict(e.job, new Set(reviews[e.key] ?? [])) : entryVerdict(e)
              }
            />
            <span className="truncate">{e.fileName}</span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className={`ml-auto shrink-0 rounded-md border border-dashed px-3 py-1.5 text-sm ${
            dragging ? "border-sky-500 bg-sky-50" : "border-neutral-400 bg-white hover:border-neutral-600"
          }`}
        >
          ＋ PDF を追加（ドロップ可）
        </button>
        {fileInput}
      </div>

      {selected && (
        <Workspace
          key={selected.key}
          entry={selected}
          registerContext={registerContext}
          onRegistered={(id) => markRegistered(selected.key, id)}
          onDiscard={selected.state === "tracking" ? () => discardEntry(selected.key, selected.id) : undefined}
          reviewed={new Set(reviews[selected.key] ?? [])}
          onToggleReview={(key, on) =>
            setReviews((prev) => {
              const next = new Set(prev[selected.key] ?? []);
              if (on) next.add(key);
              else next.delete(key);
              return { ...prev, [selected.key]: [...next] };
            })
          }
        />
      )}
    </div>
  );
}

/** 1ファイル分の確認画面（左：拡大ページ、右：チェック結果） */
function Workspace({
  entry,
  registerContext,
  onRegistered,
  onDiscard,
  reviewed,
  onToggleReview,
}: {
  entry: Entry;
  registerContext: RegisterContext;
  onRegistered: (documentId: number) => void;
  onDiscard?: () => Promise<string | null>;
  reviewed: Set<string>;
  onToggleReview: (key: string, on: boolean) => void;
}) {
  const [pageNo, setPageNo] = useState(1);
  const [mode, setMode] = useState<"result" | "register">("result");
  const [navigated, setNavigated] = useState(false);

  const job = entry.state === "tracking" ? entry.job : null;
  const pages = job?.pages ?? [];
  const page = pages.find((p) => p.page === pageNo) ?? pages[0] ?? null;

  const goTo = useCallback((n: number) => {
    setNavigated(true);
    setPageNo(n);
  }, []);

  // チェック完了時、まだページを操作していなければ最初の問題ページを表示する
  const done = job?.status === "done";
  const firstProblem = pages.find((p) => p.verdict === "ng") ?? pages.find((p) => p.verdict === "warn");
  const firstProblemPage = firstProblem?.page ?? null;
  const [autoJumped, setAutoJumped] = useState(false);
  if (done && !navigated && !autoJumped) {
    setAutoJumped(true);
    if (firstProblemPage !== null) setPageNo(firstProblemPage);
  }

  if (entry.state === "uploading") {
    return <Notice>「{entry.fileName}」をアップロードしています…</Notice>;
  }
  if (entry.state === "failed") {
    return (
      <Notice tone="error">
        「{entry.fileName}」を受け付けできませんでした：{entry.error}
      </Notice>
    );
  }
  if (!job || pages.length === 0) {
    return job?.status === "error" ? (
      <Notice tone="error">チェックできませんでした：{job.error}</Notice>
    ) : (
      <Notice>PDF を読み込んでいます…</Notice>
    );
  }

  return (
    <div className="grid flex-1 gap-4 md:min-h-0 md:grid-cols-[minmax(0,3fr)_minmax(320px,2fr)] md:grid-rows-[minmax(0,1fr)]">
      {/* 左：拡大ページ */}
      <section className="flex h-[80vh] flex-col overflow-hidden rounded-lg border border-neutral-300 bg-white md:h-auto md:min-h-0">
        {page && (
          <PageViewer
            jobId={entry.id}
            page={page}
            pageCount={pages.length}
            onGo={(n) => goTo(Math.min(pages.length, Math.max(1, n)))}
            badge={() => <Badge verdict={shownPageVerdict(page, reviewed)} />}
          />
        )}

        {/* ページ一覧 */}
        <ol className="flex shrink-0 gap-2 overflow-x-auto overscroll-x-contain border-t border-neutral-200 p-2">
          {pages.map((p) => (
            <li key={p.page} className="shrink-0">
              <button
                type="button"
                onClick={() => goTo(p.page)}
                className={`relative block w-16 overflow-hidden rounded border-2 ${BORDER_STYLE[shownPageVerdict(p, reviewed)]} ${
                  p.page === page?.page ? "ring-2 ring-sky-500 ring-offset-1" : ""
                }`}
                aria-label={`${p.page} 枚目（${VERDICT_LABEL[shownPageVerdict(p, reviewed)]}）`}
              >
                <PageImage jobId={entry.id} page={p} showRegions={false} />
                <span
                  className={`absolute bottom-0 left-0 right-0 text-center text-[10px] font-bold ${VERDICT_STYLE[shownPageVerdict(p, reviewed)]}`}
                >
                  {p.page}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </section>

      {/* 右：チェック結果 */}
      {/* 3つの領域がそれぞれ個別にスクロールする（どれかを動かしても他は消えない） */}
      {mode === "register" && job.registeredDocumentId === null ? (
        <aside className="overflow-y-auto overscroll-contain rounded-lg md:min-h-0">
          <RegisterPanel
            job={job}
            ctx={registerContext}
            reviewed={[...reviewed]}
            onDiscard={onDiscard}
            onBack={() => setMode("result")}
            onRegistered={(id) => {
              onRegistered(id);
              setMode("result");
            }}
          />
        </aside>
      ) : (
        <aside className="flex flex-col gap-3 md:min-h-0">
          <div className="shrink-0 overflow-y-auto overscroll-contain rounded-lg md:max-h-[40%]">
            <ResultSummary
              job={job}
              fileName={entry.fileName}
              onSelectPage={goTo}
              onRegister={() => setMode("register")}
              reviewed={reviewed}
              onToggleReview={onToggleReview}
            />
          </div>
          {page && (
            <div className="shrink-0 overflow-y-auto overscroll-contain rounded-lg md:max-h-[30%]">
              <PageDetail page={page} reviewed={reviewed} onToggleReview={onToggleReview} />
            </div>
          )}
          <PageList pages={pages} current={page?.page ?? 0} onSelect={goTo} reviewed={reviewed} onToggleReview={onToggleReview} />
        </aside>
      )}
    </div>
  );
}

function Notice({ children, tone = "info" }: { children: React.ReactNode; tone?: "info" | "error" }) {
  return (
    <div
      className={`rounded-lg border bg-white p-6 text-sm ${
        tone === "error" ? "border-red-300 text-red-700" : "border-neutral-300 text-neutral-600"
      }`}
    >
      {children}
    </div>
  );
}

function ResultSummary({
  job,
  fileName,
  onSelectPage,
  onRegister,
  reviewed,
  onToggleReview,
}: {
  job: Job;
  fileName: string;
  onSelectPage: (n: number) => void;
  onRegister: () => void;
  reviewed: Set<string>;
  onToggleReview: (key: string, on: boolean) => void;
}) {
  const checked = job.pages.filter((p) => p.stage === "done").length;
  const ngPages = job.pages.filter((p) => p.verdict === "ng");
  const docNg = job.documentIssues.filter((i) => i.severity === "ng");

  return (
    <section className={`rounded-lg border-2 bg-white p-4 ${BORDER_STYLE[shownJobVerdict(job, reviewed)]}`}>
      <div className="flex items-center gap-2">
        <Badge verdict={shownJobVerdict(job, reviewed)} />
        <h2 className="truncate font-semibold" title={fileName}>
          {fileName}
        </h2>
      </div>
      <p className="mt-1 text-xs text-neutral-500">
        {job.status === "processing"
          ? `チェック中 ${checked} / ${job.pageCount} ページ`
          : job.status === "error"
            ? "エラー"
            : `${job.pageCount} ページ・${((job.elapsedMs ?? 0) / 1000).toFixed(1)} 秒でチェック完了`}
      </p>
      {job.status === "error" && <p className="mt-2 text-sm text-red-700">チェックできませんでした：{job.error}</p>}

      {(docNg.length > 0 || ngPages.length > 0) && (
        <div className="mt-3 rounded-md bg-red-50 p-3 text-sm text-red-900">
          <p className="font-bold">再スキャンが必要です</p>
          <ul className="mt-2 space-y-1.5">
            {docNg.map((i, n) => (
              <li key={`doc-${n}`} className="font-bold">
                ✕ {i.message}
              </li>
            ))}
            {ngPages.map((p) => (
              <li key={p.page}>
                <button type="button" onClick={() => onSelectPage(p.page)} className="text-left hover:underline">
                  ✕ <span className="font-bold">{p.page} 枚目</span>：
                  {p.issues
                    .filter((i) => i.severity === "ng")
                    .map((i) => shortMessage(i.message))
                    .join(" ")}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* 書類全体の「要確認」も、1 件ずつ目視で確認する */}
      <IssueList issues={job.documentIssues} page={null} reviewed={reviewed} onToggleReview={onToggleReview} onlyWarn className="mt-3 text-sm" />
      {job.status === "done" && job.verdict === "ok" && (
        <p className="mt-3 text-sm text-emerald-700">
          問題は見つかりませんでした。念のため全ページを目視で確認してください。
        </p>
      )}
      <RegisterCallout job={job} onRegister={onRegister} reviewed={reviewed} onSelectPage={onSelectPage} />
    </section>
  );
}

/** チェックが終わり再スキャンが不要なら、登録の申請へ進めるようにする */
function RegisterCallout({
  job,
  onRegister,
  reviewed,
  onSelectPage,
}: {
  job: Job;
  onRegister: () => void;
  reviewed: Set<string>;
  onSelectPage: (n: number) => void;
}) {
  if (job.status !== "done" || job.verdict === "ng" || job.verdict === "pending") return null;
  if (job.registeredDocumentId !== null && job.registeredDocumentId > 0) {
    return (
      <p className="mt-3 rounded-md bg-sky-50 p-3 text-sm text-sky-900">
        登録を申請しました（{documentCode(job.registeredDocumentId)}）。確認者が確定すると保存されます。{" "}
        <Link href={`/documents/${job.registeredDocumentId}`} className="font-semibold underline">
          申請した文書を見る
        </Link>
      </p>
    );
  }
  // 「要確認」の指摘をすべて目視で確認するまでは申請できない
  const items = reviewItems(job);
  const left: ReviewItem[] = items.filter((it) => !reviewed.has(it.key));
  const leftPages = [...new Set(left.map((it) => it.page).filter((p): p is number => p !== null))];
  return (
    <div className="mt-3 border-t border-neutral-200 pt-3">
      {items.length > 0 && (
        <div className={`mb-3 rounded-md p-3 text-sm ${left.length ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800"}`}>
          <p className="font-semibold">
            目視での確認：{items.length - left.length} / {items.length} 件
            {left.length === 0 && "（すべて確認済み）"}
          </p>
          {left.length > 0 && (
            <p className="mt-1 text-xs">
              「要確認」のページを画像で確かめ、問題がなければ「全ページ」の一覧でそのページの前のチェックを入れてください（指摘ごとにもチェックできます）。すべて確認すると申請できます。
              {leftPages.length > 0 && (
                <span className="mt-1 block">
                  未確認：
                  {leftPages.map((p) => (
                    <button key={p} type="button" onClick={() => onSelectPage(p)} className="ml-1 underline">
                      {p} 枚目
                    </button>
                  ))}
                  {left.some((it) => it.page === null) && <span className="ml-1">書類全体</span>}
                </span>
              )}
            </p>
          )}
        </div>
      )}
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={onRegister}
        disabled={left.length > 0}
        className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-40"
      >
        この書類の登録を申請する
      </button>
      <span className="text-xs text-neutral-500">
        {job.extraction.status === "running" || job.extraction.status === "waiting"
          ? "AI が登録項目を読み取り中…"
          : job.extraction.status === "done"
            ? "AI が登録項目を読み取りました"
            : ""}
      </span>
    </div>
    </div>
  );
}

/** 一覧では理由の括弧書きを省いて短く見せる（詳細は右下のページ詳細に出す） */
function shortMessage(m: string): string {
  return m.replace(/（電子帳簿保存法[^）]*）/, "");
}

function PageDetail({
  page,
  reviewed,
  onToggleReview,
}: {
  page: PageResult;
  reviewed: Set<string>;
  onToggleReview: (key: string, on: boolean) => void;
}) {
  return (
    <section className="rounded-lg border border-neutral-300 bg-white p-4 text-sm">
      <div className="flex items-center gap-2">
        <h3 className="font-bold">{page.page} 枚目の指摘</h3>
        <Badge verdict={shownPageVerdict(page, reviewed)} />
      </div>
      {page.vlm?.pageNumberText && (
        <p className="mt-1 text-xs text-neutral-500">読み取ったページ番号：{page.vlm.pageNumberText}</p>
      )}
      <div className="mt-2">
        {page.stage === "pending" && <p className="text-neutral-500">チェック待ち…</p>}
        {page.stage === "image_checked" && page.verdict !== "ng" && (
          <p className="mb-1 text-neutral-500">画像チェック済み・AI チェック待ち…</p>
        )}
        {page.stage === "done" && page.issues.length === 0 ? (
          <p className="text-emerald-700">問題は見つかりませんでした。</p>
        ) : (
          <IssueList issues={page.issues} page={page.page} reviewed={reviewed} onToggleReview={onToggleReview} />
        )}
        {page.issues.some((i) => i.regions?.length) && (
          <p className="mt-2 text-xs text-neutral-500">番号は左の画像の枠と対応しています。</p>
        )}
      </div>
    </section>
  );
}

function PageList({
  pages,
  current,
  onSelect,
  reviewed,
  onToggleReview,
}: {
  pages: PageResult[];
  current: number;
  onSelect: (n: number) => void;
  reviewed: Set<string>;
  onToggleReview: (key: string, on: boolean) => void;
}) {
  return (
    <section className="flex min-h-48 flex-col rounded-lg border border-neutral-300 bg-white p-2 text-sm md:min-h-0 md:flex-1">
      <h3 className="shrink-0 px-2 py-1 text-xs font-bold text-neutral-500">全ページ（PageUp / PageDown で移動）</h3>
      <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {pages.map((p) => {
          const keys = pageReviewKeys(p);
          const done = keys.filter((k) => reviewed.has(k)).length;
          const shown = shownPageVerdict(p, reviewed);
          return (
            <li key={p.page} className={`flex items-center rounded ${p.page === current ? "bg-sky-50" : "hover:bg-neutral-50"}`}>
              {/* 「要確認」のページは、目視で確かめたらチェックする（そのページの指摘をすべて確認済みにする） */}
              <span className="flex w-7 shrink-0 justify-center">
                {keys.length > 0 && (
                  <input
                    type="checkbox"
                    aria-label={`${p.page} 枚目を目視で確認した`}
                    title="目視で確認した（問題なし）"
                    checked={done === keys.length}
                    ref={(el) => {
                      if (el) el.indeterminate = done > 0 && done < keys.length;
                    }}
                    onChange={(e) => {
                      for (const k of keys) onToggleReview(k, e.target.checked);
                    }}
                  />
                )}
              </span>
              <button type="button" onClick={() => onSelect(p.page)} className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pr-2 text-left">
                <span className="w-12 shrink-0 tabular-nums">{p.page} 枚目</span>
                <Badge verdict={shown} />
                <span className="truncate text-xs text-neutral-600">
                  {shown === "reviewed"
                    ? "目視で確認済み"
                    : p.issues.length === 0
                      ? p.stage === "done"
                        ? "問題なし"
                        : ""
                      : `${p.issues.length} 件の指摘`}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * 指摘の一覧。「要確認」の指摘には「目視で確認した」のチェックを付ける（page と onToggleReview を渡したとき）。
 * key は元の issues の並び順で作るので、絞り込まずに渡す（onlyWarn で表示だけ絞る）
 */
function IssueList({
  issues,
  className = "",
  page,
  reviewed,
  onToggleReview,
  onlyWarn = false,
}: {
  issues: Issue[];
  className?: string;
  page?: number | null;
  reviewed?: Set<string>;
  onToggleReview?: (key: string, on: boolean) => void;
  onlyWarn?: boolean;
}) {
  const numbered = numberIssues(issues).map((x, index) => ({ ...x, index }));
  const shown = onlyWarn ? numbered.filter(({ issue }) => issue.severity === "warn") : numbered;
  if (shown.length === 0) return null;
  return (
    <ul className={`space-y-1.5 ${className}`}>
      {shown.map(({ issue, no, index }) => {
        const key = page !== undefined ? reviewKey(page, index, issue) : null;
        const reviewable = issue.severity === "warn" && key !== null && reviewed && onToggleReview;
        return (
          <li key={index} className={issue.severity === "ng" ? "text-red-700" : "text-amber-800"}>
            {issue.severity === "ng" ? "✕ " : "△ "}
            {no !== null && <span className="font-bold">{mark(no)} </span>}
            {issue.message}
            {reviewable && (
              <label className="mt-1 flex w-fit cursor-pointer items-center gap-1.5 rounded border border-amber-300 bg-white px-2 py-0.5 text-xs text-neutral-800">
                <input type="checkbox" checked={reviewed.has(key)} onChange={(e) => onToggleReview(key, e.target.checked)} />
                目視で確認した（問題なし）
              </label>
            )}
          </li>
        );
      })}
    </ul>
  );
}

