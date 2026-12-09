import "server-only";
import { EMBEDDING_BASE_URL, LLM_BASE_URL, OCR_BASE_URL, OCR_PROMPT } from "@/lib/server/config";

// 文書の中身は社外に出さない。送り先はローカルのアドレスに限る。
function local(base: string, name: string): string {
  const host = new URL(base).hostname;
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    throw new Error(`${name} はローカルのアドレスのみ指定できます（指定値: ${host}）`);
  }
  return base;
}

async function postJson(base: string, name: string, pathname: string, body: unknown, timeoutMs: number): Promise<unknown> {
  const res = await fetch(new URL(pathname, local(base, name)), {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${name} が HTTP ${res.status} を返しました`);
  return res.json();
}

function contentOf(json: unknown): string {
  const c = (json as { choices?: Array<{ message?: { content?: unknown } }> }).choices?.[0]?.message?.content;
  if (typeof c !== "string") throw new Error("応答を読み取れませんでした");
  return c;
}

/** 1 ページの画像（JPEG）から文字を読み取る */
export async function ocrPage(jpeg: Buffer): Promise<string> {
  const json = await postJson(
    OCR_BASE_URL,
    "OCR_BASE_URL",
    "/v1/chat/completions",
    {
      temperature: 0,
      max_tokens: 4096,
      messages: [
        {
          role: "user",
          content: [
            { type: "image_url", image_url: { url: `data:image/jpeg;base64,${jpeg.toString("base64")}` } },
            { type: "text", text: OCR_PROMPT },
          ],
        },
      ],
    },
    300_000,
  );
  return contentOf(json).trim();
}

/** 文章を意味のベクトル（長さ 1 に正規化）にする */
export async function embed(texts: string[]): Promise<Float32Array[]> {
  if (texts.length === 0) return [];
  const json = (await postJson(EMBEDDING_BASE_URL, "EMBEDDING_BASE_URL", "/v1/embeddings", { input: texts }, 120_000)) as {
    data?: Array<{ index: number; embedding: number[] }>;
  };
  if (!json.data || json.data.length !== texts.length) throw new Error("ベクトル化の応答が不正です");
  return [...json.data]
    .sort((a, b) => a.index - b.index)
    .map(({ embedding }) => {
      const v = Float32Array.from(embedding);
      let n = 0;
      for (const x of v) n += x * x;
      n = Math.sqrt(n) || 1;
      for (let i = 0; i < v.length; i++) v[i] /= n;
      return v;
    });
}

/** 言語モデルに回答を書かせる */
export async function chat(system: string, user: string, maxTokens = 1200): Promise<string> {
  const json = await postJson(
    LLM_BASE_URL,
    "LLM_BASE_URL",
    "/v1/chat/completions",
    {
      temperature: 0.1,
      max_tokens: maxTokens,
      // 考える過程を出すモデル（Qwen3 系など）は、その出力を止めて回答だけを受け取る
      chat_template_kwargs: { enable_thinking: false },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    },
    180_000,
  );
  return contentOf(json)
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .trim();
}
