"use client";

import Image from "next/image";
import type { Issue, PageResult, Region } from "@/lib/scan/types";

/** 位置情報のある指摘に、枠と一覧で共通の番号を振る */
export function numberIssues(issues: Issue[]): Array<{ issue: Issue; no: number | null }> {
  let n = 0;
  return issues.map((issue) => ({ issue, no: issue.regions?.length ? ++n : null }));
}

const CIRCLED = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩"];
export const mark = (no: number) => CIRCLED[no - 1] ?? `(${no})`;

export function pageRatio(page: PageResult): number {
  return page.imageWidth && page.imageHeight ? page.imageWidth / page.imageHeight : 1 / 1.414;
}

/** ページ画像と指摘箇所の枠。幅は style（または親）で決め、高さは縦横比から決まる */
export function PageImage({
  jobId,
  page,
  showRegions,
  large = false,
  style,
}: {
  jobId: string;
  page: PageResult;
  showRegions: boolean;
  large?: boolean;
  style?: React.CSSProperties;
}) {
  const numbered = numberIssues(page.issues);
  return (
    <div className="relative bg-white shadow-sm" style={{ aspectRatio: pageRatio(page), width: "100%", ...style }}>
      {page.stage !== "pending" && (
        <Image
          src={`/api/jobs/${jobId}/pages/${page.page}`}
          alt={`${page.page} 枚目`}
          fill
          unoptimized
          draggable={false}
          className="select-none object-contain"
        />
      )}
      {showRegions &&
        numbered.map(({ issue, no }) =>
          no === null
            ? null
            : issue.regions!.map((r, k) => (
                <RegionBox key={`${no}-${k}`} region={r} severity={issue.severity} no={no} large={large} />
              )),
        )}
    </div>
  );
}

function RegionBox({
  region,
  severity,
  no,
  large,
}: {
  region: Region;
  severity: Issue["severity"];
  no: number;
  large: boolean;
}) {
  const color = severity === "ng" ? "border-red-600 bg-red-500/15" : "border-amber-500 bg-amber-400/20";
  const label = severity === "ng" ? "bg-red-600 text-white" : "bg-amber-500 text-black";
  // 右端や下端の枠では、番号が画像の外にはみ出さないよう内側に寄せる
  const nearRight = region.x + region.w > 0.9;
  const nearBottom = region.y + region.h > 0.95;
  return (
    <div
      className={`pointer-events-none absolute border-2 ${color}`}
      style={{
        left: `${region.x * 100}%`,
        top: `${region.y * 100}%`,
        width: `${region.w * 100}%`,
        height: `${region.h * 100}%`,
      }}
    >
      <span
        className={`absolute rounded px-1 font-bold leading-tight ${label} ${large ? "text-sm" : "text-[10px]"}`}
        style={{
          [nearRight ? "right" : "left"]: 0,
          [nearBottom ? "bottom" : "top"]: "100%",
        }}
      >
        {mark(no)}
      </span>
    </div>
  );
}
