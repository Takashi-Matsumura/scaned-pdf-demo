// 「要確認」の指摘を、人が目視で確認したかを管理するための項目。クライアントからも読み込むため、node: 以外を import しないこと。
import type { Issue, Job } from "./types";

/** 人の確認が必要な指摘（要確認＝warn）。key は申請時にサーバとそろえるための値 */
export type ReviewItem = { key: string; page: number | null; issue: Issue };

export function reviewKey(page: number | null, index: number, issue: Issue): string {
  return `${page === null ? "doc" : `p${page}`}:${index}:${issue.code}`;
}

export function reviewItems(job: Pick<Job, "documentIssues" | "pages">): ReviewItem[] {
  const items: ReviewItem[] = [];
  job.documentIssues.forEach((issue, i) => {
    if (issue.severity === "warn") items.push({ key: reviewKey(null, i, issue), page: null, issue });
  });
  for (const p of job.pages) {
    p.issues.forEach((issue, i) => {
      if (issue.severity === "warn") items.push({ key: reviewKey(p.page, i, issue), page: p.page, issue });
    });
  }
  return items;
}
