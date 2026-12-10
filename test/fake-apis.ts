// Stand-ins for OpenAI, Gemini and TypeSafe's Jev, for the API connectors' tests (test/api-connectors.ts): the
// endpoints agentbook's kinds ask (server/integrations/connectors/openai.ts, gemini.ts, jev.ts), answering as each
// API reference says, with made-up content. One server, each provider under its own prefix (/openai, /gemini, /jev).
// It keeps what it was asked (`calls`: method, path, the key it was given, and the body read as JSON when it was).
//
// startApis({ openaiKey, geminiKey, jevKey }) -> { url, calls, close() }
// - A decide question is answered with its first label, at 0.8 (the rest share 0.2), with log probabilities unless the
//   model is a reasoning one (OpenAI's o*/gpt-5*, Gemini 3), which turns them down as the real ones do.
// - A Veo operation is done the third time it's asked.

import http from "node:http";
import type { AddressInfo } from "node:net";

// A 1×1 PNG.
export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
export const MP4 = Buffer.from("\x00\x00\x00\x18ftypmp42fake-video-bytes", "binary");
type Call = { method: string; path: string; key: string | null; body: Record<string, unknown> | null; raw: Buffer; type: string };

export async function startApis({ openaiKey = "sk-test-openai-0123456789abcdef", geminiKey = "AIzaTestGemini0123456789abcdefghijk", jevKey = "jev-test-0123456789" } = {}) {
  const calls: Call[] = [];
  const polls = new Map<string, number>();
  let url = "";
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const type = String(req.headers["content-type"] || "");
      let body: Record<string, unknown> | null = null;
      if (type.includes("json")) {
        try {
          body = JSON.parse(raw.toString("utf8"));
        } catch {}
      }
      const u = new URL(req.url, "http://x");
      const auth = String(req.headers.authorization || "").replace(/^Bearer /, "") || String(req.headers["x-goog-api-key"] || "") || null;
      calls.push({ method: req.method, path: u.pathname, key: auth, body, raw, type });
      const send = (status: number, v: unknown, ct = "application/json") => {
        res.writeHead(status, { "content-type": ct });
        res.end(Buffer.isBuffer(v) ? v : JSON.stringify(v));
      };
      const [, who, ...rest] = u.pathname.split("/");
      const p = "/" + rest.join("/");
      if (who === "openai") {
        if (auth !== openaiKey) return send(401, { error: { message: `Incorrect API key provided: ${auth}. You can find your API key at https://platform.openai.com/account/api-keys.`, type: "invalid_request_error" } });
        return openai(p, body, raw, type, send);
      }
      if (who === "gemini") {
        if (auth !== geminiKey) return send(400, { error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } });
        return gemini(p, body, send);
      }
      if (who === "jev") {
        if (auth !== jevKey) return send(401, { detail: "Invalid API key" });
        return jev(p, body, req.headers, send);
      }
      send(404, { error: "no such provider" });
    });
  });

  // The answer to a decide request: each question's first label, sure at 0.8. `schema`: its JSON Schema.
  const decideOf = (schema: { properties?: Record<string, { enum?: string[]; properties?: { pick?: { enum?: string[] } } }> }) => {
    const props = schema?.properties || {};
    const got: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(props)) got[k] = v.enum ? v.enum[0] : { pick: v.properties?.pick?.enum?.[0], sure: "sure" };
    // Its tokens: the JSON written a piece at a time, each value its own token, with its alternatives.
    const steps: { token: string; top: { token: string; logprob: number }[] }[] = [];
    const push = (token: string, top?: { token: string; logprob: number }[]) => steps.push({ token, top: top || [{ token, logprob: 0 }] });
    push("{");
    Object.entries(got).forEach(([k, v], i) => {
      push(`${i ? "," : ""}"${k}":"`);
      const labels = props[k].enum || [];
      push(String(v), [{ token: String(v), logprob: Math.log(0.8) }, ...labels.slice(1).map((l) => ({ token: l, logprob: Math.log(0.2 / Math.max(1, labels.length - 1)) }))]);
      push('"');
    });
    push("}");
    return { got, steps };
  };

  function openai(p: string, body: Record<string, unknown> | null, raw: Buffer, type: string, send: (s: number, v: unknown, ct?: string) => void) {
    if (p === "/v1/models") return send(200, { object: "list", data: ["gpt-5-mini", "gpt-4.1-mini", "gpt-image-1", "gpt-4o-mini-tts", "gpt-4o-mini-transcribe", "text-embedding-3-small", "omni-moderation-latest"].map((id) => ({ id, object: "model" })) });
    if (p === "/v1/responses") {
      const model = String(body.model);
      const fmt = (body.text as { format?: { name?: string; schema?: unknown } })?.format;
      const wantsLp = Array.isArray(body.include) && body.include.includes("message.output_text.logprobs");
      if (wantsLp && /^(o\d|gpt-5)/.test(model)) return send(400, { error: { message: "logprobs are not supported with reasoning models.", type: "invalid_request_error", param: "include" } });
      if (fmt?.name === "answers") {
        const { got, steps } = decideOf(fmt.schema as Parameters<typeof decideOf>[0]);
        const text = JSON.stringify(got);
        return send(200, { id: "resp_1", model, output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text, ...(wantsLp ? { logprobs: steps.map((s) => ({ token: s.token, logprob: s.top[0].logprob, top_logprobs: s.top })) } : {}) }] }], usage: { input_tokens: 300, output_tokens: 20 } });
      }
      const input = body.input as { content?: { type: string; text?: string }[] }[];
      const prompt = input?.[0]?.content?.find((c) => c.type === "input_text")?.text || "";
      const images = input?.[0]?.content?.filter((c) => c.type === "input_image").length || 0;
      const text = fmt ? JSON.stringify({ echo: prompt }) : prompt === "long" ? "x".repeat(25000) : `echo: ${prompt}${images ? ` (${images} image${images > 1 ? "s" : ""})` : ""}`;
      return send(200, { id: "resp_2", model, output: [...(Array.isArray(body.tools) ? [{ type: "web_search_call", status: "completed" }] : []), { type: "message", role: "assistant", content: [{ type: "output_text", text }] }], usage: { input_tokens: 100, output_tokens: 50 } });
    }
    if (p === "/v1/images/generations") {
      const n = Number(body.n) || 1;
      return send(200, { created: 1, data: Array.from({ length: n }, () => ({ b64_json: PNG.toString("base64") })), usage: { input_tokens: 50, output_tokens: 4160 } });
    }
    if (p === "/v1/images/edits") {
      if (!type.startsWith("multipart/form-data") || !raw.includes(Buffer.from('name="image[]"'))) return send(400, { error: { message: "image is required" } });
      return send(200, { created: 1, data: [{ b64_json: PNG.toString("base64") }], usage: { input_tokens: 400, output_tokens: 4160 } });
    }
    if (p === "/v1/audio/speech") return send(200, Buffer.from("ID3-fake-mp3"), "audio/mpeg");
    if (p === "/v1/audio/transcriptions") {
      if (!type.startsWith("multipart/form-data")) return send(400, { error: { message: "file is required" } });
      return send(200, { text: "hello from the fake", usage: { type: "duration", seconds: 12 } });
    }
    if (p === "/v1/embeddings") {
      const input = Array.isArray(body.input) ? body.input : [body.input];
      return send(200, { data: input.map((_, i) => ({ object: "embedding", index: i, embedding: Array.from({ length: 8 }, (_, k) => (i + 1) * 0.01 * (k + 1)) })), usage: { prompt_tokens: 20, total_tokens: 20 } });
    }
    if (p === "/v1/moderations") return send(200, { model: "omni-moderation-latest", results: [{ flagged: true, categories: { violence: true, hate: false }, category_scores: { violence: 0.91, hate: 0.01 } }] });
    send(404, { error: { message: `no ${p}` } });
  }

  function gemini(p: string, body: Record<string, unknown> | null, send: (s: number, v: unknown, ct?: string) => void) {
    if (p === "/v1beta/models") return send(200, { models: ["gemini-2.5-flash", "gemini-3-pro-preview", "gemini-2.5-flash-image", "gemini-2.5-flash-preview-tts", "gemini-embedding-001", "veo-3.0-fast-generate-001", "imagen-4.0-generate-001"].map((m) => ({ name: `models/${m}` })) });
    const m = /^\/v1beta\/models\/([^:]+):(\w+)$/.exec(p);
    if (m && m[2] === "generateContent") {
      const model = decodeURIComponent(m[1]);
      const cfg = (body.generationConfig || {}) as { responseModalities?: string[]; responseJsonSchema?: unknown; responseLogprobs?: boolean };
      const usageMetadata = { promptTokenCount: 200, candidatesTokenCount: 30 };
      if (cfg.responseModalities?.includes("IMAGE")) return send(200, { candidates: [{ content: { parts: [{ text: "Here it is." }, { inlineData: { mimeType: "image/png", data: PNG.toString("base64") } }] } }], usageMetadata, modelVersion: model });
      if (cfg.responseModalities?.includes("AUDIO")) return send(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: Buffer.alloc(48000).toString("base64") } }] } }], usageMetadata, modelVersion: model });
      if (cfg.responseLogprobs && /^gemini-3/.test(model)) return send(400, { error: { code: 400, message: "Logprobs is not supported for the current model.", status: "INVALID_ARGUMENT" } });
      if (cfg.responseJsonSchema && (cfg.responseJsonSchema as { properties?: Record<string, unknown> }).properties && JSON.stringify(body).includes("You answer questions")) {
        const { got, steps } = decideOf(cfg.responseJsonSchema as Parameters<typeof decideOf>[0]);
        return send(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(got) }] }, ...(cfg.responseLogprobs ? { logprobsResult: { chosenCandidates: steps.map((s) => ({ token: s.token, logProbability: s.top[0].logprob })), topCandidates: steps.map((s) => ({ candidates: s.top.map((t) => ({ token: t.token, logProbability: t.logprob })) })) } } : {}) }], usageMetadata, modelVersion: model });
      }
      const contents = body.contents as { parts?: { text?: string; inline_data?: unknown }[] }[];
      const prompt = contents?.[0]?.parts?.find((x) => x.text)?.text || "";
      const files = contents?.[0]?.parts?.filter((x) => x.inline_data).length || 0;
      return send(200, { candidates: [{ content: { parts: [{ text: `gemini says: ${prompt}${files ? ` (${files} file${files > 1 ? "s" : ""})` : ""}` }] }, ...(Array.isArray(body.tools) ? { groundingMetadata: { webSearchQueries: [prompt] } } : {}) }], usageMetadata, modelVersion: model });
    }
    if (m && m[2] === "batchEmbedContents") return send(200, { embeddings: (body.requests as unknown[]).map((_, i) => ({ values: Array.from({ length: 6 }, (_, k) => i + k / 10) })) });
    if (m && m[2] === "predict") return send(200, { predictions: Array.from({ length: Number((body.parameters as { sampleCount?: number })?.sampleCount) || 1 }, () => ({ bytesBase64Encoded: PNG.toString("base64"), mimeType: "image/png" })) });
    if (m && m[2] === "predictLongRunning") return send(200, { name: `models/${m[1]}/operations/op-${polls.size + 1}` });
    const op = /^\/v1beta\/(models\/[^/]+\/operations\/[\w-]+)$/.exec(p);
    if (op) {
      const n = (polls.get(op[1]) || 0) + 1;
      polls.set(op[1], n);
      if (n < 3) return send(200, { name: op[1], done: false });
      return send(200, { name: op[1], done: true, response: { generateVideoResponse: { generatedSamples: [{ video: { uri: `${url}/gemini/v1beta/files/vid-1:download?alt=media` } }] } } });
    }
    if (p === "/v1beta/files/vid-1:download") return send(200, MP4, "video/mp4");
    send(404, { error: { code: 404, message: `no ${p}` } });
  }

  function jev(p: string, body: Record<string, unknown> | null, headers: http.IncomingHttpHeaders, send: (s: number, v: unknown, ct?: string) => void) {
    if (p === "/v1/models") return send(200, { data: [{ id: "jev-1.14.0" }, { id: "jev-1.13.0" }] });
    if (p !== "/v1/systemone") return send(404, { detail: "Not Found" });
    if (body?.state == null) return send(422, { detail: [{ loc: ["body", "state"], msg: "Field required", type: "missing" }] });
    const qs = (body.questions || {}) as Record<string, { type: string; criteria?: Record<string, string> | string[] }>;
    if ((body.assets || Object.values(qs).some((q) => q.type === "box")) && headers["typesafe-danger-zone-images"] !== "true") return send(400, { detail: "Images need the TypeSafe-Danger-Zone-Images header." });
    const answers: Record<string, unknown> = {};
    for (const [k, q] of Object.entries(qs)) {
      if (q.type === "noul") answers[k] = { type: "noul", noul: 0.83 };
      else if (q.type === "choice") {
        const names = Object.keys(q.criteria || {});
        answers[k] = { type: "choice", choice: names[0], confidence: 0.7, probabilities: Object.fromEntries(names.map((n, i) => [n, i === 0 ? 0.7 : 0.3 / Math.max(1, names.length - 1)])) };
      } else if (q.type === "score") {
        const levels = (q.criteria as string[]) || [];
        const probs = Object.fromEntries(levels.map((_, i) => [String(i), i === levels.length - 1 ? 0.7 : 0.3 / Math.max(1, levels.length - 1)]));
        answers[k] = { type: "score", score: levels.length - 1 - 0.3, confidence: 0.7, legend: Object.fromEntries(levels.map((l, i) => [String(i), l])), probabilities: probs };
      } else if (q.type === "box") answers[k] = { type: "box", box: { top: 0.1, bottom: 0.5, left: 0.2, right: 0.6 }, confidence: 0.9 };
    }
    send(200, { model: "jev-1.14.0", answers, usage: { input_tokens: 1200, output_tokens: 3 } });
  }

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    calls,
    openaiKey,
    geminiKey,
    jevKey,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
