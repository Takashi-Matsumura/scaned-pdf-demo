import { isValidDate } from "./metadata";
import type { SearchFilters } from "./repository";

export type RawParams = Record<string, string | string[] | undefined>;

function one(p: RawParams, key: string): string {
  const v = p[key];
  return (Array.isArray(v) ? v[0] : v ?? "").trim().slice(0, 100);
}

function amount(s: string): number | undefined {
  if (!s) return undefined;
  const n = Number(s.replace(/[,，円\s]/g, ""));
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

/** 検索条件（URL のクエリ）を読み取る。不正な値は無視する */
export function parseFilters(p: RawParams): SearchFilters {
  const status = one(p, "status");
  const dept = Number(one(p, "department"));
  return {
    txnFrom: isValidDate(one(p, "from")) ? one(p, "from") : undefined,
    txnTo: isValidDate(one(p, "to")) ? one(p, "to") : undefined,
    amountMin: amount(one(p, "min")),
    amountMax: amount(one(p, "max")),
    counterparty: one(p, "counterparty") || undefined,
    departmentId: Number.isInteger(dept) && dept > 0 ? dept : undefined,
    docType: one(p, "type") || undefined,
    status: (["pending", "rejected", "deleted", "disposed", "disposal_requested", "all"] as const).find((x) => x === status) ?? "registered",
    q: one(p, "q") || undefined,
    retention: one(p, "retention") === "expired" ? "expired" : one(p, "retention") === "soon" ? "soon" : undefined,
    paper: one(p, "paper") === "pending" ? "pending" : undefined,
  };
}

export function searchParamsToRecord(sp: URLSearchParams): RawParams {
  const out: RawParams = {};
  for (const [k, v] of sp) if (!(k in out)) out[k] = v;
  return out;
}
