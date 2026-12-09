import type { VlmResult } from "./types";

// ②段階目：ローカルの llama-server（OpenAI 互換 API）に1ページずつ問い合わせる。
// 送り先はローカルのみ。外部のホストは受け付けない。

const BASE_URL = process.env.VLM_BASE_URL ?? "http://127.0.0.1:8084";
const TIMEOUT_MS = Number(process.env.VLM_TIMEOUT_MS ?? 60_000);

function assertLocal(url: string) {
  const host = new URL(url).hostname;
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    throw new Error(`VLM_BASE_URL はローカルのアドレスのみ指定できます（指定値: ${host}）`);
  }
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["foreign_object_visible", "where", "page_number_text"],
  properties: {
    foreign_object_visible: { type: "boolean" },
    where: { type: "string" },
    page_number_text: { type: ["string", "null"] },
  },
} as const;

// 小さいモデルは広い質問（向き・品質全般）に弱いため、答えの決まる狭い質問だけを聞く。
// 向きや傾きなどは画像解析側で判定する。
const PROMPT =
  "これはスキャンした書類の画像です。印刷された文字・罫線・印影以外のもの（指、手、ペン、クリップ、付箋、影など）が写り込んでいますか？ あればその位置を答えてください。また、ページ番号として印字された文字列があれば書き写してください。なければ null にしてください。";

function parse(content: string): Omit<VlmResult, "elapsedMs"> {
  const raw: unknown = JSON.parse(content);
  if (typeof raw !== "object" || raw === null) throw new Error("JSON オブジェクトではありません");
  const o = raw as Record<string, unknown>;
  if (typeof o.foreign_object_visible !== "boolean") throw new Error("foreign_object_visible が不正です");
  if (typeof o.where !== "string") throw new Error("where が不正です");
  if (o.page_number_text !== null && typeof o.page_number_text !== "string") {
    throw new Error("page_number_text が不正です");
  }
  return {
    foreignObject: o.foreign_object_visible,
    foreignObjectWhere: o.where.slice(0, 200),
    pageNumberText: o.page_number_text === null ? null : o.page_number_text.slice(0, 50),
  };
}

/**
 * 画像と質問を送り、JSON スキーマに沿った応答（文字列）を受け取る。
 * 送り先はローカルの llama-server のみ。
 */
export async function askVlm({
  images,
  prompt,
  schemaName,
  schema,
  maxTokens,
}: {
  images: Buffer[];
  prompt: string;
  schemaName: string;
  schema: object;
  maxTokens: number;
}): Promise<string> {
  assertLocal(BASE_URL);
  const res = await fetch(new URL("/v1/chat/completions", BASE_URL), {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({
      temperature: 0,
      max_tokens: maxTokens,
      response_format: {
        type: "json_schema",
        json_schema: { name: schemaName, schema, strict: true },
      },
      messages: [
        {
          role: "user",
          content: [
            ...images.map((jpeg) => ({
              type: "image_url",
              image_url: { url: `data:image/jpeg;base64,${jpeg.toString("base64")}` },
            })),
            { type: "text", text: prompt },
          ],
        },
      ],
    }),
  });
  if (!res.ok) {
    throw new Error(`VLM サーバがエラーを返しました（HTTP ${res.status}）`);
  }
  const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = body.choices?.[0]?.message?.content;
  if (!content) throw new Error("VLM の応答が空です");
  return content;
}

async function requestOnce(jpeg: Buffer): Promise<Omit<VlmResult, "elapsedMs">> {
  const content = await askVlm({ images: [jpeg], prompt: PROMPT, schemaName: "page_check", schema: SCHEMA, maxTokens: 300 });
  return parse(content);
}

/** 形式が崩れた場合などに1回だけ再試行する */
export async function checkPageWithVlm(jpeg: Buffer): Promise<VlmResult> {
  const started = Date.now();
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await requestOnce(jpeg);
      return { ...r, elapsedMs: Date.now() - started };
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
