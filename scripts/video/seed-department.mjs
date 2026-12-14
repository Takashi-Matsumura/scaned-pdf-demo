// 部署での文書管理の流れの動画で、撮影の前に済ませておく申請・確定を用意する（make-video.sh から呼ぶ。録画はしない）。
// すべて架空のダミー書類。この順に作るので、文書ID は次のとおりに決まる：
//   D000001 業務委託契約書（テスト工業・自動更新の条項あり）… 登録済み・原本の廃棄を記録済み。AI 検索用
//   D000002 空調設備保守契約書（みなみ設備・2015 年・保存期限切れ）… 登録済み。廃棄の申請用
//   D000003 請求書（テスト工業）… 登録済み。メタデータの訂正用
//   D000004 業務委託契約書（案・押印なし）… 確認待ち。動画で確認者が差し戻す
// AI 検索で見つかるよう、本文の読み取り（OCR）が終わるまで待つ。
import path from "node:path";
import { chromium, ops, B, S, ROOT, sleep } from "./browser-lib.mjs";

const DOCS = path.join(S, "docs");
const COMMON = { 機密区分: "社外秘", 紙の原本: "廃棄予定" };
const SEED = [
  {
    pdf: path.join(ROOT, "samples/01-ok.pdf"),
    values: { 取引年月日: "2026-04-01", 取引先: "テスト工業株式会社", 書類種別: "契約書", 件名: "業務委託契約書", 自動更新: "あり", ...COMMON },
    confirm: true,
    paperDone: true,
  },
  {
    pdf: path.join(DOCS, "maintenance.pdf"),
    values: { 取引年月日: "2015-04-01", 取引先: "みなみ設備株式会社", 書類種別: "契約書", 件名: "空調設備保守契約書", 自動更新: "あり", 保存期限: "2025-04-01", ...COMMON },
    confirm: true,
    paperDone: true,
  },
  {
    pdf: path.join(DOCS, "invoice.pdf"),
    values: { 取引年月日: "2026-11-30", 取引先: "テスト工業株式会社", "金額（税込・円）": "132000", 書類種別: "請求書", 件名: "業務委託料（2026年11月分）", ...COMMON },
    confirm: true,
    paperDone: true,
  },
  {
    pdf: path.join(DOCS, "draft.pdf"),
    values: { 取引年月日: "2026-12-10", 取引先: "テスト工業株式会社", 書類種別: "契約書", 件名: "業務委託契約書（研修運営）", 自動更新: "なし", ...COMMON },
  },
];

const browser = await chromium.launch({ headless: true, args: ["--lang=ja-JP"], channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
async function as(user, fn) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, locale: "ja-JP" });
  const page = await context.newPage();
  page.on("dialog", (d) => d.accept());
  const o = ops(page, { fast: true });
  try {
    await o.login(user);
    await fn(page, o);
  } catch (e) {
    await page.screenshot({ path: `${S}/seed-fail.png` });
    throw e;
  } finally {
    await context.close();
  }
}

// 登録者が申請する
await as("yamada", async (page, o) => {
  for (const [i, d] of SEED.entries()) {
    await page.goto(`${B}/`);
    await o.upload(d.pdf);
    await o.checkAllReview();
    await o.openRequestForm();
    await o.fillForm(d.values);
    await o.submitRequest();
    console.log(`  申請 D00000${i + 1} ${d.values.件名}`);
  }
});
// 確認者が確定し、紙の原本の廃棄を記録する
await as("suzuki", async (page, o) => {
  for (const [i, d] of SEED.entries()) {
    if (!d.confirm) continue;
    await page.goto(`${B}/documents/${i + 1}`);
    await o.moveTo(page.getByRole("button", { name: "確定して保存する" }), { click: true });
    await page.getByText("登録済み", { exact: true }).first().waitFor({ timeout: 30000 });
    if (d.paperDone) {
      await o.moveTo(page.getByRole("button", { name: "原本を廃棄したことを記録する" }), { click: true });
      await page.getByRole("button", { name: "原本を廃棄したことを記録する" }).waitFor({ state: "detached", timeout: 30000 });
    }
    console.log(`  確定 D00000${i + 1}`);
  }
  // 本文の読み取り（OCR・埋め込み）を待つ。AI 検索を開くと読み取りが始まる
  const want = SEED.filter((d) => d.confirm).length;
  for (let n = 0; n < 120; n++) {
    await page.goto(`${B}/search`);
    const t = await page.getByText(/本文を読み取った文書：/).innerText();
    const done = Number(t.match(/本文を読み取った文書：(\d+)/)?.[1] ?? 0);
    if (done >= want && !/読み取り中・待ち/.test(t)) { console.log(`  本文の読み取り ${done} 件`); return; }
    await sleep(5000);
  }
  throw new Error("本文の読み取りが終わりません（OCR・埋め込みのサーバを確認してください）");
});
await browser.close();
