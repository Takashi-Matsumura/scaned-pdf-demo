// 部署での文書管理の流れの動画に映す、架空の書類を作る。
// 実在の書類は使わない。会社名・金額・日付はすべて架空で、各ページにダミーであることを書く。
// 出力先は {VIDEO_WORK}/docs/（quote.pdf・invoice.pdf・maintenance.pdf・draft.pdf）。
//
//   node scripts/video/make-demo-docs.mjs
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { PDFDocument } from "pdf-lib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(process.env.VIDEO_WORK || path.join(ROOT, ".video"), "docs");
const A4_PT = { w: 595.28, h: 841.89 };
const DPI = 200;
const PX = { w: Math.round((A4_PT.w / 72) * DPI), h: Math.round((A4_PT.h / 72) * DPI) };
const W = 1240, H = 1754;
const FONT = "Hiragino Mincho ProN, Hiragino Sans, serif";
const NOTE = "※本書は説明用のダミーです（会社名・金額は架空のものです）";

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const text = (x, y, s, size = 30, extra = "") => `<text x="${x}" y="${y}" font-size="${size}" font-family="${FONT}" ${extra}>${esc(s)}</text>`;
const seal = (cx, cy, s) =>
  `<circle cx="${cx}" cy="${cy}" r="42" fill="none" stroke="#c0392b" stroke-width="5"/>` +
  text(cx, cy + 12, s, 30, 'fill="#c0392b" text-anchor="middle"');

function svg(body, pageNo, total) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<rect width="100%" height="100%" fill="#f6f5f0"/>
${body}
${text(W / 2, H - 140, NOTE, 24, 'text-anchor="middle" fill="#555"')}
${text(W / 2, H - 90, `- ${pageNo} / ${total} -`, 28, 'text-anchor="middle"')}
</svg>`;
}

/** 明細のある書類（見積書・請求書） */
function statement({ title, date, no, to, from, lead, items, total, foot }) {
  const rows = [];
  let y = 200;
  rows.push(text(W / 2, y, title, 60, 'text-anchor="middle" font-weight="bold"'));
  y += 90;
  rows.push(text(W - 140, y, `発行日　${date}`, 28, 'text-anchor="end"'), text(W - 140, y + 44, `番号　${no}`, 28, 'text-anchor="end"'));
  y += 30;
  rows.push(text(140, y, `${to}　御中`, 36), `<line x1="140" y1="${y + 14}" x2="640" y2="${y + 14}" stroke="#222" stroke-width="2"/>`);
  y += 110;
  rows.push(text(W - 140, y, from[0], 30, 'text-anchor="end"'), text(W - 140, y + 44, from[1], 26, 'text-anchor="end"'), seal(W - 190, y + 110, "印"));
  y += 200;
  rows.push(text(140, y, lead, 30));
  y += 80;
  rows.push(`<rect x="140" y="${y - 50}" width="${W - 280}" height="80" fill="none" stroke="#222" stroke-width="3"/>`);
  rows.push(text(170, y + 4, "合計金額（税込）", 34, 'font-weight="bold"'), text(W - 170, y + 4, total, 40, 'text-anchor="end" font-weight="bold"'));
  y += 110;
  rows.push(`<line x1="140" y1="${y - 36}" x2="${W - 140}" y2="${y - 36}" stroke="#222" stroke-width="2"/>`);
  rows.push(text(160, y, "品目", 28, 'font-weight="bold"'), text(880, y, "数量", 28, 'text-anchor="end" font-weight="bold"'), text(W - 160, y, "金額（税抜）", 28, 'text-anchor="end" font-weight="bold"'));
  y += 20;
  rows.push(`<line x1="140" y1="${y}" x2="${W - 140}" y2="${y}" stroke="#222" stroke-width="2"/>`);
  for (const [name, qty, amount] of items) {
    y += 60;
    rows.push(text(160, y, name, 28), text(880, y, qty, 28, 'text-anchor="end"'), text(W - 160, y, amount, 28, 'text-anchor="end"'));
  }
  y += 30;
  rows.push(`<line x1="140" y1="${y}" x2="${W - 140}" y2="${y}" stroke="#222" stroke-width="2"/>`);
  for (const line of foot) {
    y += 56;
    rows.push(text(160, y, line, 28));
  }
  return svg(rows.join("\n"), 1, 1);
}

const MAINT = [
  ["第1条（目的）", "甲は乙に対し、甲の本社ビルの空調設備の保守点検を委託する。"],
  ["第2条（業務の内容）", "乙は、年4回の定期点検と、故障時の応急対応を行う。"],
  ["第3条（契約期間）", "本契約の期間は、2015年4月1日から2016年3月31日までとする。"],
  ["", "期間満了の1か月前までに申し出がないときは、1年ごとに更新する。"],
  ["第4条（保守料）", "保守料は年額396,000円（税込）とし、四半期ごとに支払う。"],
  ["第5条（報告）", "乙は、点検のたびに点検報告書を甲に提出する。"],
  ["第6条（秘密保持）", "甲及び乙は、本契約で知り得た相手方の秘密を第三者に漏らさない。"],
  ["第7条（解除）", "甲又は乙は、3か月前までに書面で通知して本契約を解約できる。"],
  ["第8条（協議）", "本契約に定めのない事項は、甲乙誠意をもって協議のうえ解決する。"],
];

function maintenance(pageNo) {
  const rows = [];
  let y = 220;
  const arts = pageNo === 1 ? MAINT.slice(0, 5) : MAINT.slice(5);
  if (pageNo === 1) {
    rows.push(text(W / 2, y, "空調設備保守契約書", 56, 'text-anchor="middle" font-weight="bold"'));
    y += 110;
    rows.push(text(140, y, "株式会社サンプル商事（以下「甲」）と、みなみ設備株式会社（以下「乙」）は、"), text(140, y + 50, "空調設備の保守について、次のとおり契約を締結する。"));
    y += 150;
  } else {
    y += 40;
  }
  for (const [head, body] of arts) {
    if (head) {
      rows.push(text(140, y, head, 32, 'font-weight="bold"'));
      y += 52;
    }
    rows.push(text(180, y, body));
    y += 70;
  }
  if (pageNo === 2) {
    y += 60;
    rows.push(text(140, y, "2015年4月1日"));
    y += 90;
    rows.push(text(640, y, "甲　株式会社サンプル商事"), seal(1110, y - 10, "甲"));
    y += 90;
    rows.push(text(640, y, "乙　みなみ設備株式会社"), seal(1110, y - 10, "乙"));
  }
  return svg(rows.join("\n"), pageNo, 2);
}

/** 押印前の「案」の契約書（確認者が差し戻す例）。画質は問題ないが、正式な書類ではない */
function draft(pageNo) {
  const rows = [];
  let y = 220;
  const arts = [
    ["第1条（目的）", "甲は乙に対し、社内研修の運営業務を委託し、乙はこれを受託する。"],
    ["第2条（委託業務）", "委託業務の内容は、別紙仕様書に定めるとおりとする。"],
    ["第3条（契約期間）", "本契約の期間は、2027年1月1日から2027年12月31日までとする。"],
    ["第4条（委託料）", "委託料は月額220,000円（税込）とし、翌月末日までに支払う。"],
    ["第5条（秘密保持）", "甲及び乙は、本契約で知り得た相手方の秘密を第三者に漏らさない。"],
  ];
  if (pageNo === 1) {
    rows.push(text(W / 2, y, "業務委託契約書（案）", 56, 'text-anchor="middle" font-weight="bold"'));
    y += 110;
    rows.push(text(140, y, "株式会社サンプル商事（以下「甲」）と、テスト工業株式会社（以下「乙」）は、"), text(140, y + 50, "研修の運営について、次のとおり契約を締結する。"));
    y += 150;
    for (const [head, body] of arts) {
      rows.push(text(140, y, head, 32, 'font-weight="bold"'), text(180, y + 52, body));
      y += 122;
    }
  } else {
    y += 40;
    rows.push(text(140, y, "第6条（協議）", 32, 'font-weight="bold"'), text(180, y + 52, "本契約に定めのない事項は、甲乙誠意をもって協議のうえ解決する。"));
    y += 220;
    rows.push(text(140, y, "2026年　　月　　日"));
    y += 90;
    rows.push(text(640, y, "甲　株式会社サンプル商事"));
    y += 90;
    rows.push(text(640, y, "乙　テスト工業株式会社"));
  }
  // 「案」の透かし
  rows.push(text(W / 2, H / 2 + 120, "案", 420, 'text-anchor="middle" fill="#c0392b" fill-opacity="0.12" font-weight="bold"'));
  return svg(rows.join("\n"), pageNo, 2);
}

async function toPdf(svgs, file) {
  const pdf = await PDFDocument.create();
  for (const s of svgs) {
    const png = await sharp(Buffer.from(s)).resize(PX.w, PX.h).flatten({ background: "#f6f5f0" }).removeAlpha().png().toBuffer();
    const img = await pdf.embedJpg(await sharp(png).jpeg({ quality: 85 }).toBuffer());
    pdf.addPage([A4_PT.w, A4_PT.h]).drawImage(img, { x: 0, y: 0, width: A4_PT.w, height: A4_PT.h });
  }
  await fs.writeFile(path.join(OUT, file), await pdf.save());
  console.log(`  ${file} (${svgs.length}ページ)`);
}

await fs.mkdir(OUT, { recursive: true });
await toPdf(
  [
    statement({
      title: "御見積書",
      date: "2026年12月1日",
      no: "Q-2026-1201",
      to: "株式会社サンプル商事",
      from: ["株式会社ダミー印刷", "営業部"],
      lead: "下記のとおり御見積申し上げます。（有効期限：発行日から30日）",
      items: [["会社案内パンフレット（A4・8ページ）", "1,000部", "64,000円"], ["デザイン修正", "1式", "16,000円"]],
      total: "88,000円",
      foot: ["小計 80,000円　消費税（10%）8,000円", "納期：ご発注から10営業日"],
    }),
  ],
  "quote.pdf",
);
await toPdf(
  [
    statement({
      title: "請求書",
      date: "2026年11月30日",
      no: "INV-2611-0042",
      to: "株式会社サンプル商事",
      from: ["テスト工業株式会社", "経理課"],
      lead: "下記のとおりご請求申し上げます。",
      items: [["業務委託料（2026年11月分）", "1式", "120,000円"]],
      total: "132,000円",
      foot: ["小計 120,000円　消費税（10%）12,000円", "お支払期限：2026年12月31日"],
    }),
  ],
  "invoice.pdf",
);
await toPdf([maintenance(1), maintenance(2)], "maintenance.pdf");
await toPdf([draft(1), draft(2)], "draft.pdf");
