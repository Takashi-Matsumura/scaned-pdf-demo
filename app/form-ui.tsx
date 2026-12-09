// フォームの見た目をそろえるための小さな部品（サーバ・クライアントのどちらからも使える）

export const inputClass =
  "w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:bg-neutral-100";

export const buttonClass =
  "rounded-md bg-neutral-900 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-50";

export const subButtonClass =
  "rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-50";

export function Field({
  label,
  required,
  error,
  hint,
  children,
  className = "",
}: {
  label: string;
  required?: boolean;
  error?: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={`block text-sm ${className}`}>
      <span className="mb-1 block text-xs font-semibold text-neutral-700">
        {label}
        {required && <span className="ml-1 text-red-600">*</span>}
      </span>
      {children}
      {hint && !error && <span className="mt-0.5 block text-xs text-neutral-500">{hint}</span>}
      {error && <span className="mt-0.5 block text-xs text-red-700">{error}</span>}
    </label>
  );
}

export function Loading({ label = "読み込んでいます…" }: { label?: string }) {
  return <p className="p-6 text-sm text-neutral-500">{label}</p>;
}
