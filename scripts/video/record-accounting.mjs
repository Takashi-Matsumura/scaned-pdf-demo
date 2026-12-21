// 経理部向けの動画（サンプルの書類で見る機能と動き）を録画する（make-video.sh から呼ぶ）。
// 前提：make-accounting-docs.mjs で {VIDEO_WORK}/docs/ にサンプルを作ってあること。
// 手順ごとに開始時刻を記録し（marks.json）、ナレーションの長さ（durations.json）に合わせて間を取る。
// AI のチェックや読み取りを待つ間は cut() で囲み、合成のときに切り取る（marks.json の cuts）。
import fs from "node:fs";
import path from "node:path";
import { chromium, ops, B, S, sleep, CURSOR_SCRIPT } from "./browser-lib.mjs";

const dur = JSON.parse(fs.readFileSync(`${S}/durations.json`, "utf8"));
const DOCS = path.join(S, "docs");
const doc = (prefix) => path.join(DOCS, fs.readdirSync(DOCS).find((f) => f.startsWith(prefix)));
const W = 1600, H = 900;

fs.rmSync(`${S}/rec`, { recursive: true, force: true });
const browser = await chromium.launch({ headless: true, args: ["--lang=ja-JP"], channel: process.env.PLAYWRIGHT_CHANNEL || "chrome" });
const context = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${S}/rec`, size: { width: W, height: H } }, locale: "ja-JP" });
await context.addInitScript(CURSOR_SCRIPT);
const page = await context.newPage();
page.on("dialog", (d) => d.accept());
const o = ops(page);
const { moveTo } = o;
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
/** いま表示している書類の結果欄 */
const resultCard = () => page.locator("section:visible", { hasText: /秒でチェック完了/ }).first();

/** PDF を読み込み、チェックが終わるまで待つ（待ち時間は切り取る） */
async function upload(file) {
  const name = path.basename(file);
  await moveTo(page.getByRole("button", { name: /PDF を追加/ }).or(vt("スキャンした PDF をここにドロップ")).first());
  await cut(async () => {
    await page.locator('input[type="file"]').setInputFiles(file);
    await page.locator("section:visible", { hasText: name }).getByText(/秒でチェック完了/).waitFor({ timeout: 180000 });
  });
  await sleep(600);
}
/** AI の読み取りが終わるのを待って、申請の入力画面を開く */
async function openForm() {
  await cut(() => vt("AI が登録項目を読み取りました").waitFor({ timeout: 180000 }));
  await o.openRequestForm();
  await sleep(1000);
}
/** AI の読み取りが外れていれば、正しい値に直す（架空の書類の内容）。件名が空なら入れる */
async function fixFields(fix, title) {
  for (const [label, value] of Object.entries(fix)) {
    const el = o.field(label);
    const cur = await el.evaluate((e) => (e.tagName === "SELECT" ? e.options[e.selectedIndex]?.text : e.value));
    if (String(cur).replace(/,/g, "") !== value) {
      console.log(`  AI の読み取りを直します: ${label} ${cur} → ${value}`);
      await o.setField(label, value);
    }
  }
  if (!(await o.field("件名").inputValue())) await o.setField("件名", title);
}
/** 再スキャン・要確認の書類：結果の見出しと、指摘のあるページを指す */
async function showProblem(kind = "再スキャンが必要です") {
  await moveTo(vt(kind).first());
  await sleep(1200);
  await moveTo(resultCard().locator("li").first());
  await sleep(1500);
  const pageNote = page.locator("section:visible", { hasText: /枚目の指摘/ }).last();
  if (await pageNote.count()) await moveTo(pageNote);
}

await cut(async () => {
  await page.goto(`${B}/login`);
  await page.mouse.move(W / 2, H / 2);
  await sleep(800);
}, { margin: 0 });

// ---- 1. 正常な書類の登録 ----
await step("login", async () => {
  await sleep(800);
  await o.login("yamada");
  await sleep(600);
});

const INVOICE = { 書類種別: "請求書", 取引年月日: "2026-12-10", 取引先: "テスト工業株式会社", "金額（税込・円）": "330000" };
await step("ok-upload", async () => {
  await upload(doc("01_"));
  await moveTo(vt(/秒でチェック完了/).first());
  await sleep(800);
  await moveTo(vt("問題は見つかりませんでした。").first());
});

await step("ok-form", async () => {
  await openForm();
  await fixFields(INVOICE, "システム保守作業（2026年11月分）");
  for (const label of ["取引年月日", "取引先", "金額（税込・円）"]) { await moveTo(o.field(label)); await sleep(1500); }
  await moveTo(page.locator("main img:visible, main canvas:visible").first());
});

await step("ok-submit", async () => {
  await o.submitRequest();
  await sleep(800);
  await moveTo(vt("登録を申請しました").first());
  await sleep(1200);
  await moveTo(page.getByRole("tab", { name: /部署の文書/ }), { click: true });
  await sleep(1200);
  await moveTo(page.locator("tr:visible", { hasText: "テスト工業" }).getByText("確認待ち"));
  await sleep(1500);
  await moveTo(page.getByRole("tab", { name: "スキャンして登録" }), { click: true });
});

await step("wareki", async () => {
  await upload(doc("02_"));
  await openForm();
  await moveTo(page.locator("main img:visible, main canvas:visible").first());
  await sleep(2500);
  await moveTo(o.field("取引年月日"));
  await sleep(3500);
  await fixFields({ 書類種別: "領収書", 取引年月日: "2026-12-15", 取引先: "ダミー印刷株式会社", "金額（税込・円）": "16500" }, "名刺印刷代");
  await sleep(1500);
  await o.submitRequest();
});

// ---- 2. 二重申請を防ぐ ----
await step("dup-intro", async () => {
  await upload(doc("04_"));
  await openForm();
  await fixFields(INVOICE, "システム保守作業（2026年11月分）");
});

await step("dup", async () => {
  await moveTo(page.getByRole("button", { name: "登録を申請する", exact: true }), { click: true });
  const warn = vt("同じ書類がすでに申請・登録されているかもしれません", { exact: true });
  await warn.waitFor({ timeout: 30000 });
  await moveTo(warn);
  await sleep(1500);
  await moveTo(page.locator("li:visible", { hasText: "確認待ち" }).first());
});

await step("discard", async () => {
  await moveTo(page.getByRole("button", { name: /申請せずにこのスキャンを破棄する/ }), { click: true });
  await page.getByRole("button", { name: /申請せずにこのスキャンを破棄する/ }).waitFor({ state: "detached", timeout: 15000 });
  await sleep(800);
});

// ---- 3. スキャンの失敗を見つける ----
for (const [id, prefix] of [
  ["ng-skew", "08_"],
  ["ng-dark", "09_"],
  ["ng-upside", "12_"],
  ["ng-missing", "10_"],
  ["ng-firstonly", "16_"],
  ["ng-lowres", "14_"],
  ["ng-finger", "15_"],
]) {
  await step(id, async () => {
    await upload(doc(prefix));
    await showProblem();
  });
}

await step("warn-blank", async () => {
  await upload(doc("13_"));
  await showProblem("要確認");
  await sleep(1000);
  await o.checkAllReview();
  await sleep(600);
  await moveTo(page.getByRole("button", { name: "この書類の登録を申請する" }));
});

await step("summary", async () => {
  for (const prefix of ["08_", "09_", "12_", "13_"]) {
    const name = path.basename(doc(prefix)).replace(/\.pdf$/, "").slice(0, 8);
    await moveTo(page.getByRole("button", { name: new RegExp(name) }).first());
    await sleep(900);
  }
  await moveTo(page.getByRole("button", { name: new RegExp(path.basename(doc("09_")).slice(0, 8)) }).first(), { click: true });
  await sleep(1200);
  await moveTo(resultCard());
});

await step("end", async () => { await sleep(500); });
await sleep(1000);

const video = page.video();
await context.close();
await browser.close();
const videoPath = await video.path();
fs.writeFileSync(`${S}/marks.json`, JSON.stringify({ video: videoPath, marks, cuts }, null, 1));
console.log("  録画:", videoPath, "切り取り", cuts.length, "か所");
