import { STATUS_LABEL, type DocumentStatus } from "@/lib/docs/repository";

export default function StatusBadge({ status }: { status: DocumentStatus }) {
  const style = {
    pending: "bg-amber-100 text-amber-900",
    registered: "bg-emerald-100 text-emerald-800",
    rejected: "bg-neutral-200 text-neutral-700",
    deleted: "bg-neutral-300 text-neutral-800",
    disposed: "bg-neutral-700 text-white",
  }[status];
  return <span className={`rounded px-2 py-0.5 text-xs font-bold ${style}`}>{STATUS_LABEL[status]}</span>;
}
