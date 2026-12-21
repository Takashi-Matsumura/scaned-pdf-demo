// タイトル画面とエンド画面を画像にする（make-video.sh から呼ぶ）。
// Homebrew の ffmpeg には文字を描く drawtext が無いことがあるため、HTML で描いて画像にする。
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const S = process.env.VIDEO_WORK || path.join(ROOT, ".video");

// macOS のヒラギノ角ゴシックを、ASCII の名前で作業フォルダに写す（ヘッドレスのブラウザがフォント名で見つけられないため）
for (const [weight, name] of [["W4", "font-reg.ttc"], ["W7", "font-bold.ttc"]]) {
  if (fs.existsSync(`${S}/${name}`)) continue;
  const dir = "/System/Library/Fonts";
  const f = fs.existsSync(dir) && fs.readdirSync(dir).find((x) => x.normalize("NFC").startsWith("ヒラギノ角ゴシック") && x.includes(weight));
  if (f) fs.copyFileSync(path.join(dir, f), `${S}/${name}`);
}
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });

// ヒラギノ角ゴシックをファイルから読み込む（ヘッドレスのブラウザがフォント名で見つけられないため）
const face = `<style>
@font-face{font-family:"JP";src:url("file://${S}/font-reg.ttc");font-weight:400}
@font-face{font-family:"JP";src:url("file://${S}/font-bold.ttc");font-weight:700}
body{margin:0;width:1920px;height:1080px;background:#f5f5f4;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:"JP"}
</style>`;
async function render(html, path) {
  fs.writeFileSync(`${S}/card.html`, `<!doctype html><meta charset="utf-8">${face}<body>${html}</body>`);
  await page.goto(`file://${S}/card.html`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path });
}

// GUIDE で動画を選ぶ（registrant＝登録者の操作説明（既定）、department＝部署での文書管理の流れ、accounting＝経理部向けのサンプルで見る機能と動き）
const GUIDE = process.env.GUIDE || "registrant";
const VIDEO = {
  registrant: { name: "登録者の操作説明", flow: "スキャン → AI チェック → 目視での確認 → ファイル名の確認と登録の申請 → 部署の文書" },
  department: { name: "部署での文書管理の流れ", flow: "登録者の申請 → 確認者の確定・差し戻し → 原本の廃棄の記録 → 検索 → 部署管理者の訂正・削除・廃棄の申請 → 閲覧者" },
  accounting: { name: "経理部向け：サンプルで見る機能と動き", flow: "正常な書類の登録 → 二重申請を防ぐ → スキャンの失敗を見つける" },
}[GUIDE];
if (!VIDEO) throw new Error(`GUIDE が不正です: ${GUIDE}`);
const intro = [{ image: "title.png", id: "title" }];
// 録画の途中に差し込む区切りの画面（役割が変わるところ）。compose.py が chapters.json を読む
const chapters = [];

await render(
  `<div style="font-size:30px;color:#737373;letter-spacing:.1em">スキャン書類の品質チェックと登録・検索</div>
  <div style="font-size:104px;font-weight:700;color:#171717;margin-top:18px">そのスキャンは正しい？</div>
  <div style="font-size:60px;font-weight:700;color:#404040;margin-top:24px;padding:10px 36px;border-radius:14px;background:#fff;border:2px solid #d4d4d4">${VIDEO.name}</div>
  <div style="font-size:${GUIDE === "department" ? 26 : 32}px;color:#525252;margin-top:56px">${VIDEO.flow}</div>
  <div style="position:absolute;bottom:60px;font-size:24px;color:#8a8a8a;text-align:center;line-height:1.8">画面の利用者・部署・書類は、説明のための架空のものです<br>ナレーション：VOICEVOX:四国めたん</div>`,
  `${S}/title.png`,
);
if (GUIDE === "department") {
  // 登場人物（管理者を除く 4 つの役割）
  const roles = [
    ["登録者", "山田 花子", "総務部", "#0ea5e9", ["書類を AI&nbsp;でチェック", "目で確かめて、登録を申請"]],
    ["確認者", "鈴木 一郎", "総務部", "#16a34a", ["申請を PDF&nbsp;と見比べる", "確定するか、理由を付けて、差し戻す", "紙の原本の廃棄を記録"]],
    ["部署管理者", "佐藤 美咲", "総務部", "#d97706", ["確定した文書の訂正・削除", "保存期限を過ぎた文書の、廃棄の申請"]],
    ["閲覧者（全部署）", "高橋 健", "部署なし", "#7c3aed", ["全部署の文書を検索・閲覧", "索引簿を CSV で出力（税務調査・監査）", "登録・確定はしない"]],
  ];
  const card = ([role, name, dept, color, items]) => `<div style="box-sizing:border-box;width:420px;background:#fff;border:2px solid #e5e5e5;border-top:10px solid ${color};border-radius:18px;padding:30px 30px 34px;box-shadow:0 6px 20px rgba(0,0,0,.06)">
    <div style="font-size:40px;font-weight:700;color:${color}">${role}</div>
    <div style="font-size:28px;color:#404040;margin-top:10px">${name}<span style="font-size:22px;color:#8a8a8a;margin-left:12px">${dept}</span></div>
    <ul style="margin:24px 0 0;padding-left:26px;font-size:24px;line-height:1.75;word-break:keep-all;overflow-wrap:anywhere;color:#262626">${items.map((i) => `<li>${i}</li>`).join("")}</ul>
  </div>`;
  await render(
    `<div style="font-size:56px;font-weight:700;color:#171717">登場する人と役割</div>
    <div style="display:flex;gap:28px;margin-top:56px;align-items:stretch">${roles.map(card).join("")}</div>
    <div style="font-size:30px;color:#404040;margin-top:56px">申請した本人とは別の人が確かめてから、正式に保存します</div>
    <div style="font-size:24px;color:#8a8a8a;margin-top:18px">廃棄の承認、部署・利用者の管理はシステム管理者が行います（この動画では扱いません）</div>`,
    `${S}/roles.png`,
  );
  intro.push({ image: "roles.png", id: "roles" });

  // 役割が変わるところで、次の場面を短く説明する区切りの画面
  const scenes = [
    ["reg-login", roles[0], "スキャンした書類を AI でチェックして、登録を申請します"],
    ["conf-login", roles[1], "申請を確かめて、確定か差し戻しをします。原本の廃棄の記録と、文書検索・AI 検索も見ていきます"],
    ["admin-login", roles[2], "確定した文書の訂正・削除と、保存期限を過ぎた文書の廃棄の申請をします"],
    ["viewer", roles[3], "全部署の文書を検索して、索引簿を出力します"],
  ];
  for (const [i, [before, [role, name, dept, color], summary]] of scenes.entries()) {
    const image = `chapter-${before}.png`;
    await render(
      `<div style="font-size:26px;color:#8a8a8a;letter-spacing:.15em">${i + 1} / ${scenes.length}</div>
      <div style="margin-top:28px;padding:18px 56px;border-radius:999px;background:${color};color:#fff;font-size:72px;font-weight:700">${role}</div>
      <div style="font-size:38px;color:#262626;margin-top:30px">${name}<span style="font-size:28px;color:#8a8a8a;margin-left:16px">${dept}</span></div>
      <div style="width:1100px;border-top:2px solid #e5e5e5;margin-top:44px;padding-top:40px;font-size:40px;line-height:1.6;color:#262626;text-align:center;word-break:keep-all;overflow-wrap:anywhere">${summary}</div>`,
      `${S}/${image}`,
    );
    chapters.push({ before, image, seconds: 4 });
  }
}
if (GUIDE === "accounting") {
  // 使うサンプルの紹介（すべて架空の書類）
  const groups = [
    ["正常な書類の登録", "#0ea5e9", ["請求書（テスト工業）", "領収書（日付が和暦）"]],
    ["二重申請を防ぐ", "#16a34a", ["同じ請求書をもう一度スキャン"]],
    ["スキャンの失敗を見つける", "#dc2626", ["傾き・暗すぎる・天地逆", "ページ抜け・1枚目だけ", "解像度が低い・指の写り込み", "白紙の混入（要確認）"]],
  ];
  const box = ([title, color, items]) => `<div style="box-sizing:border-box;width:520px;background:#fff;border:2px solid #e5e5e5;border-top:10px solid ${color};border-radius:18px;padding:30px 34px 34px;box-shadow:0 6px 20px rgba(0,0,0,.06)">
    <div style="font-size:36px;font-weight:700;color:${color};white-space:nowrap">${title}</div>
    <ul style="margin:24px 0 0;padding-left:28px;font-size:28px;line-height:1.8;color:#262626">${items.map((i) => `<li>${i}</li>`).join("")}</ul>
  </div>`;
  await render(
    `<div style="font-size:56px;font-weight:700;color:#171717">この動画で使うサンプル</div>
    <div style="font-size:28px;color:#525252;margin-top:20px">請求書・領収書・見積書・納品書・注文書（すべて架空の会社の書類です）</div>
    <div style="display:flex;gap:32px;margin-top:56px;align-items:stretch">${groups.map(box).join("")}</div>`,
    `${S}/samples.png`,
  );
  intro.push({ image: "samples.png", id: "samples" });
  const scenes = [
    ["ok-upload", groups[0], "正しくスキャンした書類で、AI のチェックと、登録の申請までの流れを見ます"],
    ["dup-intro", groups[1], "同じ書類を二度登録しようとすると、どうなるかを見ます"],
    ["ng-skew", groups[2], "よくあるスキャンの失敗を、AI がどう見つけて知らせるかを見ます"],
  ];
  for (const [i, [before, [title, color], summary]] of scenes.entries()) {
    const image = `chapter-${before}.png`;
    await render(
      `<div style="font-size:26px;color:#8a8a8a;letter-spacing:.15em">${i + 1} / ${scenes.length}</div>
      <div style="margin-top:28px;padding:18px 56px;border-radius:999px;background:${color};color:#fff;font-size:68px;font-weight:700">${title}</div>
      <div style="width:1100px;border-top:2px solid #e5e5e5;margin-top:44px;padding-top:40px;font-size:40px;line-height:1.6;color:#262626;text-align:center;word-break:keep-all;overflow-wrap:anywhere">${summary}</div>`,
      `${S}/${image}`,
    );
    chapters.push({ before, image, seconds: 4 });
  }
}
await render(
  `<div style="font-size:64px;font-weight:700;color:#171717">ご覧いただき、ありがとうございました</div>
  <div style="font-size:30px;color:#525252;margin-top:40px">そのスキャンは正しい？ ／ ${VIDEO.name}</div>
  <div style="font-size:34px;color:#404040;margin-top:90px">ナレーション：VOICEVOX:四国めたん</div>`,
  `${S}/end.png`,
);
// 最初に出す画面の順番（compose.py が読む）
fs.writeFileSync(`${S}/intro.json`, JSON.stringify(intro));
fs.writeFileSync(`${S}/chapters.json`, JSON.stringify(chapters));
await browser.close();
console.log("  タイトル・エンド画面を作りました");
