import fs from "node:fs/promises";
import { requireApiUser } from "@/lib/auth/session";
import { UPLOAD_ROLES } from "@/lib/auth/roles";
import { getJob, inputPdfPath, isValidJobId, markRegistered } from "@/lib/scan/jobs";
import { reviewItems } from "@/lib/scan/review";
import { documentCode, parseMetadata, todayJst } from "@/lib/docs/metadata";
import { departmentChoiceProblem, getDepartment, registerDocument, UserError } from "@/lib/docs/repository";

// 品質チェックを終えた PDF の登録を申請する
export async function POST(request: Request) {
  const auth = await requireApiUser(request, { mutating: true, roles: UPLOAD_ROLES });
  if (auth.error) return auth.error;
  const { user } = auth;

  let body: { jobId?: unknown; metadata?: unknown; reviewed?: unknown; similarAcknowledged?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "入力を読み取れませんでした" }, { status: 400 });
  }
  const jobId = typeof body.jobId === "string" ? body.jobId : "";
  const job = isValidJobId(jobId) ? getJob(jobId) : undefined;
  if (!job || job.ownerId !== user.id) {
    return Response.json({ error: "チェック結果が見つかりません。もう一度アップロードしてください" }, { status: 404 });
  }
  if (job.status !== "done") return Response.json({ error: "チェックが終わっていません" }, { status: 409 });
  if (job.verdict === "ng") return Response.json({ error: "再スキャンが必要な書類は登録できません" }, { status: 409 });
  // 「要確認」の指摘は、すべて人が目視で確認してから申請する（画面のチェックボックス）
  const items = reviewItems(job);
  const reviewed = new Set(Array.isArray(body.reviewed) ? body.reviewed.filter((k): k is string => typeof k === "string") : []);
  const unreviewed = items.filter((it) => !reviewed.has(it.key));
  if (unreviewed.length > 0) {
    const pages = [...new Set(unreviewed.map((it) => (it.page === null ? "書類全体" : `${it.page} 枚目`)))].join("・");
    return Response.json({ error: `目視で確認していない「要確認」の指摘があります（${pages}）。すべてにチェックを入れてください` }, { status: 400 });
  }
  if (job.registeredDocumentId !== null) {
    return Response.json({ error: "この PDF は登録を申請済みです" }, { status: 409 });
  }

  const parsed = parseMetadata(body.metadata, todayJst());
  if (!parsed.ok) return Response.json({ error: "入力内容を確認してください", fields: parsed.errors }, { status: 400 });
  const m = parsed.value;
  // 部署は本人の部署に限る（システム管理者は選べる）
  if (user.role !== "admin" && m.departmentId !== user.departmentId) {
    return Response.json({ error: "自部署の書類だけを登録できます", fields: { departmentId: "自部署を選んでください" } }, { status: 403 });
  }
  const dept = getDepartment(m.departmentId);
  if (!dept) {
    return Response.json({ error: "部署が見つかりません", fields: { departmentId: "部署を選んでください" } }, { status: 400 });
  }
  // 新しい書類は、BoX3 にない部署には登録できない
  const deptProblem = departmentChoiceProblem(dept, null);
  if (deptProblem) return Response.json({ error: deptProblem, fields: { departmentId: deptProblem } }, { status: 400 });

  const similarIds = Array.isArray(body.similarAcknowledged)
    ? body.similarAcknowledged.filter((n): n is number => Number.isSafeInteger(n) && n > 0).slice(0, 10)
    : [];
  const ppis = job.pages.map((p) => p.metrics?.ppi).filter((v): v is number => typeof v === "number");
  try {
    // 申請の処理中に同じジョブで二重に申請されないよう、先に印を付ける
    job.registeredDocumentId = -1;
    const id = await registerDocument(user, inputPdfPath(job.id), job.fileName, m, {
      pageCount: job.pageCount,
      minPpi: ppis.length ? Math.round(Math.min(...ppis)) : null,
      verdict: job.verdict === "warn" ? "warn" : "ok",
      // 何を目視で確認したか、似た文書と別の書類だと確かめたかを残す（監査ログにも入る）
      note: [
        items.length
          ? `申請者が目視で確認済み：${items.map((it) => `${it.page === null ? "書類全体" : `${it.page}枚目`} ${it.issue.message}`).join(" / ")}`
          : "",
        similarIds.length ? `似た文書（${similarIds.map(documentCode).join("・")}）とは別の書類と申請者が確認` : "",
      ]
        .filter(Boolean)
        .join(" ／ "),
    });
    markRegistered(job, id);
    await fs.rm(inputPdfPath(job.id), { force: true });
    return Response.json({ id }, { status: 201 });
  } catch (e) {
    job.registeredDocumentId = null;
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: e.status });
    console.error(e);
    return Response.json({ error: "登録の申請に失敗しました" }, { status: 500 });
  }
}
