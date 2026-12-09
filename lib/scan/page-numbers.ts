import type { Issue, PageResult } from "./types";

// VLM が読み取ったページ番号の文字列から、ページの抜け・重複・順序違いを調べる。
// 判定そのものは VLM に任せず、コードで行う。

export type ParsedNumber = { scanIndex: number; number: number; total: number | null };

function toHalfWidth(s: string): string {
  return s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

export function parsePageNumber(text: string | null): { number: number; total: number | null } | null {
  if (!text) return null;
  const s = toHalfWidth(text);
  const withTotal = /(\d{1,4})\s*[\/／]\s*(\d{1,4})/.exec(s);
  if (withTotal) return { number: Number(withTotal[1]), total: Number(withTotal[2]) };
  const single = /(\d{1,4})/.exec(s);
  if (single) return { number: Number(single[1]), total: null };
  return null;
}

export function checkPageSequence(pages: PageResult[]): Issue[] {
  const parsed: ParsedNumber[] = [];
  for (const p of pages) {
    const n = parsePageNumber(p.vlm?.pageNumberText ?? null);
    if (n) parsed.push({ scanIndex: p.page, ...n });
  }
  const issues: Issue[] = [];
  const add = (code: string, message: string) =>
    issues.push({ code, severity: "ng", message, source: "document" });

  // ページ番号を1つも読み取れない書類は判定しない（番号のない書類も多いため）
  if (parsed.length === 0) return issues;

  const seen = new Map<number, number[]>();
  for (const p of parsed) seen.set(p.number, [...(seen.get(p.number) ?? []), p.scanIndex]);
  for (const [num, at] of seen) {
    if (at.length > 1) add("duplicate_page", `ページ番号 ${num} が重複しています（スキャン順で ${at.join("・")} 枚目）。`);
  }

  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i].number < parsed[i - 1].number) {
      add(
        "page_order",
        `ページの順序が入れ替わっています（${parsed[i - 1].scanIndex}枚目が p.${parsed[i - 1].number}、${parsed[i].scanIndex}枚目が p.${parsed[i].number}）。`,
      );
    }
  }

  // 「1 / 4」のような総ページ数の表記。読み間違いに備えて、最も多く読めた値を採る
  const totals = parsed.map((p) => p.total).filter((t): t is number => t !== null && t >= 1 && t <= 1000);
  const declaredTotal = mode(totals);
  const max = Math.max(...parsed.map((p) => p.number), declaredTotal ?? 0);
  const missing: number[] = [];
  for (let n = 1; n <= max; n++) if (!seen.has(n)) missing.push(n);
  const missingText = formatPages(missing);

  if (declaredTotal !== null && declaredTotal > pages.length) {
    // 表記上の総ページ数より PDF のページ数が少ない → 確実に不足している
    add(
      "incomplete",
      `書類は全 ${declaredTotal} ページ（ページ番号の表記より）ですが、PDF には ${pages.length} ページしかありません。` +
        (missingText ? `${missingText} が不足しています。` : "") +
        "残りのページもスキャンしてください。",
    );
  } else if (missing.length > 0 && missing.length <= 50) {
    // 番号を読み取れなかったページがある場合は、それが該当ページかもしれないので「要確認」に留める
    const unread = pages.filter(
      (p) =>
        !parsePageNumber(p.vlm?.pageNumberText ?? null) &&
        !p.issues.some((i) => i.code === "blank"),
    ).length;
    issues.push({
      code: "missing_page",
      severity: unread > 0 ? "warn" : "ng",
      message: `${missingText} が見つかりません。ページの抜けがないか確認してください。`,
      source: "document",
    });
  }
  if (declaredTotal !== null && declaredTotal < pages.length) {
    issues.push({
      code: "extra_pages",
      severity: "warn",
      message: `書類は全 ${declaredTotal} ページ（ページ番号の表記より）ですが、PDF には ${pages.length} ページあります。別の書類や白紙が混ざっていないか確認してください。`,
      source: "document",
    });
  }
  return issues;
}

function mode(values: number[]): number | null {
  if (values.length === 0) return null;
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: number | null = null;
  let bestCount = 0;
  for (const [v, c] of counts) {
    if (c > bestCount || (c === bestCount && best !== null && v > best)) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

/** [2,3,4,7] → "p.2〜4、p.7" */
function formatPages(nums: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < nums.length; i++) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    parts.push(j > i ? `p.${nums[i]}〜${nums[j]}` : `p.${nums[i]}`);
    i = j;
  }
  return parts.join("、");
}
