// 部署での文書管理の流れ（登録者 → 確認者 → 部署管理者 → 閲覧者）を録画する（make-video.sh から呼ぶ）。
// 前提：seed-department.mjs で D000001〜D000004 を用意してあること。
// 手順ごとに開始時刻を記録し（marks.json）、ナレーションの長さ（durations.json）に合わせて間を取る。
// AI のチェックや回答を待つ間は cut() で囲み、合成のときに切り取る（marks.json の cuts）。
// PDF の表示（iframe）はインストール済みの Google Chrome でないと映らないため、既定で channel=chrome を使う。
import fs from "node:fs";
import path from "node:path";
import { chromium, ops, B, S, sleep, CURSOR_SCRIPT } from "./browser-lib.mjs";

const dur = JSON.parse(fs.readFileSync(`${S}/durations.json`, "utf8"));
const QUOTE = path.join(S, "docs/quote.pdf");
const W = 1600, H = 900;

fs.rmSync(`${S}/rec`, { recursive: true, force: true });
const browser = await chromium.launch({ headless: true, args: ["--lang=ja-JP"], channel: process.env.PLAYWRIGHT_CHANNEL || "chrome" });
const context = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${S}/rec`, size: { width: W, height: H } }, locale: "ja-JP" });
await context.addInitScript(CURSOR_SCRIPT);
const page = await context.newPage();
page.on("dialog", (d) => d.accept());
const o = ops(page);
const { moveTo, type } = o;
const t0 = Date.now();
const now = () => (Date.now() - t0) / 1000;
const marks = [];
const cuts = [];

/** 待ち時間を動画から切り取る（前後 margin 秒は残す） */
async function cut(fn, { margin = 0.3 } = {}) {
  const from = now() + margin;
  await fn();
  const to = now() - margin;
  if (to > from) cuts.push({ from, to });
}
/** 手順。ナレーションの長さに満たなければ待つ（切り取った時間は数えない） */
async function step(id, fn) {
  const start = now();
  if (id) marks.push({ id, t: start });
  const cutBefore = cuts.reduce((s, c) => s + (c.to - c.from), 0);
  try {
    await fn();
  } catch (e) {
    await page.screenshot({ path: `${S}/fail-${id}.png` });
    throw e;
  }
  const cutIn = cuts.reduce((s, c) => s + (c.to - c.from), 0) - cutBefore;
  const need = (id ? dur[id] + 0.7 : 0) - (now() - start - cutIn);
  if (need > 0) await sleep(need * 1000);
}
/** 表示中の文字（Next.js が前の画面を隠したまま残すので、見えているものだけを探す） */
const vt = (t, opts) => page.getByText(t, opts).filter({ visible: true });
/** 画面の上の「対応すべきもの」の件数 */
const todo = (label) => page.getByRole("link", { name: new RegExp(`^${label}`) });

// 役割が変わるところ（ログアウト〜次の人のログイン画面）は切り取り、合成で区切りの画面を差し込む（cards.mjs の chapters）
// ログイン画面の表示（BoX3 のボタンなど）が整うまでを切り取りに含める
const switchUser = () =>
  cut(async () => {
    await o.logout();
    await page.waitForLoadState("networkidle");
    await page.getByRole("link", { name: /でログイン/ }).waitFor();
    await sleep(500);
  }, { margin: 0 });

await cut(async () => {
  await page.goto(`${B}/login`);
  await page.mouse.move(W / 2, H / 2);
  await sleep(800);
}, { margin: 0 });

// ---- 登録者 ----
await step("reg-login", async () => {
  await sleep(800);
  await o.login("yamada");
  await sleep(600);
});

await step("reg-upload", async () => {
  await moveTo(vt("スキャンした PDF をここにドロップ"));
  await page.waitForLoadState("networkidle");
  await cut(async () => {
    await page.locator('input[type="file"]').setInputFiles(QUOTE);
    await vt(/秒でチェック完了/).waitFor({ timeout: 180000 });
  });
  await sleep(600);
  await moveTo(vt(/秒でチェック完了/));
  await sleep(800);
  await moveTo(vt("問題は見つかりませんでした。").first());
});

await step("reg-form", async () => {
  await cut(() => vt("AI が登録項目を読み取りました").waitFor({ timeout: 180000 }));
  await o.openRequestForm();
  await sleep(1200);
  const ai = page.locator("input.bg-violet-100:visible, select.bg-violet-100:visible");
  const n = await ai.count();
  for (let i = 0; i < Math.min(n, 4); i++) { await moveTo(ai.nth(i)); await sleep(700); }
  // AI の読み取りが外れたときだけ、正しい値に直す（架空の見積書の内容）
  const fix = { 取引年月日: "2026-12-01", 取引先: "株式会社ダミー印刷", "金額（税込・円）": "88000", 書類種別: "見積書" };
  for (const [label, value] of Object.entries(fix)) {
    const el = o.field(label);
    const cur = await el.evaluate((e) => (e.tagName === "SELECT" ? e.options[e.selectedIndex]?.text : e.value));
    if (String(cur).replace(/,/g, "") !== value) await o.setField(label, value);
  }
  if (!(await o.field("件名").inputValue())) await o.setField("件名", "会社案内パンフレット印刷");
});

await step("reg-submitted", async () => {
  await o.submitRequest();
  await sleep(800);
  await moveTo(page.getByRole("tab", { name: /部署の文書/ }), { click: true });
  await sleep(1000);
  await moveTo(page.locator("tr:visible", { hasText: "株式会社ダミー印刷" }).getByText("確認待ち"));
});
await switchUser();

// ---- 確認者 ----
await step("conf-login", async () => {
  await o.login("suzuki");
  await sleep(500);
  await moveTo(todo("確認待ち"));
  await sleep(1200);
  await moveTo(page.getByRole("tab", { name: /部署の文書/ }), { click: true });
  await sleep(900);
  await moveTo(page.locator("tr:visible", { hasText: "株式会社ダミー印刷" }).getByRole("link"), { click: true });
  await page.getByRole("button", { name: "確定して保存する" }).waitFor();
});

await step("conf-check", async () => {
  await sleep(800);
  await moveTo(page.locator('iframe[title="PDF"]:visible'));
  await sleep(1500);
  for (const label of ["取引年月日", "取引先", "金額（税込・円）"]) { await moveTo(o.field(label)); await sleep(1100); }
});

await step("conf-confirm", async () => {
  await moveTo(page.getByRole("button", { name: "確定して保存する" }), { click: true });
  await vt("登録済み", { exact: true }).first().waitFor({ timeout: 30000 });
  await sleep(800);
  await moveTo(page.locator("dt:visible", { hasText: "保存先" }).locator("xpath=following-sibling::dd[1]"));
});

await step("paper", async () => {
  await page.evaluate(() => scrollTo({ top: 0, behavior: "smooth" }));
  await sleep(600);
  await moveTo(todo("原本の廃棄待ち"));
  await sleep(1500);
  await moveTo(vt("登録が確定しました。紙の原本は"));
  await sleep(1800);
  await moveTo(page.getByRole("button", { name: "原本を廃棄したことを記録する" }), { click: true });
  await page.getByRole("button", { name: "原本を廃棄したことを記録する" }).waitFor({ state: "detached", timeout: 30000 });
});

await step("reject-open", async () => {
  await moveTo(page.getByRole("link", { name: "チェック・登録" }), { click: true });
  await moveTo(page.getByRole("tab", { name: /部署の文書/ }), { click: true });
  await sleep(600);
  await moveTo(page.locator("tr:visible", { hasText: "研修運営" }).getByRole("link"), { click: true });
  await page.getByRole("button", { name: "確定して保存する" }).waitFor();
  await sleep(1200);
  const f = page.locator('iframe[title="PDF"]:visible');
  await moveTo(f);
  await sleep(1500);
  // 2 枚目（日付が空欄で押印がない）へ
  await page.mouse.wheel(0, 900);
  await sleep(1500);
});

await step("reject", async () => {
  await moveTo(page.getByRole("button", { name: "差し戻す…" }), { click: true });
  await type(page.getByPlaceholder(/差し戻しの理由/), "押印前の「案」の書類です。押印済みの原本をスキャンし直してください。", 45);
  await sleep(500);
  await moveTo(page.getByRole("button", { name: "差し戻す", exact: true }), { click: true });
  await vt(/に差し戻しました。理由：/).waitFor({ timeout: 30000 });
  await sleep(600);
  await moveTo(vt(/に差し戻しました。理由：/));
});

await step("search", async () => {
  await moveTo(page.getByRole("link", { name: "文書検索" }).first(), { click: true });
  await page.getByRole("heading", { name: "検索条件" }).waitFor();
  await sleep(1000);
  await moveTo(o.field("取引年月日（から）"));
  await sleep(700);
  await moveTo(o.field("金額（円以上）"));
  await sleep(700);
  await type(o.field("取引先（部分一致）"), "テスト工業", 110);
  await moveTo(page.getByRole("button", { name: "検索", exact: true }), { click: true });
  await page.waitForURL(/counterparty=/);
  await sleep(900);
  await moveTo(page.locator("tbody tr:visible").first());
});

await step("ai-search", async () => {
  await moveTo(page.getByRole("link", { name: "AI 検索" }), { click: true });
  await vt(/本文を読み取った文書：/).waitFor();
  await sleep(600);
  for (const m of ["キーワード", "意味で探す"]) { await moveTo(vt(m, { exact: true })); await sleep(700); }
  await moveTo(page.getByLabel("質問する"), { click: true });
  await type(page.locator('input[name="q"]:visible'), "空調設備の保守料はいくらですか？", 90);
  await sleep(400);
  await moveTo(page.getByRole("button", { name: "検索", exact: true }), { click: true });
});

await step("ai-answer", async () => {
  await cut(() => page.getByRole("heading", { name: "AI の回答" }).waitFor({ timeout: 240000 }));
  await sleep(800);
  await moveTo(page.getByRole("heading", { name: "AI の回答" }));
  await sleep(1500);
  const src = page.locator("a[href^='/documents/']:visible");
  if (await src.count()) await moveTo(src.first());
});
await switchUser();

// ---- 部署管理者 ----
await step("admin-login", async () => {
  await o.login("sato");
  await sleep(600);
  await moveTo(vt(/総務部・部署管理者/));
  await sleep(1000);
});

await step("correct", async () => {
  await page.goto(`${B}/documents/3`);
  await page.getByRole("button", { name: "メタデータを訂正…" }).waitFor();
  await sleep(800);
  await moveTo(page.getByRole("button", { name: "メタデータを訂正…" }), { click: true });
  await sleep(800);
  await type(o.field("関連する伝票番号"), "INV-2611-0042", 100);
  await type(o.field("訂正の理由"), "請求書番号を伝票番号として追記", 60);
  await sleep(300);
  await moveTo(page.getByRole("button", { name: "訂正を保存する" }), { click: true });
  await vt(/第2版/).first().waitFor({ timeout: 30000 });
});

await step("correct-done", async () => {
  await sleep(500);
  await moveTo(vt(/第2版/).first());
  await sleep(2500);
  await page.evaluate(() => scrollTo({ top: 0, behavior: "smooth" }));
  await sleep(600);
  await moveTo(page.getByRole("button", { name: "削除…" }));
});

await step("disposal-find", async () => {
  await moveTo(page.getByRole("link", { name: "文書検索" }).first(), { click: true });
  await page.getByRole("heading", { name: "検索条件" }).waitFor();
  await sleep(600);
  await moveTo(o.field("保存期限"));
  await o.field("保存期限").selectOption({ label: "期限切れ" });
  await sleep(500);
  await moveTo(page.getByRole("button", { name: "検索", exact: true }), { click: true });
  await page.waitForURL(/retention=expired/);
  await sleep(800);
  await moveTo(page.locator("tbody tr:visible").first().getByText("2015-04-01"));
  await sleep(1000);
  await moveTo(page.locator("tbody tr:visible").first().getByRole("link").first(), { click: true });
  await page.getByRole("button", { name: "廃棄を申請…" }).waitFor();
});

await step("disposal", async () => {
  await moveTo(page.getByRole("button", { name: "廃棄を申請…" }), { click: true });
  await type(page.getByPlaceholder(/廃棄の理由/), "保存期限（2025-04-01）を過ぎたため", 60);
  await moveTo(page.getByRole("button", { name: "廃棄を申請", exact: true }), { click: true });
  await vt(/さんが廃棄を申請しています/).waitFor({ timeout: 30000 });
  await sleep(800);
  await moveTo(vt(/さんが廃棄を申請しています/));
});
await switchUser();

// ---- 閲覧者 ----
await step("viewer", async () => {
  await o.login("takahashi");
  await sleep(500);
  await moveTo(page.getByRole("link", { name: "文書検索" }).first(), { click: true });
  await vt("全部署の文書を検索できます。").waitFor();
  await moveTo(vt("全部署の文書を検索できます。"));
  await sleep(1500);
  await moveTo(page.locator("tbody tr:visible").first());
  await sleep(1200);
  await moveTo(page.getByRole("link", { name: "索引簿を CSV で出力" }));
});

await step("end", async () => { await sleep(500); });
await sleep(1000);

const video = page.video();
await context.close();
await browser.close();
const videoPath = await video.path();
fs.writeFileSync(`${S}/marks.json`, JSON.stringify({ video: videoPath, marks, cuts }, null, 1));
console.log("  録画:", videoPath, "切り取り", cuts.length, "か所");
