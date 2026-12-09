import { execFile } from "node:child_process";
import { promisify } from "node:util";

// PDF の処理はローカルの poppler（pdfinfo / pdfimages / pdftoppm）で行う。
// シェルを介さず execFile で引数を渡す。

const run = promisify(execFile);

export async function getPageCount(pdfPath: string): Promise<number> {
  const { stdout } = await run("pdfinfo", [pdfPath], { timeout: 30_000 });
  const m = /^Pages:\s+(\d+)/m.exec(stdout);
  if (!m) throw new Error("PDF のページ数を取得できませんでした");
  return Number(m[1]);
}

/** 各ページの寸法（pt、1pt = 1/72 インチ）。キーはページ番号 */
export async function getPageSizes(pdfPath: string, pageCount: number): Promise<Map<number, { w: number; h: number }>> {
  const { stdout } = await run("pdfinfo", ["-f", "1", "-l", String(pageCount), pdfPath], {
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  const sizes = new Map<number, { w: number; h: number }>();
  for (const m of stdout.matchAll(/^Page\s+(\d+)\s+size:\s+([\d.]+)\s+x\s+([\d.]+)/gm)) {
    sizes.set(Number(m[1]), { w: Number(m[2]), h: Number(m[3]) });
  }
  return sizes;
}

/** ページごとの埋め込み画像の実効解像度（最大値）。画像のないページは含まれない */
export async function getImagePpiByPage(pdfPath: string): Promise<Map<number, number>> {
  const { stdout } = await run("pdfimages", ["-list", pdfPath], {
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  const result = new Map<number, number>();
  for (const line of stdout.split("\n").slice(2)) {
    const cols = line.trim().split(/\s+/);
    // page num type width height color comp bpc enc interp object ID x-ppi y-ppi size ratio
    if (cols.length < 14) continue;
    const page = Number(cols[0]);
    const type = cols[2];
    const xPpi = Number(cols[12]);
    const yPpi = Number(cols[13]);
    if (type !== "image" || !Number.isFinite(page) || !Number.isFinite(xPpi)) continue;
    const ppi = Math.min(xPpi, yPpi);
    result.set(page, Math.max(result.get(page) ?? 0, ppi));
  }
  return result;
}

export type RawImage = { data: Buffer; width: number; height: number; channels: 3 };

/**
 * 1ページを RGB の生データにラスタライズする。
 * PNG だと圧縮に時間がかかるため、非圧縮の PPM（P6）で受け取って自前で読む。
 */
export async function renderPage(pdfPath: string, page: number, dpi: number): Promise<RawImage> {
  const { stdout } = await run(
    "pdftoppm",
    ["-r", String(dpi), "-f", String(page), "-l", String(page), "-singlefile", pdfPath],
    { encoding: "buffer", timeout: 60_000, maxBuffer: 512 * 1024 * 1024 },
  );
  return parsePpm(stdout, page);
}

function parsePpm(buf: Buffer, page: number): RawImage {
  // ヘッダ: "P6" 空白 幅 空白 高さ 空白 最大値 空白1文字 → 画素データ
  const tokens: string[] = [];
  let i = 0;
  while (tokens.length < 4 && i < buf.length) {
    while (i < buf.length && /\s/.test(String.fromCharCode(buf[i]))) i++;
    if (buf[i] === 0x23) {
      while (i < buf.length && buf[i] !== 0x0a) i++;
      continue;
    }
    let tok = "";
    while (i < buf.length && !/\s/.test(String.fromCharCode(buf[i]))) tok += String.fromCharCode(buf[i++]);
    tokens.push(tok);
  }
  i++; // ヘッダ末尾の空白1文字
  const [magic, w, h, max] = tokens;
  const width = Number(w);
  const height = Number(h);
  if (magic !== "P6" || max !== "255" || !width || !height || buf.length - i < width * height * 3) {
    throw new Error(`${page}ページ目を画像にできませんでした`);
  }
  return { data: buf.subarray(i, i + width * height * 3), width, height, channels: 3 };
}
