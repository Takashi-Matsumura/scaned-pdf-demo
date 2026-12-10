"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { DocumentMetadata } from "@/lib/docs/metadata";
import { addYears, todayJst } from "@/lib/docs/metadata";
import type { Job } from "@/lib/scan/types";
import MetadataForm, { EMPTY_VALUES, toPayload, type FormValues } from "./metadata-form";
import { subButtonClass } from "./form-ui";
import type { Department } from "@/lib/docs/departments";

export type RegisterContext = {
  departments: Department[];
  /** 本人の部署（システム管理者は null のことがある） */
  userDepartmentId: number | null;
  canChooseDepartment: boolean;
  defaultRetentionYears: number;
  entryDeadlineDays: number;
};

/** AI の読み取り結果から入力欄の初期値を作る */
function initialValues(job: Job, ctx: RegisterContext): { values: FormValues; aiFields: Array<keyof DocumentMetadata> } {
  const values: FormValues = {
    ...EMPTY_VALUES,
    departmentId: ctx.userDepartmentId ? String(ctx.userDepartmentId) : "",
    receivedDate: todayJst(),
  };
  const aiFields: Array<keyof DocumentMetadata> = [];
  const r = job.extraction.result;
  if (r) {
    const put = (key: keyof DocumentMetadata, value: string | null) => {
      if (value) {
        values[key] = value;
        aiFields.push(key);
      }
    };
    put("docType", r.docType);
    put("title", r.title);
    put("txnDate", r.txnDate);
    put("counterparty", r.counterparty);
    put("amount", r.amount === null ? null : String(r.amount));
    put("contractStart", r.contractStart);
    put("contractEnd", r.contractEnd);
    if (r.autoRenewal !== "unknown") put("autoRenewal", r.autoRenewal);
  }
  if (values.txnDate) values.retentionUntil = addYears(values.txnDate, ctx.defaultRetentionYears);
  return { values, aiFields };
}

export default function RegisterPanel({
  job,
  ctx,
  reviewed,
  onDiscard,
  onBack,
  onRegistered,
}: {
  job: Job;
  ctx: RegisterContext;
  /** 目視で確認した「要確認」の指摘（チェック結果の画面でチェックしたもの） */
  reviewed: string[];
  /** 申請せずにこのスキャンを破棄する（二重スキャンだったとき） */
  onDiscard?: () => Promise<string | null>;
  onBack: () => void;
  onRegistered: (documentId: number) => void;
}) {
  const extracting = job.extraction.status === "waiting" || job.extraction.status === "running";
  const [skipWaiting, setSkipWaiting] = useState(false);

  return (
    <section className="rounded-lg border border-neutral-300 bg-white p-4">
      <div className="mb-3 flex items-center gap-2">
        <button type="button" onClick={onBack} className={`${subButtonClass} px-2 py-1 text-xs`}>
          ← チェック結果
        </button>
        <h2 className="font-bold">登録の申請</h2>
      </div>
      <p className="mb-3 text-xs text-neutral-600">
        左の画像と見比べて、各項目を確かめてください。<span className="rounded bg-violet-100 px-1 font-bold text-violet-800">AI</span>{" "}
        の印は AI が読み取った値です。申請後、別の確認者が確定すると、規則どおりのファイル名でサーバに保存されます。
      </p>

      {extracting && !skipWaiting ? (
        <div className="rounded-md bg-violet-50 p-4 text-sm text-violet-900">
          <p>AI が書類から登録項目を読み取っています…</p>
          <button type="button" onClick={() => setSkipWaiting(true)} className={`${subButtonClass} mt-3 text-xs`}>
            待たずに手で入力する
          </button>
        </div>
      ) : (
        <>
          {job.extraction.status === "error" && (
            <p className="mb-3 rounded-md bg-amber-50 p-3 text-xs text-amber-900">
              AI で読み取れなかったため、手で入力してください（{job.extraction.error}）。
            </p>
          )}
          <RegisterForm job={job} ctx={ctx} reviewed={reviewed} onDiscard={onDiscard} onRegistered={onRegistered} />
        </>
      )}
    </section>
  );
}

function RegisterForm({
  job,
  ctx,
  reviewed,
  onDiscard,
  onRegistered,
}: {
  job: Job;
  ctx: RegisterContext;
  reviewed: string[];
  onDiscard?: () => Promise<string | null>;
  onRegistered: (documentId: number) => void;
}) {
  // 初期値はフォームを開いたときに一度だけ作る
  const [{ values, aiFields }] = useState(() => initialValues(job, ctx));
  // 二重申請の疑い：登録項目（取引年月日・書類種別・取引先・金額）が同じ文書
  const [similar, setSimilar] = useState<SimilarDocument[]>([]);
  const [acknowledged, setAcknowledged] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);

  // フォームを開いたとき、AI が読み取った値で先に調べておく
  useEffect(() => {
    let cancelled = false;
    void findSimilar(values).then((docs) => {
      if (!cancelled) setSimilar(docs);
    });
    return () => {
      cancelled = true;
    };
  }, [values]);

  return (
    <MetadataForm
      initial={values}
      aiFields={aiFields}
      departments={ctx.departments}
      lockDepartment={!ctx.canChooseDepartment}
      documentId={null}
      defaultRetentionYears={ctx.defaultRetentionYears}
      entryDeadlineDays={ctx.entryDeadlineDays}
      submitLabel="登録を申請する"
      beforeSubmit={
        similar.length > 0 && (
          <div className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">
            <p className="font-bold">同じ書類がすでに申請・登録されているかもしれません</p>
            <p className="mt-1 text-xs">取引年月日・書類種別・取引先（・金額）が同じ文書があります。同じ紙を二重にスキャンしていないか確かめてください。</p>
            <ul className="mt-2 space-y-1 text-xs">
              {similar.map((d) => (
                <li key={d.id}>
                  <Link href={`/documents/${d.id}`} target="_blank" className="font-mono font-semibold underline">
                    {d.code}
                  </Link>{" "}
                  <span className="rounded bg-white px-1">{d.statusLabel}</span> {d.title || "（件名なし）"}・{d.departmentName}・申請者 {d.registeredByName}
                </li>
              ))}
            </ul>
            <label className="mt-2 flex items-start gap-2 text-xs">
              <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} className="mt-0.5" />
              <span>上の文書を確かめ、別の書類であることを確認しました（同じ書類なら申請しないでください）</span>
            </label>
            {onDiscard && (
              <div className="mt-3 border-t border-red-200 pt-3">
                <button
                  type="button"
                  disabled={discarding}
                  onClick={async () => {
                    if (!confirm("このスキャンを申請せずに破棄しますか？ チェック結果と PDF はこのアプリから消えます（元のファイルは消えません）。")) return;
                    setDiscarding(true);
                    setDiscardError(await onDiscard());
                    setDiscarding(false);
                  }}
                  className="rounded-md border border-red-400 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50"
                >
                  {discarding ? "破棄しています…" : "同じ書類なので、申請せずにこのスキャンを破棄する"}
                </button>
                {discardError && <p className="mt-1 text-xs">{discardError}</p>}
              </div>
            )}
          </div>
        )
      }
      onSubmit={async (v) => {
        // 入力を直した結果で調べ直す。新しく似た文書が見つかったら、確かめてもらってから申請する
        const docs = await findSimilar(v);
        const known = new Set(similar.map((d) => d.id));
        setSimilar(docs);
        if (docs.some((d) => !known.has(d.id)) || (docs.length > 0 && !acknowledged)) {
          setAcknowledged(false);
          return { error: "同じ書類がすでに申請・登録されているかもしれません。下の一覧を確かめてください" };
        }
        const res = await fetch("/api/documents", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jobId: job.id, metadata: toPayload(v), reviewed, similarAcknowledged: docs.map((d) => d.id) }),
        });
        const data = (await res.json()) as { id?: number; error?: string; fields?: Record<string, string> };
        if (!res.ok || !data.id) return { error: data.error ?? `HTTP ${res.status}`, fields: data.fields };
        onRegistered(data.id);
      }}
    />
  );
}

type SimilarDocument = {
  id: number;
  code: string;
  statusLabel: string;
  title: string;
  departmentName: string;
  registeredByName: string;
};

/** 登録項目が同じ文書を探す（失敗しても申請は止めない） */
async function findSimilar(v: FormValues): Promise<SimilarDocument[]> {
  const q = new URLSearchParams({ txnDate: v.txnDate, docType: v.docType, counterparty: v.counterparty, amount: v.amount });
  try {
    const res = await fetch(`/api/documents/similar?${q}`);
    if (!res.ok) return [];
    return ((await res.json()) as { documents: SimilarDocument[] }).documents;
  } catch {
    return [];
  }
}
