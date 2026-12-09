"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { DocumentRow } from "@/lib/docs/repository";
import MetadataForm, { toPayload, type FormValues } from "../../metadata-form";
import { inputClass, subButtonClass } from "../../form-ui";

type Department = { id: number; code: string; name: string };

export function valuesFromDoc(doc: DocumentRow): FormValues {
  return {
    departmentId: String(doc.department_id),
    docType: doc.doc_type,
    title: doc.title,
    txnDate: doc.txn_date,
    counterparty: doc.counterparty,
    amount: doc.amount === null ? "" : String(doc.amount),
    receivedDate: doc.received_date,
    contractStart: doc.contract_start ?? "",
    contractEnd: doc.contract_end ?? "",
    autoRenewal: doc.auto_renewal,
    voucherNo: doc.voucher_no,
    confidentiality: doc.confidentiality,
    retentionUntil: doc.retention_until,
    paperDisposition: doc.paper_disposition,
    paperLocation: doc.paper_location,
    notes: doc.notes,
  };
}

/** 確認者が PDF と見比べてメタデータを確かめ、確定または差し戻しする */
export default function ConfirmPanel({
  documentId,
  doc,
  departments,
  canChangeDepartment,
  defaultRetentionYears,
  entryDeadlineDays,
}: {
  documentId: number;
  doc: DocumentRow;
  departments: Department[];
  canChangeDepartment: boolean;
  defaultRetentionYears: number;
  entryDeadlineDays: number;
}) {
  const router = useRouter();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [rejectError, setRejectError] = useState<string | null>(null);

  return (
    <section className="rounded-lg border-2 border-amber-400 bg-white p-4">
      <h3 className="font-bold">確認して確定する</h3>
      <p className="mt-1 mb-3 text-xs text-neutral-600">
        {doc.registered_by_name} さんの申請です。左の PDF と見比べ、誤りがあれば直してから確定してください。直した項目は履歴に残ります。
      </p>
      <MetadataForm
        initial={valuesFromDoc(doc)}
        departments={departments}
        lockDepartment={!canChangeDepartment}
        documentId={documentId}
        defaultRetentionYears={defaultRetentionYears}
        entryDeadlineDays={entryDeadlineDays}
        submitLabel="確定して保存する"
        onSubmit={async (v) => {
          const res = await fetch(`/api/documents/${documentId}/confirm`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ metadata: toPayload(v) }),
          });
          const data = (await res.json()) as { error?: string; fields?: Record<string, string> };
          if (!res.ok) return { error: data.error ?? `HTTP ${res.status}`, fields: data.fields };
          router.refresh();
        }}
      />

      <div className="mt-4 border-t border-neutral-200 pt-3">
        {rejecting ? (
          <div className="space-y-2">
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="差し戻しの理由（例：3ページ目が欠けているので再スキャンしてください）"
              className={inputClass}
              rows={2}
              maxLength={500}
            />
            {rejectError && <p className="text-sm text-red-700">{rejectError}</p>}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!reason.trim()}
                className={`${subButtonClass} border-red-300 text-red-700`}
                onClick={async () => {
                  setRejectError(null);
                  const res = await fetch(`/api/documents/${documentId}/reject`, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ reason }),
                  });
                  const data = (await res.json()) as { error?: string };
                  if (!res.ok) setRejectError(data.error ?? `HTTP ${res.status}`);
                  else router.refresh();
                }}
              >
                差し戻す
              </button>
              <button type="button" className={subButtonClass} onClick={() => setRejecting(false)}>
                やめる
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="text-sm text-red-700 underline" onClick={() => setRejecting(true)}>
            差し戻す…
          </button>
        )}
      </div>
    </section>
  );
}
