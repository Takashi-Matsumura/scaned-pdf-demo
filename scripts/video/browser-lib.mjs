// 部署での文書管理の流れの動画（seed-department.mjs・record-department.mjs）で共通のブラウザ操作。
// 画面の文言で要素を探すので、アプリの文言を変えたらここも直す。
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
export const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const S = process.env.VIDEO_WORK || path.join(ROOT, ".video");
export const B = process.env.DEMO_BASE_URL || "http://127.0.0.1:8021";
export const PW = () => fs.readFileSync(`${S}/demo_pw`, "utf8").trim();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 録画に映すマウスカーソル */
export const CURSOR_SCRIPT = () => {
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
};

/** ページに結び付けた操作。fast=true ならカーソルを動かさずに素早く操作する（撮影前の準備用） */
export function ops(page, { fast = false } = {}) {
  async function moveTo(loc, { click = false } = {}) {
    await loc.scrollIntoViewIfNeeded();
    if (fast) {
      if (click) await loc.click();
      return;
    }
    const b = await loc.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 30 });
    await sleep(250);
    if (click) { await page.mouse.down(); await sleep(80); await page.mouse.up(); await sleep(300); }
  }
  async function type(loc, text, delay = 70) {
    await moveTo(loc, { click: true });
    await loc.fill("");
    if (fast) await loc.fill(text);
    else await page.keyboard.type(text, { delay });
  }
  /** 見出し（ラベル）から入力欄（input・select・textarea）を探す */
  const field = (label) =>
    page.locator("label:visible").filter({ has: page.locator("span", { hasText: new RegExp(`^${label}`) }) }).locator("input, select, textarea").first();
  async function setField(label, value) {
    const el = field(label);
    const tag = await el.evaluate((e) => e.tagName);
    if (tag === "SELECT") {
      await moveTo(el);
      await el.selectOption({ label: value });
    } else if ((await el.getAttribute("type")) === "date") {
      await moveTo(el);
      await el.fill(value);
    } else {
      await el.fill("");
      await type(el, value);
    }
  }
  async function login(id) {
    if (!page.url().includes("/login")) await page.goto(`${B}/login`);
    // 画面の準備（ハイドレーション）前に打った文字は消えるので待つ
    await page.waitForLoadState("networkidle");
    await sleep(fast ? 300 : 1000);
    await type(page.locator('input[name="loginId"]'), id, 90);
    await type(page.locator('input[name="password"]'), PW(), 40);
    await moveTo(page.getByRole("button", { name: "ログイン", exact: true }), { click: true });
    // 閲覧者は登録画面ではなく文書検索に移ることがあるので、ログイン画面を離れたことだけを待つ
    await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  }
  async function logout() {
    await moveTo(page.getByRole("button", { name: "ログアウト" }), { click: true });
    await page.waitForURL(/\/login/);
    // ログアウト後のログイン画面は、前回のログインの「確認しています…」のまま残ることがある（Next.js が画面の状態を残すため）。
    // 読み込み直して、まっさらなログイン画面にする
    await page.reload();
  }
  const vt = (t, opts) => page.getByText(t, opts).filter({ visible: true });
  /** 「要確認」の指摘（ページごと・書類全体）にすべてチェックを入れる */
  async function checkAllReview() {
    const pages = page.locator('input[aria-label$="枚目を目視で確認した"]:not(:checked)');
    while (await pages.count()) { await moveTo(pages.first(), { click: true }); await sleep(300); }
    const card = page.locator("section", { hasText: /秒でチェック完了/ }).last();
    const doc = card.locator('input[type="checkbox"]:not(:checked)');
    while (await doc.count()) { await moveTo(doc.first(), { click: true }); await sleep(300); }
  }
  /** PDF を読み込み、チェックと AI の読み取りが終わるまで待つ */
  async function upload(pdf) {
    // 画面の準備（ハイドレーション）前に渡したファイルは無視されるので待つ
    await page.waitForLoadState("networkidle");
    await sleep(1000);
    await page.locator('input[type="file"]').setInputFiles(pdf);
    await vt(/秒でチェック完了/).last().waitFor({ timeout: 180000 });
    await vt("AI が登録項目を読み取りました").waitFor({ timeout: 180000 });
  }
  async function openRequestForm() {
    await moveTo(page.getByRole("button", { name: "この書類の登録を申請する" }), { click: true });
    await page.getByRole("button", { name: "登録を申請する", exact: true }).waitFor({ timeout: 60000 });
  }
  /** 入力欄に値を入れる（{見出し: 値} の順に） */
  async function fillForm(values) {
    for (const [label, value] of Object.entries(values)) await setField(label, value);
  }
  async function submitRequest() {
    await moveTo(page.getByRole("button", { name: "登録を申請する", exact: true }), { click: true });
    // 似た文書があると警告が出るので、別の書類だと確かめたことにチェックして申請し直す
    const ack = vt("上の文書を確かめ、別の書類であることを確認しました", { exact: false });
    const done = vt("登録を申請しました");
    await Promise.race([done.waitFor({ timeout: 30000 }), ack.waitFor({ timeout: 30000 })]);
    if (!(await done.isVisible())) {
      await moveTo(ack, { click: true });
      await moveTo(page.getByRole("button", { name: "登録を申請する", exact: true }), { click: true });
      await done.waitFor({ timeout: 30000 });
    }
  }
  return { moveTo, type, field, setField, login, logout, checkAllReview, upload, openRequestForm, fillForm, submitRequest };
}
