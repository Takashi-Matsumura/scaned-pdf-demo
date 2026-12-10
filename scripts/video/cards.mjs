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

await render(
  `<div style="font-size:30px;color:#737373;letter-spacing:.1em">スキャン書類の品質チェックと登録・検索</div>
  <div style="font-size:104px;font-weight:700;color:#171717;margin-top:18px">そのスキャンは正しい？</div>
  <div style="font-size:60px;font-weight:700;color:#404040;margin-top:24px;padding:10px 36px;border-radius:14px;background:#fff;border:2px solid #d4d4d4">登録者の操作説明</div>
  <div style="font-size:32px;color:#525252;margin-top:56px">スキャン → AI チェック → 目視での確認 → ファイル名の確認と登録の申請 → 部署の文書</div>
  <div style="position:absolute;bottom:60px;font-size:24px;color:#8a8a8a;text-align:center;line-height:1.8">画面の利用者・部署・書類は、説明のための架空のものです<br>ナレーション：VOICEVOX:四国めたん</div>`,
  `${S}/title.png`,
);
await render(
  `<div style="font-size:64px;font-weight:700;color:#171717">ご覧いただき、ありがとうございました</div>
  <div style="font-size:30px;color:#525252;margin-top:40px">そのスキャンは正しい？ ／ 登録者の操作説明</div>
  <div style="font-size:34px;color:#404040;margin-top:90px">ナレーション：VOICEVOX:四国めたん</div>`,
  `${S}/end.png`,
);
await browser.close();
console.log("  タイトル・エンド画面を作りました");
