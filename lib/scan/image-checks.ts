import sharp from "sharp";
import type { ImageMetrics, Issue, Region } from "./types";

// ①段階目：VLM を使わない画像解析。1ページ数十〜数百ms で終わる。
// 入力は 100dpi 前後でラスタライズしたページ画像（PNG）。

export const THRESHOLDS = {
  // 電子帳簿保存法のスキャナ保存要件（200dpi 相当以上）に合わせた既定値。社内基準に合わせて SCAN_MIN_PPI で変更できる
  minPpi: Number(process.env.SCAN_MIN_PPI ?? 200),
  blankInkRatio: 0.001,
  darkPaperLevel: 170,
  faintInkLevel: 140,
  minSharpness: 50,
  warnSharpness: 100,
  skewWarnDeg: 1.0,
  skewNgDeg: 3.0,
  upsideDownScore: -0.25,
  /**
   * 文字の重心の上寄り度（0.5 - 重心の高さ / ページの高さ）。ふつうの書類は表題や宛名が上にあり、正になる。
   * 揃え方だけで天地逆を疑っても、これ以上上に寄っていれば天地逆とはみなさない
   * （発行元の住所や金額が右揃えの請求書を、天地逆と誤判定しないため）
   */
  upsideDownMaxBalance: 0.05,
  /** 重心がこれ以上下に寄っていれば、揃え方の差が小さくても（upsideDownWeakScore 以下なら）天地逆とみなす */
  upsideDownBottomBalance: -0.1,
  upsideDownWeakScore: -0.1,
  /**
   * 揃え方に関係なく、重心がこれ以上下に寄っていれば「要確認」にする。
   * 右揃えの欄が多い書類を逆さまにスキャンすると揃え方が正に振れ、上の判定では見逃すため。
   * 正しい向きでも下に寄る書類（署名欄が下にある最終ページなど）がありうるので、NG にはしない
   */
  upsideDownWarnBalance: -0.12,
  verticalRatio: 1.15,
  blackBandRatio: 0.6,
  /** 辺の長さに対する「短い途切れ」の合計の割合。これを超えると文字の切れを疑う */
  edgeCutRatio: 0.02,
  /** 辺に沿ってこれより長く続く線は、紙の端の影や罫線とみなして切れには数えない */
  edgeLongRunRatio: 0.3,
  /**
   * 切れた文字は端から内側へ線が続く。紙の端の影は 1〜3px の細い線で、すぐ内側は白い。
   * 区間のうち、内側（端から w〜2w px）にもインクがある列がこの割合に満たず、
   * かつ線の太さの平均が edgeThinPx 未満なら、影とみなして切れには数えない
   */
  edgeInwardRatio: 0.15,
  edgeThinPx: 4,
  coloredCells: 3,
} as const;

type Gray = { data: Buffer; width: number; height: number };

function percentileFromHistogram(hist: Uint32Array, total: number, p: number): number {
  const target = total * p;
  let acc = 0;
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i];
    if (acc >= target) return i;
  }
  return hist.length - 1;
}

function grayHistogram(g: Gray): Uint32Array {
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.data.length; i++) hist[g.data[i]]++;
  return hist;
}

/** 文字の輪郭の鋭さ。強いエッジ上のラプラシアンの大きさを、紙と文字のコントラストで正規化する */
function measureSharpness(g: Gray, contrast: number): number {
  const { data, width, height } = g;
  const hist = new Uint32Array(1021);
  let edges = 0;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      const lap = Math.abs(
        data[i - 1] + data[i + 1] + data[i - width] + data[i + width] - 4 * data[i],
      );
      if (lap > 8) {
        hist[lap]++;
        edges++;
      }
    }
  }
  if (edges < 100 || contrast <= 0) return 0;
  const p90 = percentileFromHistogram(hist, edges, 0.9);
  return (p90 / contrast) * 100;
}

type Points = { xs: Float32Array; ys: Float32Array; n: number };

/**
 * 傾き・向きの推定に使うインクの点を集める。
 * ページの縦横に長く伸びる線（紙の端の影・表の罫線）は文字の並びと関係ないので除く。
 */
function inkPoints(g: Gray, inkThreshold: number, step: number): Points {
  const { data, width, height } = g;
  const colCount = new Uint32Array(width);
  const rowCount = new Uint32Array(height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[y * width + x] < inkThreshold) {
        colCount[x]++;
        rowCount[y]++;
      }
    }
  }
  const colLine = (x: number) => colCount[x] > height * 0.3;
  const rowLine = (y: number) => rowCount[y] > width * 0.3;
  const cap = Math.ceil((width / step) * (height / step));
  const xs = new Float32Array(cap);
  const ys = new Float32Array(cap);
  let n = 0;
  for (let y = 0; y < height; y += step) {
    if (rowLine(y)) continue;
    for (let x = 0; x < width; x += step) {
      if (colLine(x)) continue;
      if (data[y * width + x] < inkThreshold) {
        xs[n] = x;
        ys[n] = y;
        n++;
      }
    }
  }
  // 文字の多いページで計算量が増えすぎないよう、点の数に上限を設けて間引く
  const MAX_POINTS = 60_000;
  if (n > MAX_POINTS) {
    const k = n / MAX_POINTS;
    let m = 0;
    for (let i = 0; i < MAX_POINTS; i++) {
      const src = Math.floor(i * k);
      xs[m] = xs[src];
      ys[m] = ys[src];
      m++;
    }
    n = m;
  }
  return { xs, ys, n };
}

/** 角度 deg で回転させた座標系での行方向の投影プロファイル */
function projection(p: Points, deg: number, size: number): Float64Array {
  const a = (deg * Math.PI) / 180;
  const sin = Math.sin(a);
  const cos = Math.cos(a);
  const off = size; // 負の座標に備えて余白を取る
  const bins = new Float64Array(size * 3);
  for (let i = 0; i < p.n; i++) {
    const v = Math.round(-p.xs[i] * sin + p.ys[i] * cos) + off;
    if (v >= 0 && v < bins.length) bins[v]++;
  }
  return bins;
}

function profileScore(bins: Float64Array): number {
  let s = 0;
  for (let i = 0; i < bins.length; i++) s += bins[i] * bins[i];
  return s;
}

function bestAngle(p: Points, center: number, range: number, step: number, size: number) {
  let best = { deg: center, score: -1 };
  for (let d = center - range; d <= center + range + 1e-9; d += step) {
    const score = profileScore(projection(p, d, size));
    if (score > best.score) best = { deg: d, score };
  }
  return best;
}

/**
 * 天地の推定。横書きの文書は行頭（左端）が揃い、行末（右端）はばらつく。
 * 天地逆になると逆になるので、左右どちらの端がよく揃っているかを比べる。
 * 戻り値は 左揃え度 - 右揃え度（-1〜1）。行が少ないときは 0。
 */
function alignmentScore(p: Points, deg: number, size: number): number {
  const a = (deg * Math.PI) / 180;
  const sin = Math.sin(a);
  const cos = Math.cos(a);
  const off = size;
  const rowOf = new Int32Array(p.n);
  const bins = new Float64Array(size * 3);
  for (let i = 0; i < p.n; i++) {
    const v = Math.round(-p.xs[i] * sin + p.ys[i] * cos) + off;
    rowOf[i] = v;
    if (v >= 0 && v < bins.length) bins[v]++;
  }
  let max = 0;
  for (const b of bins) max = Math.max(max, b);
  const th = Math.max(2, max * 0.05);

  // 連続した行をまとめて「テキスト行」を作る
  const lines: Array<[number, number]> = [];
  let start = -1;
  let gap = 0;
  for (let i = 0; i < bins.length; i++) {
    if (bins[i] > th) {
      if (start < 0) start = i;
      gap = 0;
    } else if (start >= 0) {
      gap++;
      if (gap > 2) {
        const end = i - gap;
        if (end - start >= 6) lines.push([start, end]);
        start = -1;
        gap = 0;
      }
    }
  }
  if (lines.length < 5) return 0;

  const lefts: number[] = [];
  const rights: number[] = [];
  for (const [s, e] of lines) {
    const xs: number[] = [];
    for (let i = 0; i < p.n; i++) {
      if (rowOf[i] >= s && rowOf[i] <= e) xs.push(p.xs[i] * cos + p.ys[i] * sin);
    }
    if (xs.length < 10) continue;
    xs.sort((x, y) => x - y);
    lefts.push(xs[Math.floor(xs.length * 0.02)]);
    rights.push(xs[Math.floor(xs.length * 0.98)]);
  }
  if (lefts.length < 5) return 0;
  return clusterScore(lefts, 6) - clusterScore(rights, 6);
}

/** 文字の重心の上寄り度。0.5 - 重心の高さ / ページの高さ（上に寄っているほど正） */
function inkBalance(p: Points, height: number): number {
  if (p.n === 0 || height <= 0) return 0;
  let sum = 0;
  for (let i = 0; i < p.n; i++) sum += p.ys[i];
  return 0.5 - sum / p.n / height;
}

/**
 * 天地逆かどうか。揃え方（alignment）と文字の重心（balance）の両方から判断する。
 * 揃え方は右揃えの欄が多い書類で負に振れるため、重心が上に寄っていれば天地逆としない。
 */
function looksUpsideDown(alignment: number, balance: number): boolean {
  if (alignment <= THRESHOLDS.upsideDownScore && balance < THRESHOLDS.upsideDownMaxBalance) return true;
  return alignment <= THRESHOLDS.upsideDownWeakScore && balance <= THRESHOLDS.upsideDownBottomBalance;
}

/** 値の集合のうち、上位2つの塊（幅 ±tol）に入る割合 */
function clusterScore(values: number[], tol: number): number {
  const counts = values.map((v) => values.filter((w) => Math.abs(w - v) <= tol).length);
  const order = values.map((_, i) => i).sort((i, j) => counts[j] - counts[i]);
  const first = order[0];
  const inFirst = new Set(values.map((v, i) => (Math.abs(v - values[first]) <= tol ? i : -1)));
  inFirst.delete(-1);
  const secondIdx = order.find((i) => !inFirst.has(i));
  let covered = inFirst.size;
  if (secondIdx !== undefined) {
    covered += values.filter(
      (v, i) => !inFirst.has(i) && Math.abs(v - values[secondIdx]) <= tol,
    ).length;
  }
  return covered / values.length;
}

type EdgeName = "上" | "下" | "左" | "右";
const EDGES: EdgeName[] = ["上", "下", "左", "右"];

/** 端に原稿台の黒い帯が写っていれば、その幅を返す（なければ 0） */
function detectBands(g: Gray): Record<EdgeName, number> {
  const { data, width, height } = g;
  const bandW = Math.max(4, Math.round(Math.min(width, height) * 0.02));
  const result = { 上: 0, 下: 0, 左: 0, 右: 0 } as Record<EdgeName, number>;
  for (const name of EDGES) {
    const x0 = name === "右" ? width - bandW : 0;
    const x1 = name === "左" ? bandW : width;
    const y0 = name === "下" ? height - bandW : 0;
    const y1 = name === "上" ? bandW : height;
    let dark = 0;
    let total = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        total++;
        if (data[y * width + x] < 50) dark++;
      }
    }
    if (dark / total > THRESHOLDS.blackBandRatio) result[name] = findBandEnd(g, name);
  }
  return result;
}

function crop(g: Gray, left: number, top: number, right: number, bottom: number): Gray {
  const width = Math.max(1, g.width - left - right);
  const height = Math.max(1, g.height - top - bottom);
  if (width === g.width && height === g.height) return g;
  const data = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++) {
    const src = (y + top) * g.width + left;
    g.data.copy(data, y * width, src, src + width);
  }
  return { data, width, height };
}

type Frame = { offsetX: number; offsetY: number; fullWidth: number; fullHeight: number };

function toRegion(f: Frame, x: number, y: number, w: number, h: number): Region {
  const r = (v: number) => Math.round(v * 1000) / 1000;
  const x0 = Math.max(0, (x + f.offsetX) / f.fullWidth);
  const y0 = Math.max(0, (y + f.offsetY) / f.fullHeight);
  return {
    x: r(x0),
    y: r(y0),
    w: r(Math.min(1 - x0, w / f.fullWidth)),
    h: r(Math.min(1 - y0, h / f.fullHeight)),
  };
}

/**
 * 原稿部分の各辺の際で、文字などが切れている箇所を探す。
 * 辺に沿って長く続く線（紙の端の影・罫線）は除き、短い途切れが並ぶ箇所だけを数える。
 * 内側へ続かない細い線（紙の端の影が途切れ途切れに写ったもの）も除く。
 */
function edgeCuts(
  g: Gray,
  inkThreshold: number,
  frame: Frame,
): Record<EdgeName, { ratio: number; regions: Region[] }> {
  const { data, width, height } = g;
  const w = Math.max(3, Math.round(Math.min(width, height) * 0.01));
  const depth = Math.round(Math.min(width, height) * 0.05);
  const result = {} as Record<EdgeName, { ratio: number; regions: Region[] }>;
  for (const name of EDGES) {
    const vertical = name === "左" || name === "右";
    const len = vertical ? height : width;
    const across = vertical ? width : height;
    // 辺に沿った位置 pos で、端から k px 内側の画素がインクか
    const isInk = (pos: number, k: number): boolean => {
      if (k >= across) return false;
      let x: number;
      let y: number;
      if (name === "左") [x, y] = [k, pos];
      else if (name === "右") [x, y] = [width - 1 - k, pos];
      else if (name === "上") [x, y] = [pos, k];
      else [x, y] = [pos, height - 1 - k];
      return data[y * width + x] < inkThreshold;
    };
    const inked = new Uint8Array(len);
    for (let pos = 0; pos < len; pos++) {
      for (let k = 0; k < w; k++) {
        if (isInk(pos, k)) {
          inked[pos] = 1;
          break;
        }
      }
    }
    /** 区間が内側へ続いているか（続かない細い線は紙の端の影とみなす） */
    const continuesInward = ([s0, e0]: [number, number]): boolean => {
      let inward = 0;
      let thickness = 0;
      for (let pos = s0; pos <= e0; pos++) {
        for (let k = w; k < 2 * w; k++) {
          if (isInk(pos, k)) {
            inward++;
            break;
          }
        }
        // 端の帯の中で最初に見つかったインクから、内側へ何 px 続くか
        let k = 0;
        while (k < w && !isInk(pos, k)) k++;
        let t = 0;
        while (t < depth && isInk(pos, k + t)) t++;
        thickness += t;
      }
      const n = e0 - s0 + 1;
      return inward / n >= THRESHOLDS.edgeInwardRatio || thickness / n >= THRESHOLDS.edgeThinPx;
    };
    // インクのある位置を、15px 以内の隙間はつなげて「区間」にまとめる
    const runs: Array<[number, number]> = [];
    let start = -1;
    let last = -1;
    for (let pos = 0; pos < len; pos++) {
      if (!inked[pos]) continue;
      if (start >= 0 && pos - last > 15) {
        runs.push([start, last]);
        start = -1;
      }
      if (start < 0) start = pos;
      last = pos;
    }
    if (start >= 0) runs.push([start, last]);
    const short = runs.filter(
      (r) => r[1] - r[0] + 1 >= 3 && r[1] - r[0] + 1 < len * THRESHOLDS.edgeLongRunRatio && continuesInward(r),
    );
    const total = short.reduce((acc, [s0, e0]) => acc + (e0 - s0 + 1), 0);

    // 近い区間を1つの枠にまとめて表示する
    const merged: Array<[number, number]> = [];
    for (const r of short) {
      const prev = merged[merged.length - 1];
      if (prev && r[0] - prev[1] < len * 0.05) prev[1] = r[1];
      else merged.push([r[0], r[1]]);
    }
    const pad = 6;
    const regions = merged.map(([s0, e0]) => {
      const a0 = Math.max(0, s0 - pad);
      const l0 = e0 - s0 + 1 + pad * 2;
      if (name === "左") return toRegion(frame, 0, a0, depth, l0);
      if (name === "右") return toRegion(frame, width - depth, a0, depth, l0);
      if (name === "上") return toRegion(frame, a0, 0, l0, depth);
      return toRegion(frame, a0, height - depth, l0, depth);
    });
    result[name] = { ratio: total / len, regions };
  }
  return result;
}

/** 黒帯の幅（端から何 px まで黒が続くか）を中央の1列で測る */
function findBandEnd(g: Gray, edge: EdgeName): number {
  const { data, width, height } = g;
  const limit = Math.round((edge === "上" || edge === "下" ? height : width) * 0.4);
  for (let k = 0; k < limit; k++) {
    let x: number;
    let y: number;
    if (edge === "上") [x, y] = [Math.floor(width / 2), k];
    else if (edge === "下") [x, y] = [Math.floor(width / 2), height - 1 - k];
    else if (edge === "左") [x, y] = [k, Math.floor(height / 2)];
    else [x, y] = [width - 1 - k, Math.floor(height / 2)];
    if (data[y * width + x] >= 80) return k + 2;
  }
  return limit;
}

/**
 * 指・付箋などの「色の塊」を探す。指や付箋は紙の外から入り込むので、
 * ページの端に接している塊だけを対象にする（内側の色帯やロゴなど印刷物は除く）。
 */
async function coloredBlobs(png: Buffer): Promise<Region[]> {
  const W = 300;
  const { data, info } = await sharp(png)
    .resize({ width: W })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const cell = 10;
  const cols = Math.floor(info.width / cell);
  const rows = Math.floor(info.height / cell);
  const colored = new Uint8Array(cols * rows);
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      let n = 0;
      for (let y = cy * cell; y < (cy + 1) * cell; y++) {
        for (let x = cx * cell; x < (cx + 1) * cell; x++) {
          const i = (y * info.width + x) * info.channels;
          const mx = Math.max(data[i], data[i + 1], data[i + 2]);
          const mn = Math.min(data[i], data[i + 1], data[i + 2]);
          if (mx > 90 && mx - mn > 40) n++;
        }
      }
      if (n / (cell * cell) > 0.6) colored[cy * cols + cx] = 1;
    }
  }
  // 隣り合うセルをつなげて塊にする
  const seen = new Uint8Array(cols * rows);
  const blobs: Region[] = [];
  for (let start = 0; start < colored.length; start++) {
    if (!colored[start] || seen[start]) continue;
    const stack = [start];
    seen[start] = 1;
    let count = 0;
    let minX = cols;
    let minY = rows;
    let maxX = -1;
    let maxY = -1;
    while (stack.length > 0) {
      const c = stack.pop()!;
      const cx = c % cols;
      const cy = Math.floor(c / cols);
      count++;
      minX = Math.min(minX, cx);
      maxX = Math.max(maxX, cx);
      minY = Math.min(minY, cy);
      maxY = Math.max(maxY, cy);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const nc = ny * cols + nx;
          if (colored[nc] && !seen[nc]) {
            seen[nc] = 1;
            stack.push(nc);
          }
        }
      }
    }
    const touchesEdge = minX === 0 || minY === 0 || maxX >= cols - 1 || maxY >= rows - 1;
    if (count >= THRESHOLDS.coloredCells && touchesEdge) {
      const r = (v: number) => Math.round(v * 1000) / 1000;
      blobs.push({
        x: r((minX * cell) / info.width),
        y: r((minY * cell) / info.height),
        w: r(((maxX - minX + 1) * cell) / info.width),
        h: r(((maxY - minY + 1) * cell) / info.height),
      });
    }
  }
  return blobs;
}

export async function analyzePage(
  png: Buffer,
  ppi: number | null,
): Promise<{ metrics: ImageMetrics; issues: Issue[]; width: number; height: number }> {
  const { data, info } = await sharp(png)
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const full: Gray = { data, width: info.width, height: info.height };

  // 原稿台の黒い帯を除いた「原稿部分」だけを解析する
  const bands = detectBands(full);
  const g = crop(full, bands["左"], bands["上"], bands["右"], bands["下"]);

  const total = g.width * g.height;
  const hist = grayHistogram(g);
  const paperLevel = percentileFromHistogram(hist, total, 0.9);
  const inkLevel = percentileFromHistogram(hist, total, 0.01);
  const inkThreshold = Math.min(paperLevel * 0.6, paperLevel - 50);

  let ink = 0;
  for (let i = 0; i < g.data.length; i++) if (g.data[i] < inkThreshold) ink++;
  const inkRatio = ink / total;
  const blank = inkRatio < THRESHOLDS.blankInkRatio;

  const sharpness = blank ? 0 : measureSharpness(g, paperLevel - inkLevel);
  const blurry = !blank && sharpness < THRESHOLDS.warnSharpness;

  const points = inkPoints(g, inkThreshold, 2);
  const size = Math.max(g.width, g.height);
  let skewDeg = 0;
  let alignment = 0;
  let balance = 0;
  let verticalRatio = 0;
  if (!blank && points.n > 500) {
    const coarse = bestAngle(points, 0, 10, 0.5, size);
    const fine = bestAngle(points, coarse.deg, 0.5, 0.1, size);
    const vertical = bestAngle(points, 90, 10, 0.5, size);
    skewDeg = Math.round(fine.deg * 10) / 10;
    verticalRatio = vertical.score / fine.score;
    alignment = alignmentScore(points, fine.deg, size);
    balance = inkBalance(points, g.height);
  }

  const frame: Frame = {
    offsetX: bands["左"],
    offsetY: bands["上"],
    fullWidth: full.width,
    fullHeight: full.height,
  };
  const cuts = edgeCuts(g, inkThreshold, frame);
  const blobs = await coloredBlobs(png);

  const metrics: ImageMetrics = {
    ppi,
    inkRatio: Math.round(inkRatio * 10000) / 10000,
    paperLevel,
    inkLevel,
    sharpness: Math.round(sharpness * 10) / 10,
    skewDeg,
    alignmentScore: Math.round(alignment * 100) / 100,
    inkBalance: Math.round(balance * 100) / 100,
    verticalRatio: Math.round(verticalRatio * 100) / 100,
  };

  const issues: Issue[] = [];
  const add = (code: string, severity: Issue["severity"], message: string, regions?: Region[]) =>
    issues.push({ code, severity, message, source: "image", ...(regions?.length ? { regions } : {}) });

  if (ppi !== null && ppi < THRESHOLDS.minPpi) {
    add(
      "low_resolution",
      "ng",
      `解像度が低すぎます（約${Math.round(ppi)}dpi）。${THRESHOLDS.minPpi}dpi 以上で再スキャンしてください。` +
        `（電子帳簿保存法のスキャナ保存では 200dpi 相当以上が要件です。低いと小さな文字や印影が判読できなくなります）`,
    );
  }
  if (paperLevel < THRESHOLDS.darkPaperLevel) {
    add("too_dark", "ng", "全体が暗すぎます。原稿台のカバーを閉じ、濃度設定を確認して再スキャンしてください。");
  }
  if (blank) {
    add("blank", "warn", "白紙ページです。裏面を読み取っていないか、原稿を置き忘れていないか確認してください。");
  } else {
    if (inkLevel > THRESHOLDS.faintInkLevel) {
      add("faint", "warn", "文字が薄く、判読しにくい可能性があります。");
    }
    if (sharpness < THRESHOLDS.minSharpness) {
      add("blurry", "ng", "文字がぼやけています（ピンボケ・原稿の浮き）。原稿を密着させて再スキャンしてください。");
    } else if (blurry) {
      add("blurry", "warn", "文字の輪郭がやや甘くなっています。");
    }
    if (Math.abs(skewDeg) >= THRESHOLDS.skewNgDeg) {
      add("skewed", "ng", `原稿が約${Math.abs(skewDeg)}度傾いています。まっすぐ置いて再スキャンしてください。`);
    } else if (Math.abs(skewDeg) >= THRESHOLDS.skewWarnDeg) {
      add("skewed", "warn", `原稿がわずかに傾いています（約${Math.abs(skewDeg)}度）。`);
    }
    // ぼけたページは行の構造が崩れて向きの推定が当てにならないため、向きは判定しない
    if (!blurry) {
      if (verticalRatio > THRESHOLDS.verticalRatio) {
        add("rotated_90", "warn", "ページが90度回転しているか、縦書きの書類の可能性があります。向きを確認してください。");
      } else if (looksUpsideDown(alignment, balance)) {
        add("upside_down", "ng", "ページの天地が逆になっている可能性があります。向きを直して再スキャンしてください。");
      } else if (balance <= THRESHOLDS.upsideDownWarnBalance) {
        add("upside_down", "warn", "文字がページの下側に寄っています。天地が逆になっていないか確認してください。");
      }
    }
  }
  const banded = EDGES.filter((e) => bands[e] > 0);
  if (banded.length > 0) {
    add(
      "misplaced",
      "ng",
      `${banded.join("・")}側に原稿台が写っています。原稿の位置がずれ、反対側が欠けている可能性があります。`,
      banded.map((e) => {
        const r = (v: number) => Math.round(v * 1000) / 1000;
        if (e === "左") return { x: 0, y: 0, w: r(bands[e] / full.width), h: 1 };
        if (e === "右") return { x: r(1 - bands[e] / full.width), y: 0, w: r(bands[e] / full.width), h: 1 };
        if (e === "上") return { x: 0, y: 0, w: 1, h: r(bands[e] / full.height) };
        return { x: 0, y: r(1 - bands[e] / full.height), w: 1, h: r(bands[e] / full.height) };
      }),
    );
  }
  const touching = EDGES.filter((e) => cuts[e].ratio > THRESHOLDS.edgeCutRatio);
  if (touching.length > 0 && !blank) {
    add(
      "cut_off",
      banded.length > 0 ? "ng" : "warn",
      `${touching.join("・")}端で文字や図が切れている可能性があります（枠の箇所）。`,
      touching.flatMap((e) => cuts[e].regions),
    );
  }
  if (blobs.length > 0) {
    add("foreign_object", "warn", "指や付箋などの写り込みの可能性があります（枠の箇所）。", blobs);
  }

  return { metrics, issues, width: full.width, height: full.height };
}
