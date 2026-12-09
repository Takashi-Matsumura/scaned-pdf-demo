import ScanChecker from "./scan-checker";

export default function Home() {
  return (
    <main className="flex w-full flex-1 flex-col px-4 py-4 md:h-dvh md:flex-none md:overflow-hidden">
      <header className="mb-3 flex shrink-0 flex-wrap items-baseline gap-x-4 gap-y-1">
        <h1 className="text-xl font-bold tracking-tight">そのスキャンは正しい？</h1>
        <p className="text-xs text-neutral-600">
          スキャンした PDF を AI がページごとにチェックします。チェックはこの PC 上のローカル AI だけで行い、書類を外部に送信しません。
        </p>
      </header>
      <ScanChecker />
    </main>
  );
}
