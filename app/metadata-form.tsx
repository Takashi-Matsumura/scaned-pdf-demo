"use client";

import { useState } from "react";
import {
  addYears,
  AUTO_RENEWAL,
  buildFileName,
  businessDaysBetween,
  CONFIDENTIALITY,
  DOC_TYPES,
  isValidDate,
  normalizeCounterparty,
  PAPER_DISPOSITION,
  todayJst,
  type DocType,
  type DocumentMetadata,
  type FieldErrors,
} from "@/lib/docs/metadata";
import { buttonClass, Field, inputClass } from "./form-ui";
import type { Department } from "@/lib/docs/departments";
import DepartmentOptions from "./department-options";

export type FormValues = Record<keyof DocumentMetadata, string>;

export type SubmitResult = { error?: string; fields?: FieldErrors } | void;

export const EMPTY_VALUES: FormValues = {
  departmentId: "",
  docType: "契約書",
  title: "",
  txnDate: "",
  counterparty: "",
  amount: "",
  receivedDate: "",
  contractStart: "",
  contractEnd: "",
  autoRenewal: "unknown",
  voucherNo: "",
  confidentiality: "社外秘",
  retentionUntil: "",
  paperDisposition: "廃棄予定",
  paperLocation: "",
  notes: "",
};

export function toPayload(v: FormValues) {
  return {
    ...v,
    departmentId: Number(v.departmentId),
    amount: v.amount.trim() === "" ? null : v.amount,
  };
}

/** AI が読み取った値の印。人が確かめるまで目立たせる */
function AiMark() {
  return (
    <span className="ml-1 rounded bg-violet-100 px-1 text-[10px] font-bold text-violet-800" title="AI が読み取った値です。原本と見比べて確かめてください">
      AI
    </span>
  );
}

export default function MetadataForm({
  initial,
  departments,
  lockDepartment,
  aiFields = [],
  documentId,
  defaultRetentionYears,
  entryDeadlineDays,
  submitLabel,
  submitDisabled,
  beforeSubmit,
  onSubmit,
}: {
  initial: FormValues;
  departments: Department[];
  lockDepartment: boolean;
  /** AI が値を入れた項目 */
  aiFields?: Array<keyof DocumentMetadata>;
  /** 確定時のファイル名の見本に使う（申請前は未定） */
  documentId: number | null;
  defaultRetentionYears: number;
  entryDeadlineDays: number;
  submitLabel: string;
  submitDisabled?: boolean;
  beforeSubmit?: React.ReactNode;
  onSubmit: (values: FormValues) => Promise<SubmitResult>;
}) {
  const [v, setV] = useState<FormValues>(initial);
  const [touched, setTouched] = useState<Set<keyof DocumentMetadata>>(new Set());
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (key: keyof DocumentMetadata, value: string) => {
    setV((prev) => {
      const next = { ...prev, [key]: value };
      // 保存期限は、手で変えていなければ取引年月日から自動で決める
      if (key === "txnDate" && isValidDate(value) && !touched.has("retentionUntil")) {
        next.retentionUntil = addYears(value, defaultRetentionYears);
      }
      return next;
    });
    setTouched((prev) => new Set(prev).add(key));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const ai = (key: keyof DocumentMetadata) => aiFields.includes(key) && !touched.has(key);
  /** AI が読み取った欄は、AI バッジと同じ色の背景にして目立たせる（手で直すと元に戻る） */
  const fieldClass = (key: keyof DocumentMetadata, extra = "") =>
    `${ai(key) ? inputClass.replace("bg-white", "bg-violet-100").replace("border-neutral-300", "border-violet-300") : inputClass}${extra ? ` ${extra}` : ""}`;

  const today = todayJst();
  const lateDays = isValidDate(v.receivedDate) && v.receivedDate <= today ? businessDaysBetween(v.receivedDate, today) : 0;
  const amountNum = v.amount.trim() === "" ? null : Number(v.amount.replace(/[,，円\s]/g, ""));
  const preview =
    isValidDate(v.txnDate) && v.counterparty.trim()
      ? buildFileName(documentId ?? 0, {
          txnDate: v.txnDate,
          counterparty: normalizeCounterparty(v.counterparty),
          amount: amountNum !== null && Number.isSafeInteger(amountNum) ? amountNum : null,
          docType: v.docType as DocType,
          title: v.title,
        }).replace(/^D000000/, "D（登録時に採番）")
      : null;

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const r = await onSubmit(v);
          if (r?.fields) setErrors(r.fields);
          if (r?.error) setError(r.error);
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset className="space-y-3">
        <legend className="mb-1 text-xs font-bold text-neutral-500">検索に使う項目（電子帳簿保存法の検索要件）</legend>
        <div className="grid grid-cols-2 gap-3">
          <Field label="取引年月日" required error={errors.txnDate} hint="契約書は契約締結日" className="col-span-1">
            <div className="flex items-center">
              <input type="date" value={v.txnDate} onChange={(e) => set("txnDate", e.target.value)} className={fieldClass("txnDate")} required />
              {ai("txnDate") && <AiMark />}
            </div>
          </Field>
          <Field label="金額（税込・円）" error={errors.amount} hint="記載がなければ空欄" className="col-span-1">
            <div className="flex items-center">
              <input
                inputMode="numeric"
                value={v.amount}
                onChange={(e) => set("amount", e.target.value)}
                className={fieldClass("amount", "text-right tabular-nums")}
                placeholder="550000"
              />
              {ai("amount") && <AiMark />}
            </div>
          </Field>
        </div>
        <Field label="取引先" required error={errors.counterparty} hint="契約の相手方（自社は除く）。「㈱」は「株式会社」にそろえます">
          <div className="flex items-center">
            <input value={v.counterparty} onChange={(e) => set("counterparty", e.target.value)} className={fieldClass("counterparty")} required maxLength={100} />
            {ai("counterparty") && <AiMark />}
          </div>
        </Field>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-1 text-xs font-bold text-neutral-500">書類の情報</legend>
        <div className="grid grid-cols-2 gap-3">
          <Field label="部署" required error={errors.departmentId}>
            <select
              value={v.departmentId}
              onChange={(e) => set("departmentId", e.target.value)}
              className={inputClass}
              disabled={lockDepartment}
              required
            >
              <option value="">選んでください</option>
              {/* 本部ごとにまとめる。BoX3 にない部署は新しく選べない（いまの部署だけは表示する） */}
              <DepartmentOptions departments={departments} selectable currentId={initial.departmentId} withCode />
            </select>
          </Field>
          <Field label="書類種別" required error={errors.docType}>
            <div className="flex items-center">
              <select value={v.docType} onChange={(e) => set("docType", e.target.value)} className={fieldClass("docType")}>
                {DOC_TYPES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
              {ai("docType") && <AiMark />}
            </div>
          </Field>
        </div>
        <Field label="件名" error={errors.title} hint="例: 業務委託契約書（〇〇システム保守）">
          <div className="flex items-center">
            <input value={v.title} onChange={(e) => set("title", e.target.value)} className={fieldClass("title")} maxLength={100} />
            {ai("title") && <AiMark />}
          </div>
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="契約期間（開始）" error={errors.contractStart}>
            <div className="flex items-center">
              <input type="date" value={v.contractStart} onChange={(e) => set("contractStart", e.target.value)} className={fieldClass("contractStart")} />
              {ai("contractStart") && <AiMark />}
            </div>
          </Field>
          <Field label="契約期間（終了）" error={errors.contractEnd}>
            <div className="flex items-center">
              <input type="date" value={v.contractEnd} onChange={(e) => set("contractEnd", e.target.value)} className={fieldClass("contractEnd")} />
              {ai("contractEnd") && <AiMark />}
            </div>
          </Field>
          <Field label="自動更新" error={errors.autoRenewal}>
            <div className="flex items-center">
              <select value={v.autoRenewal} onChange={(e) => set("autoRenewal", e.target.value)} className={fieldClass("autoRenewal")}>
                {Object.entries(AUTO_RENEWAL).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
              {ai("autoRenewal") && <AiMark />}
            </div>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="関連する伝票番号" error={errors.voucherNo} hint="帳簿の記録と関連付ける場合">
            <input value={v.voucherNo} onChange={(e) => set("voucherNo", e.target.value)} className={inputClass} maxLength={50} />
          </Field>
          <Field label="機密区分" required error={errors.confidentiality}>
            <select value={v.confidentiality} onChange={(e) => set("confidentiality", e.target.value)} className={inputClass}>
              {CONFIDENTIALITY.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-1 text-xs font-bold text-neutral-500">受領・保存</legend>
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="受領日"
            required
            error={errors.receivedDate}
            hint={
              lateDays > entryDeadlineDays ? (
                <span className="font-semibold text-amber-800">
                  受領から {lateDays} 営業日が過ぎています（期限の目安は {entryDeadlineDays} 営業日）。記録に残ります
                </span>
              ) : (
                "書類を受け取った日"
              )
            }
          >
            <input type="date" value={v.receivedDate} max={today} onChange={(e) => set("receivedDate", e.target.value)} className={inputClass} required />
          </Field>
          <Field label="保存期限" required error={errors.retentionUntil} hint={`初期値は取引年月日から ${defaultRetentionYears} 年`}>
            <input type="date" value={v.retentionUntil} onChange={(e) => set("retentionUntil", e.target.value)} className={inputClass} required />
          </Field>
          <Field label="紙の原本" required error={errors.paperDisposition}>
            <select value={v.paperDisposition} onChange={(e) => set("paperDisposition", e.target.value)} className={inputClass}>
              {PAPER_DISPOSITION.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </Field>
          <Field label="原本の保管場所" error={errors.paperLocation}>
            <input value={v.paperLocation} onChange={(e) => set("paperLocation", e.target.value)} className={inputClass} maxLength={100} />
          </Field>
        </div>
        <Field label="備考" error={errors.notes}>
          <textarea value={v.notes} onChange={(e) => set("notes", e.target.value)} className={inputClass} rows={2} maxLength={1000} />
        </Field>
      </fieldset>

      <div className="rounded-md bg-neutral-100 p-3 text-xs">
        <p className="font-semibold text-neutral-600">保存時のファイル名</p>
        <p className="mt-1 break-all font-mono text-neutral-800">{preview ?? "取引年月日と取引先を入れると表示されます"}</p>
      </div>

      {beforeSubmit}
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={busy || submitDisabled} className={`${buttonClass} w-full`}>
        {busy ? "送信しています…" : submitLabel}
      </button>
    </form>
  );
}
