"use client";

import { useState } from "react";
import type { DocumentMetadata } from "@/lib/docs/metadata";
import { addYears, todayJst } from "@/lib/docs/metadata";
import type { Job } from "@/lib/scan/types";
import MetadataForm, { EMPTY_VALUES, toPayload, type FormValues } from "./metadata-form";
import { subButtonClass } from "./form-ui";
import type { Department } from "@/lib/docs/departments";

export type RegisterContext = {
  departments: Department[];
  /** 本人の部門（システム管理者は null のことがある） */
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
  onBack,
  onRegistered,
}: {
  job: Job;
  ctx: RegisterContext;
  onBack: () => void;
  onRegistered: (documentId: number) => void;
}) {
  const extracting = job.extraction.status === "waiting" || job.extraction.status === "running";
  const [skipWaiting, setSkipWaiting] = useState(false);
  const [qualityConfirmed, setQualityConfirmed] = useState(false);
  const needsQualityConfirm = job.verdict === "warn";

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
          <RegisterForm
            job={job}
            ctx={ctx}
            needsQualityConfirm={needsQualityConfirm}
            qualityConfirmed={qualityConfirmed}
            setQualityConfirmed={setQualityConfirmed}
            onRegistered={onRegistered}
          />
        </>
      )}
    </section>
  );
}

function RegisterForm({
  job,
  ctx,
  needsQualityConfirm,
  qualityConfirmed,
  setQualityConfirmed,
  onRegistered,
}: {
  job: Job;
  ctx: RegisterContext;
  needsQualityConfirm: boolean;
  qualityConfirmed: boolean;
  setQualityConfirmed: (v: boolean) => void;
  onRegistered: (documentId: number) => void;
}) {
  // 初期値はフォームを開いたときに一度だけ作る
  const [{ values, aiFields }] = useState(() => initialValues(job, ctx));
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
      submitDisabled={needsQualityConfirm && !qualityConfirmed}
      beforeSubmit={
        needsQualityConfirm && (
          <label className="flex items-start gap-2 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
            <input type="checkbox" checked={qualityConfirmed} onChange={(e) => setQualityConfirmed(e.target.checked)} className="mt-1" />
            <span>「要確認」の指摘を目視で確かめ、再スキャンは不要と判断しました。</span>
          </label>
        )
      }
      onSubmit={async (v) => {
        const res = await fetch("/api/documents", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jobId: job.id, metadata: toPayload(v), qualityConfirmed }),
        });
        const data = (await res.json()) as { id?: number; error?: string; fields?: Record<string, string> };
        if (!res.ok || !data.id) return { error: data.error ?? `HTTP ${res.status}`, fields: data.fields };
        onRegistered(data.id);
      }}
    />
  );
}
