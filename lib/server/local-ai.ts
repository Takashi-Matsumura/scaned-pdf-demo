// AI サーバ（llama-server）の送り先の検査。文書の中身を社外に出さないため、送り先はこのマシンの中に限る。
// - 127.0.0.1 / localhost / ::1：同じマシン（コンテナの外で動かすときはこれ）
// - host.docker.internal：Docker（Colima）のコンテナから見たホスト（Mac）自身
// 別のホスト名・IP アドレスは受け付けない。クライアントからも読み込めるよう、node: 以外を import しないこと。

const LOCAL_AI_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]", "host.docker.internal"]);

/** 送り先がこのマシンの中なら base をそのまま返し、そうでなければエラーを投げる */
export function assertLocalAiUrl(base: string, name: string): string {
  const host = new URL(base).hostname;
  if (!LOCAL_AI_HOSTS.has(host)) {
    throw new Error(`${name} はこのマシンの中のアドレス（127.0.0.1・localhost・host.docker.internal）のみ指定できます（指定値: ${host}）`);
  }
  return base;
}
