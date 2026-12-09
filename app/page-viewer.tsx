"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PageResult, Verdict } from "@/lib/scan/types";
import { PageImage, pageRatio } from "./page-image";

// 拡大・縮小・移動ができるページビューア。
// zoom は「枠の幅に合わせた大きさ」を 1 とした倍率。既定は 1（幅に合わせる）。

const PAD = 12;
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 8;
const STEP = 1.25;

type Anchor = { clientX: number; clientY: number; fx: number; fy: number };

export default function PageViewer({
  jobId,
  page,
  pageCount,
  onGo,
  badge,
}: {
  jobId: string;
  page: PageResult;
  pageCount: number;
  onGo: (page: number) => void;
  badge: (v: Verdict) => React.ReactNode;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [zoom, setZoom] = useState(1);
  const [showRegions, setShowRegions] = useState(true);
  const pendingAnchor = useRef<Anchor | null>(null);
  // ホイールやキーのハンドラから最新の倍率を参照するため
  const zoomRef = useRef(zoom);
  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  const drag = useRef<{ x: number; y: number; left: number; top: number; id: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const ratio = pageRatio(page);
  const baseWidth = Math.max(100, size.w - PAD * 2);
  const contentWidth = Math.round(baseWidth * zoom);
  const fitPageZoom = size.h > 0 ? Math.min(1, ((size.h - PAD * 2) * ratio) / baseWidth) : 1;

  // 枠の大きさの変化に追従する
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ページが変わったら先頭（左上）から表示する
  useEffect(() => {
    viewportRef.current?.scrollTo({ left: 0, top: 0 });
  }, [page.page]);

  // 拡大・縮小の基準点（カーソル位置など）が画面上で動かないよう、描画後にスクロール位置を補正する
  useLayoutEffect(() => {
    const a = pendingAnchor.current;
    const vp = viewportRef.current;
    const content = contentRef.current;
    if (!a || !vp || !content) return;
    pendingAnchor.current = null;
    const r = content.getBoundingClientRect();
    vp.scrollLeft += r.left + a.fx * r.width - a.clientX;
    vp.scrollTop += r.top + a.fy * r.height - a.clientY;
  }, [zoom]);

  const zoomAt = useCallback((next: number, clientX?: number, clientY?: number) => {
    const vp = viewportRef.current;
    const content = contentRef.current;
    if (!vp || !content) return;
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    const vr = vp.getBoundingClientRect();
    const cx = clientX ?? vr.left + vr.width / 2;
    const cy = clientY ?? vr.top + vr.height / 2;
    const r = content.getBoundingClientRect();
    pendingAnchor.current = {
      clientX: cx,
      clientY: cy,
      fx: Math.min(1, Math.max(0, (cx - r.left) / r.width)),
      fy: Math.min(1, Math.max(0, (cy - r.top) / r.height)),
    };
    setZoom(clamped);
  }, []);

  const fitWidth = useCallback(() => {
    pendingAnchor.current = null;
    setZoom(1);
    viewportRef.current?.scrollTo({ left: 0, top: 0 });
  }, []);

  const fitPage = useCallback(() => {
    pendingAnchor.current = null;
    setZoom(fitPageZoom);
    viewportRef.current?.scrollTo({ left: 0, top: 0 });
  }, [fitPageZoom]);

  // Ctrl / ⌘ + ホイール（トラックパッドのピンチ操作を含む）でカーソル位置を中心に拡大・縮小する
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return; // 修飾キーなしは通常のスクロール
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.01);
      zoomAt(zoomRef.current * factor, e.clientX, e.clientY);
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  // キーボード操作
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return; // ブラウザ自体のショートカットは邪魔しない
      const vp = viewportRef.current;
      if (!vp) return;
      const canScrollX = vp.scrollWidth > vp.clientWidth + 1;
      const handled = () => e.preventDefault();
      switch (e.key) {
        case "+":
        case "=":
          handled();
          zoomAt(zoomRef.current * STEP);
          break;
        case "-":
          handled();
          zoomAt(zoomRef.current / STEP);
          break;
        case "0":
          handled();
          fitWidth();
          break;
        case "1":
          handled();
          fitPage();
          break;
        case "ArrowUp":
          handled();
          vp.scrollBy({ top: -vp.clientHeight * 0.15 });
          break;
        case "ArrowDown":
          handled();
          vp.scrollBy({ top: vp.clientHeight * 0.15 });
          break;
        case "ArrowLeft":
          handled();
          if (canScrollX) vp.scrollBy({ left: -vp.clientWidth * 0.15 });
          else if (page.page > 1) onGo(page.page - 1);
          break;
        case "ArrowRight":
          handled();
          if (canScrollX) vp.scrollBy({ left: vp.clientWidth * 0.15 });
          else if (page.page < pageCount) onGo(page.page + 1);
          break;
        case "PageUp":
          handled();
          if (page.page > 1) onGo(page.page - 1);
          break;
        case "PageDown":
          handled();
          if (page.page < pageCount) onGo(page.page + 1);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fitPage, fitWidth, onGo, page.page, pageCount, zoomAt]);

  // ドラッグで表示位置を動かす
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const vp = viewportRef.current;
    if (!vp) return;
    drag.current = { x: e.clientX, y: e.clientY, left: vp.scrollLeft, top: vp.scrollTop, id: e.pointerId };
    vp.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const vp = viewportRef.current;
    if (!d || !vp || d.id !== e.pointerId) return;
    vp.scrollLeft = d.left - (e.clientX - d.x);
    vp.scrollTop = d.top - (e.clientY - d.y);
  };
  const endDrag = (e: React.PointerEvent) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    viewportRef.current?.releasePointerCapture(e.pointerId);
    setDragging(false);
  };

  const btn = "rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 disabled:opacity-40";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-neutral-200 px-3 py-2 text-sm">
        <button type="button" className={btn} onClick={() => onGo(page.page - 1)} disabled={page.page <= 1} aria-label="前のページ">
          ←
        </button>
        <span className="tabular-nums">
          {page.page} / {pageCount} 枚目
        </span>
        <button
          type="button"
          className={btn}
          onClick={() => onGo(page.page + 1)}
          disabled={page.page >= pageCount}
          aria-label="次のページ"
        >
          →
        </button>
        {badge(page.verdict)}

        <span className="mx-1 h-5 w-px bg-neutral-200" />
        <button type="button" className={btn} onClick={() => zoomAt(zoom / STEP)} disabled={zoom <= MIN_ZOOM} aria-label="縮小">
          −
        </button>
        <span className="w-12 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
        <button type="button" className={btn} onClick={() => zoomAt(zoom * STEP)} disabled={zoom >= MAX_ZOOM} aria-label="拡大">
          ＋
        </button>
        <button type="button" className={btn} onClick={fitWidth}>
          幅に合わせる
        </button>
        <button type="button" className={btn} onClick={fitPage}>
          全体
        </button>

        <label className="ml-auto flex items-center gap-1.5 text-xs text-neutral-600">
          <input type="checkbox" checked={showRegions} onChange={(e) => setShowRegions(e.target.checked)} />
          指摘箇所の枠を表示
        </label>
      </div>

      <div
        ref={viewportRef}
        className={`min-h-0 flex-1 overflow-auto overscroll-contain bg-neutral-100 ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
        style={{ scrollbarGutter: "stable", touchAction: "none" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={(e) => (zoom >= MAX_ZOOM / 2 ? fitWidth() : zoomAt(zoom * 2, e.clientX, e.clientY))}
      >
        <div
          style={{
            display: "flex",
            minWidth: "100%",
            minHeight: "100%",
            width: "max-content",
            padding: PAD,
            boxSizing: "border-box",
          }}
        >
          <div ref={contentRef} style={{ margin: "auto", width: contentWidth }}>
            {size.w > 0 && <PageImage jobId={jobId} page={page} showRegions={showRegions} large />}
          </div>
        </div>
      </div>

      <p className="shrink-0 border-t border-neutral-200 px-3 py-1 text-[11px] text-neutral-500">
        拡大・縮小：Ctrl（⌘）＋ホイール / ピンチ / ＋ − キー ・ 移動：ドラッグ / ホイール / 矢印キー ・ 幅に合わせる：0 ・ 全体：1 ・
        ページ移動：PageUp / PageDown ・ ダブルクリックで拡大
      </p>
    </div>
  );
}
