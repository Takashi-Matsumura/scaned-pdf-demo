"use client";

export default function LogoutButton() {
  return (
    <button
      type="button"
      onClick={async () => {
        await fetch("/api/auth/logout", { method: "POST" });
        // ルーターで移ると、前にログインしたときのログイン画面の状態（「確認しています…」のまま押せないボタン）や、
        // ログアウトした人の画面の内容がブラウザに残る。認証状態が変わったので、読み込み直してすべて捨てる
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- 上のとおり、ルーターが覚えている内容を捨てるため
        window.location.assign("/login");
      }}
      className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-100"
    >
      ログアウト
    </button>
  );
}
