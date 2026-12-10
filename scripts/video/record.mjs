// 登録者の操作を録画する（make-video.sh から呼ぶ）。
// 手順ごとに開始時刻を記録し（marks.json）、ナレーションの長さ（durations.json）に合わせて間を取る。
// 画面には、操作が見えるようにマウスカーソルを描く。ファイル名のきまりの注釈は動画のための表示（アプリの画面ではない）。
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const S = process.env.VIDEO_WORK || path.join(ROOT, ".video");
const B = process.env.DEMO_BASE_URL || "http://127.0.0.1:8021";
// ダミーの契約書（npm run samples で作る）。3 枚目が白紙で「要確認」になる
const PDF = path.join(ROOT, "samples/04-blank-p3.pdf");
const PW = fs.readFileSync(`${S}/demo_pw`, "utf8").trim();
const dur = JSON.parse(fs.readFileSync(`${S}/durations.json`, "utf8"));
const W = 1600, H = 900;
const TXN_DATE = "2026-10-31";

fs.rmSync(`${S}/rec`, { recursive: true, force: true });
// PLAYWRIGHT_CHANNEL=chrome なら、インストール済みの Google Chrome を使う
const browser = await chromium.launch({ headless: true, args: ["--lang=ja-JP"], channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
const context = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${S}/rec`, size: { width: W, height: H } }, locale: "ja-JP" });
// 録画に映るカーソル
await context.addInitScript(() => {
  const add = () => {
    const c = document.createElement("div");
    c.id = "__cursor";
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M3 2l7 19 2.5-7.5L20 11z" fill="#111" stroke="#fff" stroke-width="1.5"/></svg>';
    Object.assign(c.style, { position: "fixed", left: "0", top: "0", zIndex: "2147483647", pointerEvents: "none", transition: "transform 0.08s", transform: "translate(-100px,-100px)" });
    document.documentElement.appendChild(c);
    let x = -100, y = -100;
    addEventListener("mousemove", (e) => { x = e.clientX; y = e.clientY; c.style.transform = `translate(${x - 3}px,${y - 2}px)`; }, true);
    addEventListener("mousedown", () => { c.style.transform = `translate(${x - 3}px,${y - 2}px) scale(0.8)`; }, true);
    addEventListener("mouseup", () => { c.style.transform = `translate(${x - 3}px,${y - 2}px)`; }, true);
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", add); else add();
});
const page = await context.newPage();
const t0 = Date.now();
page.on("dialog", (d) => d.accept());
const marks = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let mx = W / 2, my = H / 2;
async function moveTo(loc, { click = false, dx = 0, dy = 0 } = {}) {
  await loc.scrollIntoViewIfNeeded();
  const b = await loc.boundingBox();
  const x = b.x + b.width / 2 + dx, y = b.y + b.height / 2 + dy;
  await page.mouse.move(x, y, { steps: 30 });
  mx = x; my = y;
  await sleep(250);
  if (click) { await page.mouse.down(); await sleep(80); await page.mouse.up(); await sleep(300); }
}
/** 書類全体への指摘（結果欄）のチェックを入れる */
async function checkDocLevel() {
  const card = page.locator("section", { hasText: /秒でチェック完了/ }).last();
  const unchecked = card.locator('input[type="checkbox"]:not(:checked)');
  while (await unchecked.count()) {
    await moveTo(unchecked.first(), { click: true });
    await sleep(500);
  }
}
async function step(id, fn) {
  const start = Date.now();
  if (id) marks.push({ id, t: (start - t0) / 1000 });
  try {
    await fn();
  } catch (e) {
    await page.screenshot({ path: `${S}/fail-${id}.png` });
    throw e;
  }
  const need = (id ? dur[id] * 1000 + 700 : 0) - (Date.now() - start);
  if (need > 0) await sleep(need);
}

await page.goto(`${B}/login`);
await page.mouse.move(mx, my);
await sleep(800);

await step("login", async () => {
  await sleep(1500);
  await moveTo(page.getByRole("link", { name: /でログイン/ }));
  await sleep(1800);
  await moveTo(page.locator('input[name="loginId"]'), { click: true });
  await page.keyboard.type("yamada", { delay: 90 });
  await moveTo(page.locator('input[name="password"]'), { click: true });
  await page.keyboard.type(PW, { delay: 60 });
  await moveTo(page.getByRole("button", { name: "ログイン", exact: true }), { click: true });
  await page.waitForURL(`${B}/`);
});

await step("home", async () => {
  await sleep(1500);
  await moveTo(page.getByText("スキャンした PDF をここにドロップ"));
});

await step("checking", async () => {
  await page.locator('input[type="file"]').setInputFiles(PDF);
  await page.getByText(/秒でチェック完了/).waitFor({ timeout: 120000 });
});

// 要確認のページ（チェックボックスのあるページ）
const boxes = page.locator('input[aria-label$="枚目を目視で確認した"]');
await boxes.first().waitFor();
const labels = await boxes.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
console.log("  要確認のページ:", labels.join("・"));

await step("warn", async () => {
  const first = labels[0].replace(/を目視で確認した$/, "");
  await moveTo(page.getByRole("button", { name: new RegExp(`^${first}`) }).first(), { click: true });
  await sleep(800);
  await moveTo(page.locator("section", { hasText: /枚目の指摘/ }).locator("li").first());
});

await step("check", async () => {
  for (const l of labels) {
    await moveTo(page.getByLabel(l), { click: true });
    await sleep(600);
  }
  await sleep(800);
  await checkDocLevel();
  await sleep(800);
  await moveTo(page.getByText(/目視での確認：/));
});

await step("form", async () => {
  await page.getByText("AI が登録項目を読み取りました").waitFor({ timeout: 180000 });
  await moveTo(page.getByRole("button", { name: "この書類の登録を申請する" }), { click: true });
  await page.getByRole("button", { name: "登録を申請する", exact: true }).waitFor({ timeout: 60000 });
  await sleep(1500);
  const ai = page.locator("input.bg-violet-100, select.bg-violet-100");
  const n = await ai.count();
  for (let i = 0; i < Math.min(n, 3); i++) { await moveTo(ai.nth(i)); await sleep(900); }
});

await step("naming", async () => {
  // 取引年月日が空なら入れる（AI が読み取れなかった場合）。入れるとファイル名の見本が完成する
  const txn = page.locator('input[type="date"]').first();
  if (!(await txn.inputValue())) {
    await moveTo(txn, { click: true });
    await txn.fill(TXN_DATE);
    await sleep(800);
  }
  const box = page.getByText("保存時のファイル名").locator("..");
  await moveTo(box);
  await sleep(1500);
  // ファイル名の上を左から右へなぞる
  const b = await box.locator("p").last().boundingBox();
  await page.mouse.move(b.x + 10, b.y + b.height + 6, { steps: 20 });
  await page.mouse.move(b.x + b.width - 10, b.y + b.height + 6, { steps: 90 });
  // 動画のための注釈：ファイル名を部分ごとに大きく示す（アプリの画面ではない）
  const name = (await box.locator("p").last().innerText()).trim();
  await page.evaluate((name) => {
    const parts = name.replace(/\.pdf$/, "").split("_");
    const labels = ["文書ID", "取引年月日", "取引先", "金額", "書類種別"];
    const el = document.createElement("div");
    el.id = "__callout";
    Object.assign(el.style, { position: "fixed", left: "28px", top: "220px", width: "900px", zIndex: "2147483646", background: "rgba(255,255,255,.97)", border: "3px solid #0ea5e9", borderRadius: "16px", padding: "26px 28px", boxShadow: "0 10px 30px rgba(0,0,0,.18)", fontFamily: "inherit", opacity: "0", transition: "opacity .4s" });
    const cell = (v, l, i) => `<div style="display:flex;flex-direction:column;align-items:center;gap:6px"><div style="font-family:ui-monospace,monospace;font-size:24px;font-weight:700;padding:8px 10px;border-radius:8px;background:${["#e0f2fe","#fef3c7","#dcfce7","#fce7f3","#ede9fe"][i]}">${v.replace("D（登録時に採番）","D000001")}</div><div style="font-size:16px;color:#404040">${l}</div></div>`;
    el.innerHTML = `<div style="font-size:22px;font-weight:700;margin-bottom:18px">保存時のファイル名のきまり</div>
      <div style="display:flex;flex-wrap:wrap;align-items:flex-start;gap:6px">${parts.map((v, i) => cell(v, labels[i] ?? "", i) + (i < parts.length - 1 ? '<div style="font-size:26px;padding-top:6px">_</div>' : "")).join("")}<div style="font-size:24px;font-family:ui-monospace,monospace;padding-top:8px">.pdf</div></div>
      <ul style="margin:20px 0 0;padding-left:22px;font-size:18px;line-height:1.8;color:#262626">
        <li>文書ID は申請したときに付く（例：D000001）</li>
        <li>取引年月日・取引先・金額は、電子帳簿保存法で検索に使う項目</li>
        <li>金額の記載がないときは 0</li>
        <li>確定すると「部署コード / 取引年」のフォルダに保存（例：SOUMU / 2026 /）</li>
      </ul>`;
    document.body.appendChild(el);
    requestAnimationFrame(() => (el.style.opacity = "1"));
  }, name);
  await sleep(1000);
  await moveTo(page.locator("#__callout"));
});

await step("submit", async () => {
  await page.evaluate(() => document.getElementById("__callout")?.remove());
  await moveTo(page.getByRole("button", { name: "登録を申請する", exact: true }), { click: true });
  await page.getByText("登録を申請しました").waitFor({ timeout: 30000 });
  await sleep(500);
  await moveTo(page.getByText("登録を申請しました"));
});

await step("docs", async () => {
  await moveTo(page.getByRole("tab", { name: /部署の文書/ }), { click: true });
  await sleep(1200);
  await moveTo(page.getByText("自分").first());
});

// 同じ書類をもう一度読み込む（ナレーションなしの準備）
await step(null, async () => {
  await moveTo(page.getByRole("tab", { name: "スキャンして登録" }), { click: true });
  await sleep(600);
  await moveTo(page.getByRole("button", { name: /PDF を追加/ }));
  await page.locator('input[type="file"]').setInputFiles(PDF);
  await page.getByText(/秒でチェック完了/).last().waitFor({ timeout: 120000 });
  await sleep(500);
  const b2 = page.locator('input[aria-label$="枚目を目視で確認した"]');
  await b2.first().waitFor();
  for (const l of await b2.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))) {
    await moveTo(page.getByLabel(l), { click: true });
  }
  await checkDocLevel();
  await page.getByText("AI が登録項目を読み取りました").waitFor({ timeout: 180000 });
  await moveTo(page.getByRole("button", { name: "この書類の登録を申請する" }), { click: true });
  await page.getByRole("button", { name: "登録を申請する", exact: true }).waitFor({ timeout: 60000 });
  const txn = page.locator('input[type="date"]').first();
  if (!(await txn.inputValue())) {
    await moveTo(txn, { click: true });
    await txn.fill(TXN_DATE);
  }
  await moveTo(page.getByRole("button", { name: "登録を申請する", exact: true }), { click: true });
});

await step("dup", async () => {
  const warn = page.getByText("同じ書類がすでに申請・登録されているかもしれません", { exact: true });
  await warn.waitFor({ timeout: 30000 });
  await moveTo(warn);
  await sleep(1500);
  await moveTo(page.locator("li", { hasText: "確認待ち" }).first());
});

await step("discard", async () => {
  await moveTo(page.getByRole("button", { name: /申請せずにこのスキャンを破棄する/ }), { click: true });
  await page.getByRole("button", { name: /申請せずにこのスキャンを破棄する/ }).waitFor({ state: "detached", timeout: 15000 });
  await sleep(800);
});

await step("end", async () => { await sleep(500); });
await sleep(1000);

const video = page.video();
await context.close();
await browser.close();
const videoPath = await video.path();
fs.writeFileSync(`${S}/marks.json`, JSON.stringify({ video: videoPath, marks }, null, 1));
console.log("  録画:", videoPath);
