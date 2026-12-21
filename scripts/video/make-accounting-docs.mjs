// 経理部向けの動画（GUIDE=accounting）に映す、架空の経理書類（請求書・領収書・見積書・納品書・注文書・契約書）を作る。
// 実在の書類は使わない。会社名・登録番号・金額はすべて架空で、各ページにダミーであることを書く。
// 正常な書類に加え、スキャンの失敗（傾き・暗い・ページ抜け・ピンボケ・天地逆・白紙・低解像度・指の写り込み・1枚目だけ）を1件ずつ仕込む。
// 出力先は {VIDEO_WORK}/docs/。引数で出力先を指定することもできる（勉強会の配布用など）。
//
//   node scripts/video/make-accounting-docs.mjs [出力先]
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { PDFDocument } from "pdf-lib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const outDir = process.argv[2] || path.join(process.env.VIDEO_WORK || path.join(ROOT, ".video", "accounting"), "docs");

const A4_PT = { w: 595.28, h: 841.89 };
const DPI = 200;
const PX = { w: Math.round((A4_PT.w / 72) * DPI), h: Math.round((A4_PT.h / 72) * DPI) };
const W = 1240;
const H = 1754;
const FONT = "Hiragino Sans, Hiragino Kaku Gothic ProN, sans-serif";
const PAPER = "#f6f5f0";

const OWN = "株式会社サンプル商事";
const yen = (n) => `¥${n.toLocaleString("ja-JP")}`;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function t(x, y, s, { size = 26, anchor = "start", weight = "normal", fill = "#222" } = {}) {
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" font-family="${FONT}">${esc(s)}</text>`;
}
const line = (x1, y1, x2, y2, w = 2) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#333" stroke-width="${w}"/>`;
const stamp = (cx, cy, label) =>
  `<rect x="${cx - 45}" y="${cy - 45}" width="90" height="90" fill="none" stroke="#c0392b" stroke-width="4"/>` +
  t(cx, cy + 10, label, { size: 28, anchor: "middle", fill: "#c0392b", weight: "bold" });

// ---- 書類のひな形 ----

/** 宛名・発行元・日付など、取引書類のヘッダ部分 */
function header(d) {
  const e = [];
  e.push(t(W / 2, 190, d.title, { size: 60, anchor: "middle", weight: "bold" }));
  e.push(t(760, 260, d.dateLabel ?? `発行日　${d.date}`, { size: 24 }));
  if (d.no) e.push(t(760, 296, `${d.noLabel ?? "請求番号"}　${d.no}`, { size: 24 }));
  e.push(t(140, 360, `${d.to}　御中`, { size: 34, weight: "bold" }));
  e.push(line(140, 375, 620, 375, 2));
  let y = 430;
  for (const s of d.from) {
    e.push(t(660, y, s, { size: 24 }));
    y += 36;
  }
  e.push(stamp(1045, y + 25, d.stamp ?? "社印"));
  return e;
}

/** 明細表。rows: [品名, 数量, 単価]。戻り値は要素と次の y */
function itemTable(rows, y0, { showTotal = true, taxRate = 0.1 } = {}) {
  const e = [];
  const cols = [140, 700, 820, 960, 1100];
  e.push(`<rect x="140" y="${y0}" width="960" height="50" fill="#e4e2da"/>`);
  e.push(t(160, y0 + 34, "品名・内容", { size: 24, weight: "bold" }));
  e.push(t(760, y0 + 34, "数量", { size: 24, anchor: "middle", weight: "bold" }));
  e.push(t(950, y0 + 34, "単価", { size: 24, anchor: "end", weight: "bold" }));
  e.push(t(1085, y0 + 34, "金額", { size: 24, anchor: "end", weight: "bold" }));
  let y = y0 + 50;
  let sum = 0;
  for (const [name, qty, price] of rows) {
    const amt = qty * price;
    sum += amt;
    e.push(t(160, y + 36, name, { size: 24 }));
    e.push(t(760, y + 36, String(qty), { size: 24, anchor: "middle" }));
    e.push(t(950, y + 36, price.toLocaleString("ja-JP"), { size: 24, anchor: "end" }));
    e.push(t(1085, y + 36, amt.toLocaleString("ja-JP"), { size: 24, anchor: "end" }));
    e.push(line(140, y + 54, 1100, y + 54, 1));
    y += 54;
  }
  e.push(`<rect x="140" y="${y0}" width="960" height="${y - y0}" fill="none" stroke="#333" stroke-width="2"/>`);
  for (const x of cols.slice(1, 4)) e.push(line(x, y0, x, y, 1));
  const tax = Math.round(sum * taxRate);
  if (showTotal) {
    y += 20;
    for (const [label, v, bold] of [
      ["小計", sum, false],
      [`消費税（${Math.round(taxRate * 100)}%）`, tax, false],
      ["合計（税込）", sum + tax, true],
    ]) {
      e.push(t(720, y + 34, label, { size: 26, weight: bold ? "bold" : "normal" }));
      e.push(t(1085, y + 34, v.toLocaleString("ja-JP"), { size: 26, anchor: "end", weight: bold ? "bold" : "normal" }));
      e.push(line(700, y + 48, 1100, y + 48, 1));
      y += 52;
    }
  }
  return { e, y, sum, tax, total: sum + tax };
}

function totalBox(label, amount, y) {
  return [
    `<rect x="140" y="${y}" width="620" height="86" fill="none" stroke="#333" stroke-width="3"/>`,
    t(170, y + 56, label, { size: 30, weight: "bold" }),
    t(730, y + 58, `${yen(amount)} -`, { size: 40, anchor: "end", weight: "bold" }),
  ];
}

function notes(lines, y) {
  const e = [t(140, y, "備考", { size: 26, weight: "bold" })];
  y += 44;
  for (const s of lines) {
    e.push(t(160, y, s, { size: 24 }));
    y += 40;
  }
  return { e, y };
}

const DUMMY = "※本書は勉強会用のダミーです。実在の会社・取引とは関係ありません。";

function pageSvg(elements, { pageNo, total } = {}) {
  const foot = [t(W / 2, H - 110, DUMMY, { size: 20, anchor: "middle", fill: "#777" })];
  if (pageNo) foot.push(t(W / 2, H - 70, `- ${pageNo} / ${total} -`, { size: 26, anchor: "middle" }));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<rect width="100%" height="100%" fill="${PAPER}"/>
${elements.join("\n")}
${foot.join("\n")}
</svg>`;
}

async function render(svg, { width = PX.w, height = PX.h } = {}) {
  return sharp(Buffer.from(svg)).resize(width, height).flatten({ background: PAPER }).removeAlpha().png().toBuffer();
}

// ---- 書類の中身 ----

const SHINKO = ["テスト工業株式会社", "〒100-0000 東京都千代田区架空町1-2-3", "TEL 03-0000-0001", "登録番号 T0000000000001"];
const MIHON = ["株式会社みほん物産", "〒530-0000 大阪府大阪市北区見本町4-5-6", "TEL 06-0000-0002", "登録番号 T0000000000002"];
const INSATSU = ["ダミー印刷株式会社", "〒460-0000 愛知県名古屋市中区試験町7-8", "TEL 052-000-0003", "登録番号 T0000000000003"];
const SEISO = ["サンプル清掃サービス株式会社", "〒220-0000 神奈川県横浜市西区仮町9-10", "TEL 045-000-0004", "登録番号 T0000000000004"];
const NET = ["架空ネット株式会社", "〒810-0000 福岡県福岡市中央区例示町11-12", "TEL 092-000-0005", "登録番号 T0000000000005"];
const OA = ["テストOAサービス株式会社", "〒100-0000 東京都千代田区架空町2-3-4", "TEL 03-0000-0006", "登録番号 T0000000000006"];

/** 1ページの請求書 */
function invoice1p({ from, date, no, rows, due, bank = "架空銀行 本店 普通 0000001", extra = [], title = "請求書", lead }) {
  const e = header({ title, date, no, to: OWN, from });
  e.push(t(140, 470, lead ?? "下記のとおりご請求申し上げます。", { size: 26 }));
  const tb = itemTable(rows, 700);
  e.push(...totalBox("ご請求金額（税込）", tb.total, 540));
  e.push(t(140, 670, `お支払期限　${due}`, { size: 24 }));
  e.push(...tb.e);
  const n = notes([`お振込先：${bank}`, "振込手数料は貴社にてご負担ください。", ...extra], tb.y + 50);
  e.push(...n.e);
  return { svg: pageSvg(e), total: tb.total };
}

// 01 / 04 / 05：テスト工業の請求書（原本・二重申請・訂正版）
const inv01 = () =>
  invoice1p({
    from: SHINKO,
    date: "2026年12月10日",
    no: "INV-2026-1201",
    rows: [
      ["システム保守作業（2026年11月分）", 1, 250000],
      ["現地対応費（11月14日・11月27日）", 2, 25000],
    ],
    due: "2027年1月31日",
  });
const inv05 = () =>
  invoice1p({
    title: "請求書（訂正）",
    from: SHINKO,
    date: "2026年12月18日",
    no: "INV-2026-1201-R1",
    rows: [
      ["システム保守作業（2026年11月分）", 1, 250000],
      ["現地対応費（11月14日・11月21日・11月27日）", 3, 25000],
    ],
    due: "2027年1月31日",
    lead: "2026年12月10日付 請求書（INV-2026-1201）の内容を、下記のとおり訂正いたします。",
    extra: ["現地対応の回数に誤りがあったため訂正しました。先の請求書は破棄してください。"],
  });

// 02：領収書（和暦）
function receipt({ from, era, amount, taxIncluded, purpose, no, how = "現金" }) {
  const e = [];
  e.push(t(W / 2, 200, "領　収　書", { size: 64, anchor: "middle", weight: "bold" }));
  e.push(t(1100, 280, `No. ${no}`, { size: 24, anchor: "end" }));
  e.push(t(1100, 316, era, { size: 26, anchor: "end" }));
  e.push(t(140, 400, `${OWN}　様`, { size: 36, weight: "bold" }));
  e.push(line(140, 418, 700, 418, 2));
  e.push(`<rect x="240" y="490" width="760" height="120" fill="#ebe8df" stroke="#333" stroke-width="3"/>`);
  e.push(t(620, 575, `${yen(amount)} -`, { size: 60, anchor: "middle", weight: "bold" }));
  e.push(t(240, 670, `但し　${purpose}　として`, { size: 28 }));
  e.push(t(240, 720, "上記正に領収いたしました。", { size: 28 }));
  e.push(t(240, 800, `（内訳）税抜金額 ${yen(amount - taxIncluded)}　消費税等（10%）${yen(taxIncluded)}`, { size: 24 }));
  e.push(t(240, 840, `お支払方法：${how}`, { size: 24 }));
  let y = 980;
  for (const s of from) {
    e.push(t(560, y, s, { size: 24 }));
    y += 36;
  }
  e.push(stamp(1045, y + 40, "領収"));
  e.push(`<rect x="140" y="960" width="180" height="200" fill="none" stroke="#999" stroke-width="2" stroke-dasharray="8 6"/>`);
  e.push(t(230, 1070, "収入印紙", { size: 22, anchor: "middle", fill: "#999" }));
  e.push(t(230, 1100, "（5万円未満のため不要）", { size: 16, anchor: "middle", fill: "#999" }));
  return pageSvg(e);
}

// 03 / 09：見積書（3ページ、ページ番号つき）
function estimatePages({ from, date, no, rows1, rows2, title = "御見積書", conditions }) {
  const all = [...rows1, ...rows2];
  const sum = all.reduce((a, [, q, p]) => a + q * p, 0);
  const total = sum + Math.round(sum * 0.1);
  const p1 = header({ title, date, no, noLabel: "見積番号", to: OWN, from });
  p1.push(t(140, 470, "下記のとおりお見積り申し上げます。", { size: 26 }));
  p1.push(...totalBox("お見積金額（税込）", total, 540));
  p1.push(t(140, 670, "有効期限　発行日より30日間", { size: 24 }));
  p1.push(...itemTable(rows1, 700, { showTotal: false }).e);
  p1.push(t(140, 1500, "（明細は次ページへ続く）", { size: 22, fill: "#555" }));
  const p2 = [t(140, 200, `${title}　明細（続き）`, { size: 34, weight: "bold" }), t(760, 200, `見積番号　${no}`, { size: 22 })];
  p2.push(...itemTable(rows2, 260, { showTotal: false }).e);
  const yS = 260 + 50 + rows2.length * 54 + 40;
  for (const [i, [label, v]] of [
    ["小計（1〜2ページ）", sum],
    ["消費税（10%）", Math.round(sum * 0.1)],
    ["合計（税込）", total],
  ].entries()) {
    p2.push(t(600, yS + i * 52 + 34, label, { size: 26, weight: i === 2 ? "bold" : "normal" }));
    p2.push(t(1085, yS + i * 52 + 34, v.toLocaleString("ja-JP"), { size: 26, anchor: "end", weight: i === 2 ? "bold" : "normal" }));
    p2.push(line(560, yS + i * 52 + 48, 1100, yS + i * 52 + 48, 1));
  }
  const p3 = [t(140, 200, "お見積条件", { size: 34, weight: "bold" })];
  let y = 280;
  for (const [h, b] of conditions) {
    p3.push(t(140, y, h, { size: 28, weight: "bold" }));
    y += 46;
    for (const s of b) {
      p3.push(t(180, y, s, { size: 25 }));
      y += 42;
    }
    y += 30;
  }
  p3.push(t(660, y + 60, from[0], { size: 26 }));
  p3.push(t(660, y + 100, "営業部　見本 太郎", { size: 24 }));
  p3.push(t(660, y + 140, from[2], { size: 24 }));
  return { svgs: [p1, p2, p3].map((e, i) => pageSvg(e, { pageNo: i + 1, total: 3 })), total };
}

const est03 = () =>
  estimatePages({
    from: MIHON,
    date: "2026年11月20日",
    no: "Q-2026-0388",
    rows1: [
      ["事務用デスク（W1200）", 10, 48000],
      ["事務用チェア（肘付き）", 10, 32000],
      ["脇机（3段）", 10, 18000],
      ["会議用テーブル（W1800）", 2, 65000],
    ],
    rows2: [
      ["会議用チェア", 8, 15000],
      ["書庫（両開き・上下セット）", 4, 42000],
      ["搬入・組立・設置費", 1, 8000],
    ],
    conditions: [
      ["納期", ["ご発注後 3週間（年末年始を除く）"]],
      ["納入場所", ["貴社 本社 3階 経理部フロア"]],
      ["お支払条件", ["納品月末締め・翌月末お振込み"]],
      ["その他", ["既存什器の引き取りは別途お見積りとなります。", "色・仕様の変更がある場合は再見積りいたします。"]],
    ],
  });

const est09 = () =>
  estimatePages({
    from: NET,
    date: "2026年12月1日",
    no: "NET-Q-0412",
    rows1: [
      ["会計ソフト 年間ライセンス（10ユーザー）", 1, 360000],
      ["電子帳簿保存オプション（年間）", 1, 120000],
      ["初期設定・データ移行作業", 1, 150000],
    ],
    rows2: [
      ["操作研修（半日・オンライン）", 2, 40000],
      ["問い合わせ窓口（年間）", 1, 60000],
    ],
    conditions: [
      ["ライセンス期間", ["2027年4月1日 から 2028年3月31日 まで", "期間満了の 2か月前に更新のご案内をお送りします。"]],
      ["導入スケジュール", ["2027年2月　初期設定・勘定科目の移行", "2027年3月　操作研修（2回）・並行稼働", "2027年4月　本稼働"]],
      ["お支払条件", ["ご契約月の翌月末までに一括お振込み", "請求書は電子データ（PDF）でお送りします。"]],
      ["その他", ["ユーザー数の追加は 1ユーザーあたり年額 36,000円（税抜）です。", "データ移行の対象は直近 3年分の仕訳データとします。", "研修の追加は 1回あたり 40,000円（税抜）です。"]],
    ],
  });

// 06：複合機の保守契約書（2ページ・契約期間・自動更新）
function contract06() {
  const art = [
    ["第1条（目的）", ["甲は乙に対し、甲が使用する複合機（以下「本機」）の保守業務を委託し、", "乙はこれを受託する。"]],
    ["第2条（対象機器）", ["本機は、甲の本社 3階に設置された複合機 2台とする。"]],
    ["第3条（保守料金）", ["保守料金は月額 金20,000円（消費税別）とし、乙は毎月末日に", "当月分を請求し、甲は翌月末日までに支払う。"]],
    ["第4条（契約期間）", ["本契約の期間は、2026年2月1日から2027年1月31日までとする。"]],
    ["第5条（自動更新）", ["期間満了の 1か月前までに甲乙いずれからも書面による申し出がない", "場合、本契約は同一条件でさらに 1年間更新され、以後も同様とする。"]],
  ];
  const art2 = [
    ["第6条（消耗品）", ["トナー・ドラム等の消耗品は保守料金に含む。用紙は含まない。"]],
    ["第7条（秘密保持）", ["乙は、保守業務を通じて知り得た甲の情報を第三者に開示しない。"]],
    ["第8条（解除）", ["甲又は乙は、相手方が本契約に違反したときは、本契約を解除できる。"]],
    ["第9条（協議）", ["本契約に定めのない事項は、甲乙誠意をもって協議のうえ解決する。"]],
  ];
  const body = (list, y) => {
    const e = [];
    for (const [h, b] of list) {
      e.push(t(140, y, h, { size: 28, weight: "bold" }));
      y += 46;
      for (const s of b) {
        e.push(t(180, y, s, { size: 25 }));
        y += 42;
      }
      y += 26;
    }
    return { e, y };
  };
  const p1 = [t(W / 2, 200, "複合機保守契約書", { size: 56, anchor: "middle", weight: "bold" })];
  p1.push(t(140, 300, `${OWN}（以下「甲」）と${OA[0]}（以下「乙」）は、`, { size: 25 }));
  p1.push(t(140, 342, "次のとおり複合機の保守契約を締結する。", { size: 25 }));
  p1.push(...body(art, 440).e);
  const p2 = [];
  const b2 = body(art2, 220);
  p2.push(...b2.e);
  let y = b2.y + 40;
  p2.push(t(140, y, "本契約の成立を証するため本書 2通を作成し、甲乙記名押印のうえ各 1通を保有する。", { size: 24 }));
  y += 80;
  p2.push(t(140, y, "2026年1月20日", { size: 26 }));
  y += 90;
  p2.push(t(560, y, `甲　東京都千代田区見本通1-1　${OWN}`, { size: 24 }), stamp(1100, y - 10, "甲"));
  y += 120;
  p2.push(t(560, y, `乙　東京都千代田区架空町2-3-4　${OA[0]}`, { size: 24 }), stamp(1100, y - 10, "乙"));
  return [p1, p2].map((e, i) => pageSvg(e, { pageNo: i + 1, total: 2 }));
}

// 07 / 12：納品書（2ページ）
function deliveryPages({ from, date, no, rows1, rows2, title = "納品書" }) {
  const p1 = header({ title, date, dateLabel: `納品日　${date}`, no, noLabel: "納品番号", to: OWN, from });
  p1.push(t(140, 470, "下記のとおり納品いたしました。", { size: 26 }));
  p1.push(...itemTable(rows1, 560, { showTotal: false }).e);
  p1.push(t(140, 1500, "（次ページへ続く）", { size: 22, fill: "#555" }));
  const p2 = [t(140, 200, `${title}　明細（続き）`, { size: 34, weight: "bold" }), t(760, 200, `納品番号　${no}`, { size: 22 })];
  const tb = itemTable([...rows2], 260, { showTotal: false });
  p2.push(...tb.e);
  const all = [...rows1, ...rows2].reduce((a, [, q, p]) => a + q * p, 0);
  const total = all + Math.round(all * 0.1);
  p2.push(t(1085, tb.y + 60, `納品金額合計（税込）　${yen(total)}`, { size: 28, anchor: "end", weight: "bold" }));
  p2.push(t(140, tb.y + 160, "受領印", { size: 24 }), `<rect x="140" y="${tb.y + 180}" width="140" height="140" fill="none" stroke="#333" stroke-width="2"/>`);
  return { svgs: [p1, p2].map((e, i) => pageSvg(e, { pageNo: i + 1, total: 2 })), total };
}
const del07 = () =>
  deliveryPages({
    from: MIHON,
    date: "2026年12月12日",
    no: "D-2026-1207",
    rows1: [
      ["事務用デスク（W1200）", 10, 48000],
      ["事務用チェア（肘付き）", 10, 32000],
      ["脇机（3段）", 10, 18000],
    ],
    rows2: [
      ["会議用テーブル（W1800）", 2, 65000],
      ["会議用チェア", 8, 15000],
    ],
  });
const del12 = () =>
  deliveryPages({
    from: SHINKO,
    date: "2026年12月8日",
    no: "TK-D-5521",
    rows1: [
      ["ノートパソコン（業務用・14型）", 5, 158000],
      ["USB-C ドッキングステーション", 5, 22000],
    ],
    rows2: [
      ["外付けモニター（24型）", 5, 26000],
      ["初期設定作業", 5, 6000],
    ],
  });

// 11 / 15 / 16：2ページの請求書
function invoice2p({ from, date, no, rows1, rows2, due }) {
  const all = [...rows1, ...rows2];
  const sum = all.reduce((a, [, q, p]) => a + q * p, 0);
  const total = sum + Math.round(sum * 0.1);
  const p1 = header({ title: "請求書", date, no, to: OWN, from });
  p1.push(t(140, 470, "下記のとおりご請求申し上げます。", { size: 26 }));
  p1.push(...totalBox("ご請求金額（税込）", total, 540));
  p1.push(t(140, 670, `お支払期限　${due}`, { size: 24 }));
  p1.push(...itemTable(rows1, 700, { showTotal: false }).e);
  p1.push(t(140, 1500, "（明細は次ページへ続く）", { size: 22, fill: "#555" }));
  const p2 = [t(140, 200, "請求書　明細（続き）", { size: 34, weight: "bold" }), t(760, 200, `請求番号　${no}`, { size: 22 })];
  const tb = itemTable(rows2, 260, { showTotal: false });
  p2.push(...tb.e);
  let y = tb.y + 40;
  for (const [i, [label, v]] of [
    ["小計", sum],
    ["消費税（10%）", Math.round(sum * 0.1)],
    ["合計（税込）", total],
  ].entries()) {
    p2.push(t(600, y + 34, label, { size: 26, weight: i === 2 ? "bold" : "normal" }));
    p2.push(t(1085, y + 34, v.toLocaleString("ja-JP"), { size: 26, anchor: "end", weight: i === 2 ? "bold" : "normal" }));
    p2.push(line(700, y + 48, 1100, y + 48, 1));
    y += 52;
  }
  p2.push(...notes(["お振込先：架空銀行 本店 普通 0000001", "振込手数料は貴社にてご負担ください。", "お支払期限までにお振込みが難しい場合は、事前にご連絡ください。", "本請求書に関するお問い合わせは、下記担当までお願いいたします。", `担当：${from[0]}　経理課　（${from[2]}）`], y + 60).e);
  return { svgs: [p1, p2].map((e, i) => pageSvg(e, { pageNo: i + 1, total: 2 })), total };
}

const inv11 = () =>
  invoice2p({
    from: INSATSU,
    date: "2026年12月15日",
    no: "DP-24-0871",
    rows1: [
      ["会社案内パンフレット（A4・16ページ）", 2000, 180],
      ["デザイン・校正費", 1, 60000],
    ],
    rows2: [
      ["名刺（片面カラー・100枚入）", 20, 1500],
      ["梱包・配送費", 1, 5000],
    ],
    due: "2027年1月31日",
  });
const inv16 = () =>
  invoice2p({
    from: MIHON,
    date: "2026年12月20日",
    no: "INV-M-2026-0512",
    rows1: [
      ["事務用デスク（W1200）", 10, 48000],
      ["事務用チェア（肘付き）", 10, 32000],
      ["脇机（3段）", 10, 18000],
      ["会議用テーブル（W1800）", 2, 65000],
    ],
    rows2: [
      ["会議用チェア", 8, 15000],
      ["書庫（両開き・上下セット）", 4, 42000],
      ["搬入・組立・設置費", 1, 8000],
    ],
    due: "2027年1月31日",
  });

// 13：注文書（自社発行）
function order13() {
  const e = [];
  e.push(t(W / 2, 190, "注文書", { size: 60, anchor: "middle", weight: "bold" }));
  e.push(t(760, 260, "発行日　2026年12月3日", { size: 24 }));
  e.push(t(760, 296, "注文番号　PO-2026-0145", { size: 24 }));
  e.push(t(140, 360, "テスト工業株式会社　御中", { size: 34, weight: "bold" }));
  e.push(line(140, 375, 620, 375, 2));
  let y = 430;
  for (const s of [OWN, "〒100-0000 東京都千代田区見本通1-1", "経理部　購買担当"]) {
    e.push(t(660, y, s, { size: 24 }));
    y += 36;
  }
  e.push(stamp(1045, y + 30, "社印"));
  e.push(t(140, 470, "下記のとおり注文いたします。", { size: 26 }));
  const tb = itemTable(
    [
      ["ノートパソコン（業務用・14型）", 5, 158000],
      ["USB-C ドッキングステーション", 5, 22000],
      ["外付けモニター（24型）", 5, 26000],
      ["初期設定作業", 5, 6000],
    ],
    700,
  );
  e.push(...totalBox("ご注文金額（税込）", tb.total, 540));
  e.push(t(140, 670, "希望納期　2026年12月10日", { size: 24 }));
  e.push(...tb.e);
  e.push(...notes(["納入場所：本社 3階 経理部", "検収後、翌月末にお支払いいたします。"], tb.y + 50).e);
  return { svg: pageSvg(e), total: tb.total };
}

// ---- スキャンの失敗パターン ----
async function skew(buf, deg) {
  const meta = await sharp(buf).metadata();
  const rotated = await sharp(buf).rotate(deg, { background: PAPER }).toBuffer();
  const r = await sharp(rotated).metadata();
  return sharp(rotated)
    .extract({ left: Math.floor((r.width - meta.width) / 2), top: Math.floor((r.height - meta.height) / 2), width: meta.width, height: meta.height })
    .png()
    .toBuffer();
}
const upsideDown = (b) => sharp(b).rotate(180).png().toBuffer();
const blurry = (b) => sharp(b).blur(4).png().toBuffer();
const dark = (b) => sharp(b).linear(0.45, 0).png().toBuffer();
const rescan = (b) => sharp(b).linear(0.98, 2).png().toBuffer(); // 同じ紙をもう一度スキャンした程度の差
async function blankPage() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PX.w}" height="${PX.h}"><rect width="100%" height="100%" fill="${PAPER}"/>
<circle cx="300" cy="900" r="2" fill="#bbb"/><circle cx="1000" cy="300" r="1.5" fill="#ccc"/></svg>`;
  return sharp(Buffer.from(svg)).removeAlpha().png().toBuffer();
}
async function finger(b) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PX.w}" height="${PX.h}">
<ellipse cx="${PX.w - 60}" cy="${PX.h * 0.55}" rx="150" ry="230" fill="#d9a08a"/>
<ellipse cx="${PX.w - 80}" cy="${PX.h * 0.55 - 150}" rx="70" ry="60" fill="#e6b9a6"/></svg>`;
  return sharp(b).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
}

async function toPdf(pngs, file) {
  const pdf = await PDFDocument.create();
  for (const png of pngs) {
    const jpg = await sharp(png).jpeg({ quality: 82 }).toBuffer();
    const img = await pdf.embedJpg(jpg);
    const page = pdf.addPage([A4_PT.w, A4_PT.h]);
    page.drawImage(img, { x: 0, y: 0, width: A4_PT.w, height: A4_PT.h });
  }
  await fs.writeFile(path.join(outDir, file), await pdf.save());
  console.log(`  ${file}（${pngs.length}ページ）`);
}
const renderAll = (svgs) => Promise.all(svgs.map((s) => render(s)));

async function main() {
  await fs.mkdir(outDir, { recursive: true });

  // 正常な書類
  const p01 = await render(inv01().svg);
  await toPdf([p01], "01_請求書_テスト工業_正常.pdf");
  await toPdf([await render(receipt({ from: INSATSU, era: "令和8年12月15日", amount: 16500, taxIncluded: 1500, purpose: "名刺印刷代", no: "R-0815" }))], "02_領収書_ダミー印刷_和暦の日付.pdf");
  await toPdf(await renderAll(est03().svgs), "03_見積書_みほん物産_3ページ_正常.pdf");
  await toPdf([await rescan(p01)], "04_請求書_テスト工業_01と同じ書類（二重申請）.pdf");
  await toPdf([await render(inv05().svg)], "05_請求書_テスト工業_訂正版.pdf");
  await toPdf(await renderAll(contract06()), "06_契約書_複合機保守_契約期間と自動更新.pdf");
  await toPdf(await renderAll(inv16().svgs), "07_請求書_みほん物産_03の見積に対応.pdf");

  // スキャンの失敗パターン
  let p = await renderAll(del07().svgs);
  p[1] = await skew(p[1], 4);
  await toPdf(p, "08_納品書_2枚目が傾き.pdf");

  await toPdf([await dark(await render(invoice1p({ from: SEISO, date: "2026年12月5日", no: "SC-1105", rows: [["定期清掃（2026年11月分）", 1, 70000], ["窓ガラス清掃", 1, 10000]], due: "2026年12月31日" }).svg))], "09_請求書_暗すぎる.pdf");

  p = await renderAll(est09().svgs);
  p.splice(1, 1);
  await toPdf(p, "10_見積書_2ページ目が抜けている.pdf");

  await toPdf([await blurry(await render(receipt({ from: ["架空交通株式会社", "〒100-0000 東京都千代田区架空町5-6", "登録番号 T0000000000007"], era: "2026年12月9日", amount: 3280, taxIncluded: 298, purpose: "タクシー代（本社→取引先）", no: "K-55120", how: "クレジットカード" })))], "11_領収書_ピンボケ.pdf");

  p = await renderAll(inv11().svgs);
  p[1] = await upsideDown(p[1]);
  await toPdf(p, "12_請求書_2枚目が天地逆.pdf");

  p = await renderAll(del12().svgs);
  p.splice(1, 0, await blankPage());
  await toPdf(p, "13_納品書_白紙（裏面）が混入.pdf");

  await toPdf([await render(order13().svg, { width: 496, height: 702 })], "14_注文書_解像度が低い.pdf");

  await toPdf([await finger(await render(invoice1p({ from: NET, date: "2026年12月1日", no: "NET-B-2611", rows: [["インターネット回線利用料（2026年11月分）", 1, 9000], ["固定IPアドレス（2026年11月分）", 1, 3000]], due: "2026年12月27日" }).svg))], "15_請求書_指の写り込み.pdf");

  p = await renderAll(inv16().svgs);
  await toPdf(p.slice(0, 1), "16_請求書_全2ページ中1ページ目だけ.pdf");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
