// ダミーの「スキャン済み契約書」PDF を生成する。
// 実在の書類は使わない。失敗パターン（傾き・天地逆・白紙・欠け・ピンボケ・暗い・
// ページ抜け・指の写り込み・低解像度）を1件ずつ仕込んだ PDF を samples/ に出力する。
//
//   node scripts/make-samples.mjs

import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { PDFDocument } from "pdf-lib";

const OUT_DIR = path.resolve("samples");
const A4_PT = { w: 595.28, h: 841.89 };
const DPI = 200;
const PX = { w: Math.round((A4_PT.w / 72) * DPI), h: Math.round((A4_PT.h / 72) * DPI) };

const ARTICLES = [
  ["第1条（目的）", "甲は乙に対し、本契約に定める業務を委託し、乙はこれを受託する。"],
  ["第2条（委託業務）", "委託業務の内容は、別紙仕様書に定めるとおりとする。"],
  ["第3条（契約期間）", "本契約の期間は、締結日から1年間とする。ただし、期間満了の"],
  ["", "1か月前までに甲乙いずれからも申し出がない場合は、同一条件で更新する。"],
  ["第4条（報酬）", "委託業務の報酬は、別途甲乙協議のうえ定める。"],
  ["第5条（秘密保持）", "甲及び乙は、本契約に関して知り得た相手方の秘密情報を、"],
  ["", "相手方の書面による承諾なく第三者に開示又は漏えいしてはならない。"],
  ["第6条（再委託）", "乙は、甲の事前の書面による承諾なく、委託業務を再委託しない。"],
  ["第7条（解除）", "甲又は乙は、相手方が本契約に違反したときは、本契約を解除できる。"],
  ["第8条（協議）", "本契約に定めのない事項は、甲乙誠意をもって協議のうえ解決する。"],
];

function esc(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** 1ページ分の SVG（論理サイズ 1240x1754 基準） */
function pageSvg(pageNo, total) {
  const W = 1240;
  const H = 1754;
  const font = "Hiragino Mincho ProN, Hiragino Sans, serif";
  const lines = [];
  let y = 220;
  if (pageNo === 1) {
    lines.push(
      `<text x="${W / 2}" y="${y}" font-size="56" text-anchor="middle" font-family="${font}">業務委託契約書（サンプル）</text>`,
    );
    y += 110;
    lines.push(
      `<text x="140" y="${y}" font-size="30" font-family="${font}">株式会社サンプル商事（以下「甲」）と、テスト工業株式会社（以下「乙」）は、</text>`,
    );
    y += 50;
    lines.push(
      `<text x="140" y="${y}" font-size="30" font-family="${font}">次のとおり業務委託契約を締結する。※本書は動作確認用のダミーです。</text>`,
    );
    y += 90;
  } else {
    y += 40;
  }
  // ページごとに条文をずらして中身を変える
  const offset = ((pageNo - 1) * 3) % ARTICLES.length;
  for (let i = 0; i < 9; i++) {
    const [head, body] = ARTICLES[(offset + i) % ARTICLES.length];
    if (head) {
      lines.push(
        `<text x="140" y="${y}" font-size="32" font-weight="bold" font-family="${font}">${esc(head)}</text>`,
      );
      y += 52;
    }
    lines.push(
      `<text x="180" y="${y}" font-size="30" font-family="${font}">${esc(body)}</text>`,
    );
    y += 70;
  }
  if (pageNo === total) {
    y += 40;
    lines.push(
      `<text x="700" y="${y}" font-size="30" font-family="${font}">甲　株式会社サンプル商事　　印</text>`,
      `<circle cx="1110" cy="${y - 10}" r="42" fill="none" stroke="#c0392b" stroke-width="5"/>`,
      `<text x="1110" y="${y + 2}" font-size="30" fill="#c0392b" text-anchor="middle" font-family="${font}">甲</text>`,
    );
    y += 80;
    lines.push(
      `<text x="700" y="${y}" font-size="30" font-family="${font}">乙　テスト工業株式会社　　　印</text>`,
      `<circle cx="1110" cy="${y - 10}" r="42" fill="none" stroke="#c0392b" stroke-width="5"/>`,
      `<text x="1110" y="${y + 2}" font-size="30" fill="#c0392b" text-anchor="middle" font-family="${font}">乙</text>`,
    );
  }
  lines.push(
    `<text x="${W / 2}" y="${H - 90}" font-size="28" text-anchor="middle" font-family="${font}">- ${pageNo} / ${total} -</text>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<rect width="100%" height="100%" fill="#f6f5f0"/>
${lines.join("\n")}
</svg>`;
}

async function renderPage(pageNo, total, { width = PX.w, height = PX.h } = {}) {
  return sharp(Buffer.from(pageSvg(pageNo, total)))
    .resize(width, height)
    .flatten({ background: "#f6f5f0" })
    .removeAlpha()
    .png()
    .toBuffer();
}

// ---- 失敗パターン ----

async function skew(buf, deg) {
  const meta = await sharp(buf).metadata();
  const rotated = await sharp(buf).rotate(deg, { background: "#f6f5f0" }).toBuffer();
  const r = await sharp(rotated).metadata();
  return sharp(rotated)
    .extract({
      left: Math.floor((r.width - meta.width) / 2),
      top: Math.floor((r.height - meta.height) / 2),
      width: meta.width,
      height: meta.height,
    })
    .png()
    .toBuffer();
}

async function upsideDown(buf) {
  return sharp(buf).rotate(180).png().toBuffer();
}

async function blankPage() {
  // ほぼ白紙（わずかな汚れ）
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PX.w}" height="${PX.h}">
<rect width="100%" height="100%" fill="#f6f5f0"/>
<circle cx="300" cy="900" r="2" fill="#bbb"/><circle cx="1000" cy="300" r="1.5" fill="#ccc"/>
</svg>`;
  return sharp(Buffer.from(svg)).removeAlpha().png().toBuffer();
}

async function cutOff(buf) {
  // 原稿が右にずれて置かれ、右端が切れ、左に原稿台の黒い帯が出た状態
  const shift = Math.round(PX.w * 0.18);
  const part = await sharp(buf)
    .extract({ left: 0, top: 0, width: PX.w - shift, height: PX.h })
    .toBuffer();
  return sharp({
    create: { width: PX.w, height: PX.h, channels: 3, background: "#1a1a1a" },
  })
    .composite([{ input: part, left: shift, top: 0 }])
    .png()
    .toBuffer();
}

async function blurry(buf) {
  return sharp(buf).blur(4).png().toBuffer();
}

async function dark(buf) {
  return sharp(buf).linear(0.45, 0).png().toBuffer();
}

async function finger(buf) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PX.w}" height="${PX.h}">
<ellipse cx="${PX.w - 60}" cy="${PX.h * 0.55}" rx="150" ry="230" fill="#d9a08a"/>
<ellipse cx="${PX.w - 80}" cy="${PX.h * 0.55 - 150}" rx="70" ry="60" fill="#e6b9a6"/>
</svg>`;
  return sharp(buf)
    .composite([{ input: Buffer.from(svg) }])
    .png()
    .toBuffer();
}

async function colorBars(buf) {
  const m = Math.round(PX.w * 0.08);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PX.w}" height="${PX.h}">
<rect x="${m}" y="${PX.h * 0.04}" width="${PX.w - m * 2}" height="${PX.h * 0.025}" fill="#c8502d"/>
<rect x="${m}" y="${PX.h * 0.88}" width="${PX.w * 0.35}" height="${PX.h * 0.02}" fill="#3a78c2"/>
<rect x="${PX.w * 0.6}" y="${PX.h * 0.88}" width="${PX.w * 0.3}" height="${PX.h * 0.02}" fill="#e8b93a"/>
</svg>`;
  return sharp(buf).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
}

async function edgeShadow(buf) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PX.w}" height="${PX.h}">
<rect x="${PX.w - 6}" y="0" width="6" height="${PX.h}" fill="#555"/>
</svg>`;
  return sharp(buf).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
}

// ---- PDF 組み立て ----

async function toPdf(pngs, file) {
  const pdf = await PDFDocument.create();
  for (const png of pngs) {
    const jpg = await sharp(png).jpeg({ quality: 82 }).toBuffer();
    const img = await pdf.embedJpg(jpg);
    const page = pdf.addPage([A4_PT.w, A4_PT.h]);
    page.drawImage(img, { x: 0, y: 0, width: A4_PT.w, height: A4_PT.h });
  }
  await fs.writeFile(path.join(OUT_DIR, file), await pdf.save());
  console.log(`  ${file} (${pngs.length}ページ)`);
}

async function basePages(total) {
  const pages = [];
  for (let i = 1; i <= total; i++) pages.push(await renderPage(i, total));
  return pages;
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  console.log(`samples/ に出力します`);

  await toPdf(await basePages(4), "01-ok.pdf");

  let p = await basePages(4);
  p[1] = await skew(p[1], 4);
  await toPdf(p, "02-skewed-p2.pdf");

  p = await basePages(4);
  p[2] = await upsideDown(p[2]);
  await toPdf(p, "03-upside-down-p3.pdf");

  p = await basePages(4);
  p.splice(2, 0, await blankPage());
  await toPdf(p, "04-blank-p3.pdf");

  p = await basePages(4);
  p[1] = await cutOff(p[1]);
  await toPdf(p, "05-cutoff-p2.pdf");

  p = await basePages(4);
  p[2] = await blurry(p[2]);
  await toPdf(p, "06-blurry-p3.pdf");

  p = await basePages(4);
  p[0] = await dark(p[0]);
  await toPdf(p, "07-dark-p1.pdf");

  p = await basePages(4);
  p.splice(2, 1); // 3ページ目を抜く
  await toPdf(p, "08-missing-page3.pdf");

  p = await basePages(4);
  p[1] = await finger(p[1]);
  await toPdf(p, "09-finger-p2.pdf");

  const low = [];
  for (let i = 1; i <= 4; i++) low.push(await renderPage(i, 4, { width: 496, height: 702 }));
  await toPdf(low, "10-low-res.pdf");

  p = await basePages(4);
  [p[1], p[2]] = [p[2], p[1]];
  await toPdf(p, "11-page-order-swapped.pdf");

  // 全4ページのうち1ページ目しかスキャンしていない
  p = await basePages(4);
  await toPdf(p.slice(0, 1), "12-first-page-only.pdf");

  // 正常：色付きの帯が印刷された書類（写り込みと誤検知しないこと）
  p = await basePages(4);
  for (let i = 0; i < p.length; i++) p[i] = await colorBars(p[i]);
  await toPdf(p, "13-ok-color-form.pdf");

  // 正常：右端に紙の端の影が線状に出ている（切れと誤検知しないこと）
  p = await basePages(4);
  for (let i = 0; i < p.length; i++) p[i] = await edgeShadow(p[i]);
  await toPdf(p, "14-ok-edge-shadow.pdf");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
