"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { DocumentRow } from "@/lib/docs/repository";
import MetadataForm, { toPayload } from "../../metadata-form";
import { buttonClass, inputClass, subButtonClass } from "../../form-ui";
import { valuesFromDoc } from "./confirm-panel";

type Department = { id: number; code: string; name: string };

async function post(url: string, body?: unknown): Promise<{ error?: string; fields?: Record<string, string> } | null> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  if (res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string> };
  return { error: data.error ?? `HTTP ${res.status}`, fields: data.fields };
}

/** 理由を入力して実行する操作（削除・復元・廃棄の申請など） */
function ReasonAction({
  label,
  placeholder,
  danger,
  onRun,
}: {
  label: string;
  placeholder: string;
  danger?: boolean;
  onRun: (reason: string) => Promise<string | null>;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <button type="button" className={`${subButtonClass} py-1.5 text-xs ${danger ? "text-red-700" : ""}`} onClick={() => setOpen(true)}>
        {label}…
      </button>
    );
  }
  return (
    <div className="w-full space-y-2 rounded-md border border-neutral-200 p-3">
      <p className="text-xs font-semibold">{label}</p>
      <textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder={placeholder} rows={2} maxLength={500} className={inputClass} />
      {error && <p className="text-xs text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={!reason.trim() || busy}
          className={`${subButtonClass} py-1.5 text-xs ${danger ? "border-red-300 text-red-700" : ""}`}
          onClick={async () => {
            setBusy(true);
            setError(await onRun(reason));
            setBusy(false);
          }}
        >
          {label}
        </button>
        <button type="button" className={`${subButtonClass} py-1.5 text-xs`} onClick={() => setOpen(false)}>
          やめる
        </button>
      </div>
    </div>
  );
}

export default function DocumentActions({
  doc,
  departments,
  canManage,
  canWork,
  isAdmin,
  currentUserId,
  retentionExpired,
  defaultRetentionYears,
  entryDeadlineDays,
}: {
  doc: DocumentRow;
  departments: Department[];
  canManage: boolean;
  canWork: boolean;
  isAdmin: boolean;
  currentUserId: number;
  retentionExpired: boolean;
  defaultRetentionYears: number;
  entryDeadlineDays: number;
}) {
  const router = useRouter();
  const [correcting, setCorrecting] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const base = `/api/documents/${doc.id}`;
  const run = async (url: string, body?: unknown) => {
    const r = await post(url, body);
    if (r) return r.error ?? "失敗しました";
    router.refresh();
    return null;
  };

  const active = doc.status === "registered" || doc.status === "deleted";
  const requested = active && !!doc.disposal_requested_at;
  const paperPending = doc.status === "registered" && doc.paper_disposition === "廃棄予定" && !doc.paper_disposed_at;

  return (
    <section className="space-y-3 rounded-lg border border-neutral-300 bg-white p-4 text-sm">
      <h3 className="font-bold">操作</h3>

      {paperPending && (
        <div className="rounded-md bg-amber-50 p-3 text-amber-900">
          <p>登録が確定しました。紙の原本は、スキャンした部門（{doc.department_name}）で廃棄してください。</p>
          {canWork ? (
            <button
              type="button"
              className={`${buttonClass} mt-2 py-1.5 text-xs`}
              onClick={async () => setError(await run(`${base}/paper`))}
            >
              原本を廃棄したことを記録する
            </button>
          ) : (
            <p className="mt-1 text-xs">廃棄の記録は {doc.department_name} の利用者が行います。</p>
          )}
        </div>
      )}

      {requested && (
        <div className="rounded-md border border-red-300 bg-red-50 p-3 text-red-900">
          <p>
            {doc.disposal_requested_by_name} さんが廃棄を申請しています（理由：{doc.disposal_reason}）。
            承認すると PDF と本文のデータを消去します。この操作は取り消せません。
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {isAdmin && doc.disposal_requested_by !== currentUserId && (
              <button
                type="button"
                className={`${subButtonClass} border-red-400 py-1.5 text-xs font-semibold text-red-700`}
                onClick={async () => {
                  if (!window.confirm("PDF を消去して廃棄します。取り消せません。よろしいですか？")) return;
                  setError(await run(`${base}/disposal`, { action: "approve" }));
                }}
              >
                廃棄を承認する
              </button>
            )}
            {(isAdmin || doc.disposal_requested_by === currentUserId) && (
              <ReasonAction
                label="申請を取り下げる"
                placeholder="取り下げの理由"
                onRun={(r) => run(`${base}/disposal`, { action: "cancel", reason: r })}
              />
            )}
          </div>
        </div>
      )}

      {canManage && doc.status === "registered" && (
        <div className="flex flex-wrap gap-2">
          {!correcting && (
            <button type="button" className={`${subButtonClass} py-1.5 text-xs`} onClick={() => setCorrecting(true)}>
              メタデータを訂正…
            </button>
          )}
          <ReasonAction
            label="削除"
            danger
            placeholder="削除の理由（例：二重に登録したため）。PDF と記録は残り、通常の検索に出なくなります"
            onRun={(r) => run(`${base}/delete`, { reason: r })}
          />
          {retentionExpired && !requested && (
            <ReasonAction
              label="廃棄を申請"
              danger
              placeholder="廃棄の理由（例：保存期限を過ぎたため）。システム管理者の承認後に PDF を消去します"
              onRun={(r) => run(`${base}/disposal`, { action: "request", reason: r })}
            />
          )}
        </div>
      )}
      {canManage && doc.status === "deleted" && (
        <div className="flex flex-wrap gap-2">
          <ReasonAction label="削除を取り消す" placeholder="取り消しの理由" onRun={(r) => run(`${base}/restore`, { reason: r })} />
          {retentionExpired && !requested && (
            <ReasonAction
              label="廃棄を申請"
              danger
              placeholder="廃棄の理由"
              onRun={(r) => run(`${base}/disposal`, { action: "request", reason: r })}
            />
          )}
        </div>
      )}
      {!canManage && active && (
        <p className="text-xs text-neutral-500">訂正・削除・廃棄の申請は、{doc.department_name}の部門管理者かシステム管理者が行います。</p>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}

      {correcting && (
        <div className="rounded-md border-2 border-sky-300 p-3">
          <p className="mb-3 text-xs text-neutral-600">
            訂正すると新しい版（第{doc.current_version + 1}版）として記録します。前の版の内容は履歴として残ります。PDF そのものは変わりません。
          </p>
          <MetadataForm
            initial={valuesFromDoc(doc)}
            departments={departments}
            lockDepartment={!isAdmin}
            documentId={doc.id}
            defaultRetentionYears={defaultRetentionYears}
            entryDeadlineDays={entryDeadlineDays}
            submitLabel="訂正を保存する"
            submitDisabled={!reason.trim()}
            beforeSubmit={
              <label className="block text-sm">
                <span className="mb-1 block text-xs font-semibold text-neutral-700">
                  訂正の理由<span className="ml-1 text-red-600">*</span>
                </span>
                <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} className={inputClass} />
              </label>
            }
            onSubmit={async (v) => {
              const r = await post(`${base}/correct`, { metadata: toPayload(v), reason });
              if (r) return r;
              setCorrecting(false);
              setReason("");
              router.refresh();
            }}
          />
          <button type="button" className={`${subButtonClass} mt-2 w-full py-1.5 text-xs`} onClick={() => setCorrecting(false)}>
            訂正をやめる
          </button>
        </div>
      )}
    </section>
  );
}
