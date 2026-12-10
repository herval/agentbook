// OpenAI as an API connector (design/api-connectors.md): its APIs, each a request agentbook makes with the
// connector's key, on the server. Text through the Responses API, images, speech, transcription, embeddings,
// moderation, and decide (questions answered as a strict JSON schema, with probabilities from log probabilities).
// The Videos API was shut down in September 2026, so there's no video here.
//
// Prices are list prices per million tokens (or per unit), approximate; OpenAI's bill is what counts. A model the
// tables don't know is priced as the most expensive one they do, so a day limit always holds.
//
// AGENTBOOK_OPENAI_URL: a stand-in for api.openai.com (test/fake-apis.ts).

import { DECIDE_INPUT } from "../../../plugin/shared/apis.ts";
import type { DecideRequest } from "../../../plugin/shared/apis.ts";
import type { ConnectorConf } from "../connectors.ts";
import { apiFields, askJson, ask, decidePlan, decided, extOf, jsonBody, need, oneOf, priceFor, refusesLogprobs, str, tokenUsd, tokensIn } from "./api-kit.ts";
import type { ApiDef, InFile, Step, TokenPrice } from "./api-kit.ts";

export const kind = "openai";
export const name = "OpenAI";
export const KEY = "API key";
export const ABOUT = "OpenAI's APIs for your agents (ab_api): text, images, speech, transcription, embeddings, moderation and decisions, each switched on here. agentbook makes each call with your key, which never reaches an agent.";

const BASE = () => (process.env.AGENTBOOK_OPENAI_URL || "https://api.openai.com").replace(/\/$/, "");
const auth = (key: string) => ({ authorization: `Bearer ${key}` });
const opts = (key: string, timeout?: number) => ({ key, name: "OpenAI", ...(timeout ? { timeout } : {}) });

// Per million tokens, in and out. A "-pro" model the table doesn't name is priced as the dearest.
const TEXT: Record<string, TokenPrice> = {
  "gpt-5-pro": { in: 15, out: 120 },
  "gpt-5.2": { in: 1.75, out: 14 },
  "gpt-5.1": { in: 1.25, out: 10 },
  "gpt-5-nano": { in: 0.05, out: 0.4 },
  "gpt-5-mini": { in: 0.25, out: 2 },
  "gpt-5": { in: 1.25, out: 10 },
  "gpt-4.1-nano": { in: 0.1, out: 0.4 },
  "gpt-4.1-mini": { in: 0.4, out: 1.6 },
  "gpt-4.1": { in: 2, out: 8 },
  "gpt-4o-mini": { in: 0.15, out: 0.6 },
  "gpt-4o": { in: 2.5, out: 10 },
  "o4-mini": { in: 1.1, out: 4.4 },
  "o3-pro": { in: 20, out: 80 },
  o3: { in: 2, out: 8 },
};
const textUsd = (model: string, tin: number, tout: number) => (/-pro\b/.test(model) && !TEXT[model] ? tokenUsd(TEXT, "?", tin, tout) : tokenUsd(TEXT, model, tin, tout));
const IMAGE: Record<string, TokenPrice> = { "gpt-image-1-mini": { in: 2.5, out: 8 }, "gpt-image-1": { in: 10, out: 40 } };
const IMAGE_EACH: Record<string, Record<string, number>> = { "gpt-image-1-mini": { low: 0.005, medium: 0.011, high: 0.036, auto: 0.036 }, "gpt-image-1": { low: 0.011, medium: 0.042, high: 0.167, auto: 0.167 }, "dall-e-3": { low: 0.04, medium: 0.04, high: 0.08, auto: 0.08 }, "dall-e-2": { low: 0.02, medium: 0.02, high: 0.02, auto: 0.02 } };
const SPEECH_PER_M_CHARS: Record<string, number> = { "gpt-4o-mini-tts": 15, "tts-1-hd": 30, "tts-1": 15 };
const TRANSCRIBE: Record<string, TokenPrice> = { "gpt-4o-mini-transcribe": { in: 3, out: 5 }, "gpt-4o-transcribe": { in: 6, out: 10 } };
const PER_MINUTE: Record<string, number> = { "whisper-1": 0.006, "gpt-4o-mini-transcribe": 0.003, "gpt-4o-transcribe": 0.006 };
const EMBED: Record<string, number> = { "text-embedding-3-small": 0.02, "text-embedding-3-large": 0.13, "text-embedding-ada-002": 0.1 };
const WEB_SEARCH = 0.01;

const dataUrl = (f: InFile) => `data:${f.type};base64,${f.data.toString("base64")}`;
// The text of a Responses API answer, and its steps' log probabilities when it has them.
function outputOf(r: { output?: { type: string; content?: { type: string; text?: string; logprobs?: { token: string; logprob: number; top_logprobs?: { token: string; logprob: number }[] }[] }[] }[] }) {
  const parts = (r.output || []).filter((o) => o.type === "message").flatMap((o) => o.content || []).filter((c) => c.type === "output_text");
  const lp = parts.flatMap((c) => c.logprobs || []);
  const steps: Step[] | null = lp.length ? lp.map((s) => ({ token: s.token, top: (s.top_logprobs || []).map((t) => ({ token: t.token, logprob: t.logprob })) })) : null;
  return { text: parts.map((c) => c.text || "").join(""), steps };
}
type Usage = { input_tokens?: number; output_tokens?: number };
const reasoning = (model: string) => /^(o\d|gpt-5)/.test(model);

const text: ApiDef = {
  name: "Text",
  about: "The Responses API: a prompt, with images if you like; JSON when you give a schema; web search when asked.",
  gives: "text, or JSON with a schema",
  try: true,
  files: { images: { many: true, max: 20e6, types: /^image\/(png|jpeg|webp|gif)$/ } },
  input: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "What to ask." },
      system: { type: "string", description: "Instructions for the model." },
      images: { type: "array", items: { type: "string" }, description: "Paths of images to look at (PNG, JPEG, WebP, GIF)." },
      schema: { type: "object", description: "A JSON Schema: the answer is JSON that fits it." },
      web_search: { type: "boolean", description: "Let it search the web ($0.01 a search)." },
      max_tokens: { type: "integer", description: "The most tokens it may write." },
    },
    required: ["prompt"],
  },
  model: "gpt-5-mini",
  models: /^(gpt-|o\d|chatgpt-)(?!.*(image|audio|realtime|tts|transcribe|embedding|moderation|search))/,
  price: "per token: gpt-5-mini $0.25 / $2 a million in / out",
  estimate: (i, m) => textUsd(m, tokensIn(i.prompt) + tokensIn(i.system) + 1000, Number(i.max_tokens) || 2000),
  async run(c, i, { model, files }) {
    const content: unknown[] = [{ type: "input_text", text: need(i.prompt, "prompt") }, ...(files.images || []).map((f) => ({ type: "input_image", image_url: dataUrl(f) }))];
    const schema = i.schema && typeof i.schema === "object" ? i.schema : null;
    const r = await askJson<{ model?: string; usage?: Usage; output?: { type: string }[] }>(
      `${BASE()}/v1/responses`,
      jsonBody({ model, input: [{ role: "user", content }], ...(i.system ? { instructions: str(i.system) } : {}), ...(i.max_tokens ? { max_output_tokens: Number(i.max_tokens) } : {}), ...(schema ? { text: { format: { type: "json_schema", name: "answer", schema, strict: false } } } : {}), ...(i.web_search ? { tools: [{ type: "web_search" }] } : {}) }, auth(c.key)),
      opts(c.key, 300e3),
    );
    const out = outputOf(r as Parameters<typeof outputOf>[0]);
    const searches = (r.output || []).filter((o) => o.type === "web_search_call").length;
    const tin = r.usage?.input_tokens || 0;
    const tout = r.usage?.output_tokens || 0;
    let json: unknown;
    if (schema) {
      try {
        json = JSON.parse(out.text);
      } catch {}
    }
    return { ...(json !== undefined ? { json } : { text: out.text }), usd: textUsd(model, tin, tout) + searches * WEB_SEARCH, model: r.model || model, tokens: { in: tin, out: tout } };
  },
};

const SIZES = ["1024x1024", "1536x1024", "1024x1536", "auto"] as const;
const image: ApiDef = {
  name: "Images",
  about: "Make images from a prompt, or edit images you give it (with a mask, if you like).",
  gives: "PNG, JPEG or WebP files",
  try: true,
  files: { images: { many: true, max: 50e6, types: /^image\/(png|jpeg|webp)$/ }, mask: { max: 50e6, types: /^image\/png$/ } },
  input: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "What to make, or how to change the images." },
      images: { type: "array", items: { type: "string" }, description: "Paths of images to edit or work from. Leave out to make new ones." },
      mask: { type: "string", description: "A PNG whose transparent parts are what to change, for an edit." },
      size: { type: "string", enum: [...SIZES] },
      quality: { type: "string", enum: ["low", "medium", "high", "auto"] },
      n: { type: "integer", minimum: 1, maximum: 4, description: "How many (1)." },
      background: { type: "string", enum: ["transparent", "opaque", "auto"] },
      format: { type: "string", enum: ["png", "jpeg", "webp"] },
    },
    required: ["prompt"],
  },
  model: "gpt-image-1",
  models: /^(gpt-image|dall-e)/,
  price: "about $0.04 an image at medium quality (gpt-image-1)",
  estimate: (i, m) => Math.min(Math.max(Number(i.n) || 1, 1), 4) * priceFor(IMAGE_EACH, m, (p) => p.high)[oneOf(i.quality, ["low", "medium", "high", "auto"], "auto")],
  async run(c, i, { model, files }) {
    const n = Math.min(Math.max(Number(i.n) || 1, 1), 4);
    const dalle = model.startsWith("dall-e");
    const fmt = oneOf(i.format, ["png", "jpeg", "webp"], "png");
    const prompt = need(i.prompt, "prompt");
    const extra = dalle ? { response_format: "b64_json" } : { output_format: fmt, ...(i.background ? { background: oneOf(i.background, ["transparent", "opaque", "auto"], "auto") } : {}) };
    const common = { model, prompt, n, ...(i.size ? { size: oneOf(i.size, SIZES, "auto") } : {}), ...(i.quality && !dalle ? { quality: oneOf(i.quality, ["low", "medium", "high", "auto"], "auto") } : {}), ...extra };
    let r: { data?: { b64_json?: string }[]; usage?: Usage };
    if (files.images?.length) {
      const form = new FormData();
      for (const [k, v] of Object.entries(common)) form.append(k, String(v));
      for (const f of files.images) form.append(dalle ? "image" : "image[]", new Blob([new Uint8Array(f.data)], { type: f.type }), f.name);
      if (files.mask?.[0]) form.append("mask", new Blob([new Uint8Array(files.mask[0].data)], { type: "image/png" }), files.mask[0].name);
      r = await askJson(`${BASE()}/v1/images/edits`, { method: "POST", headers: auth(c.key), body: form }, opts(c.key, 300e3));
    } else r = await askJson(`${BASE()}/v1/images/generations`, jsonBody(common, auth(c.key)), opts(c.key, 300e3));
    const type = dalle ? "image/png" : `image/${fmt}`;
    const out = (r.data || []).filter((d) => d.b64_json).map((d, k) => ({ name: `image-${k + 1}.${extOf(type)}`, type, data: Buffer.from(d.b64_json, "base64") }));
    if (!out.length) throw Object.assign(new Error("OpenAI made no image."), { status: 502 });
    const usd = r.usage?.output_tokens ? tokenUsd(IMAGE, model, r.usage.input_tokens || 0, r.usage.output_tokens) : out.length * priceFor(IMAGE_EACH, model, (p) => p.high)[oneOf(i.quality, ["low", "medium", "high", "auto"], "auto")];
    return { files: out, usd, model, ...(r.usage ? { tokens: { in: r.usage.input_tokens || 0, out: r.usage.output_tokens || 0 } } : {}) };
  },
};

const speech: ApiDef = {
  name: "Speech",
  about: "Text read aloud, in one of OpenAI's voices.",
  gives: "MP3, WAV, Opus, AAC or FLAC audio",
  input: {
    type: "object",
    properties: {
      text: { type: "string", description: "What to say, up to 4,096 characters." },
      voice: { type: "string", description: "alloy (the default), ash, ballad, coral, echo, fable, nova, onyx, sage, shimmer, verse." },
      format: { type: "string", enum: ["mp3", "wav", "opus", "aac", "flac"] },
      instructions: { type: "string", description: "How to say it (gpt-4o-mini-tts): tone, pace, accent." },
    },
    required: ["text"],
  },
  model: "gpt-4o-mini-tts",
  models: /tts/,
  price: "about $0.015 a minute of speech",
  estimate: (i, m) => (str(i.text).length * priceFor(SPEECH_PER_M_CHARS, m, (p) => p)) / 1e6,
  async run(c, i, { model }) {
    const said = need(i.text, "text").slice(0, 4096);
    const fmt = oneOf(i.format, ["mp3", "wav", "opus", "aac", "flac"], "mp3");
    const r = await ask(`${BASE()}/v1/audio/speech`, jsonBody({ model, input: said, voice: str(i.voice, 40) || "alloy", response_format: fmt, ...(i.instructions && !model.startsWith("tts-1") ? { instructions: str(i.instructions, 2000) } : {}) }, auth(c.key)), opts(c.key, 300e3));
    const data = Buffer.from(await r.arrayBuffer());
    const type = { mp3: "audio/mpeg", wav: "audio/wav", opus: "audio/opus", aac: "audio/aac", flac: "audio/flac" }[fmt];
    return { files: [{ name: `speech.${fmt}`, type, data }], usd: (said.length * priceFor(SPEECH_PER_M_CHARS, model, (p) => p)) / 1e6, model };
  },
};

const transcribe: ApiDef = {
  name: "Transcription",
  about: "Speech to text, from an audio file of up to 25 MB.",
  gives: "text",
  files: { audio: { max: 25e6, types: /^(audio\/|video\/(mp4|webm|mpeg))/ } },
  input: {
    type: "object",
    properties: {
      audio: { type: "string", description: "Path of the audio: MP3, MP4, M4A, WAV, WebM, OGG, FLAC; up to 25 MB." },
      language: { type: "string", description: "Its language, as ISO-639-1 (en, pt), if you know it." },
      prompt: { type: "string", description: "Words or names it may hear, to spell them right." },
    },
    required: ["audio"],
  },
  model: "gpt-4o-mini-transcribe",
  models: /(whisper|transcribe)/,
  price: "about $0.003 a minute (gpt-4o-mini-transcribe)",
  // A minute a megabyte, at the dearest.
  estimate: () => 0.006 * 5,
  async run(c, i, { model, files }) {
    const f = files.audio?.[0];
    if (!f) throw Object.assign(new Error("audio is required: a path."), { status: 400 });
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(f.data)], { type: f.type }), f.name);
    form.append("model", model);
    form.append("response_format", model.startsWith("whisper") ? "verbose_json" : "json");
    if (i.language) form.append("language", str(i.language, 10));
    if (i.prompt) form.append("prompt", str(i.prompt, 2000));
    const r = await askJson<{ text?: string; duration?: number; usage?: { type?: string; input_tokens?: number; output_tokens?: number; seconds?: number } }>(`${BASE()}/v1/audio/transcriptions`, { method: "POST", headers: auth(c.key), body: form }, opts(c.key, 600e3));
    const secs = r.usage?.seconds ?? r.duration ?? null;
    const usd = r.usage?.input_tokens != null ? tokenUsd(TRANSCRIBE, model, r.usage.input_tokens, r.usage.output_tokens || 0) : ((secs ?? f.data.length / 16000) / 60) * priceFor(PER_MINUTE, model, (p) => p);
    return { text: r.text || "", usd, model, ...(secs != null ? { seconds: secs } : {}) };
  },
};

const embed: ApiDef = {
  name: "Embeddings",
  about: "Vectors for texts, to compare or search them; saved as a JSON file.",
  gives: "a JSON file of vectors",
  input: {
    type: "object",
    properties: {
      texts: { type: "array", items: { type: "string" }, description: "The texts, up to 2,048." },
      dimensions: { type: "integer", description: "Fewer dimensions than the model's own (text-embedding-3)." },
    },
    required: ["texts"],
  },
  model: "text-embedding-3-small",
  models: /embedding/,
  price: "$0.02 a million tokens (text-embedding-3-small)",
  estimate: (i, m) => (tokensIn(i.texts) * priceFor(EMBED, m, (p) => p)) / 1e6,
  async run(c, i, { model }) {
    const texts = (Array.isArray(i.texts) ? i.texts : [i.texts]).map((t) => str(t, 30000)).filter(Boolean).slice(0, 2048);
    if (!texts.length) throw Object.assign(new Error("texts is required: a list of texts."), { status: 400 });
    const r = await askJson<{ data?: { embedding: number[]; index: number }[]; usage?: { prompt_tokens?: number } }>(`${BASE()}/v1/embeddings`, jsonBody({ model, input: texts, ...(i.dimensions ? { dimensions: Number(i.dimensions) } : {}) }, auth(c.key)), opts(c.key));
    const vectors = (r.data || []).sort((a, b) => a.index - b.index).map((d) => d.embedding);
    const body = Buffer.from(JSON.stringify({ model, dimensions: vectors[0]?.length || 0, vectors }));
    const tin = r.usage?.prompt_tokens || 0;
    return { text: `${vectors.length} vectors of ${vectors[0]?.length || 0} dimensions.`, files: [{ name: "embeddings.json", type: "application/json", data: body }], usd: (tin * priceFor(EMBED, model, (p) => p)) / 1e6, model, tokens: { in: tin, out: 0 } };
  },
};

const moderate: ApiDef = {
  name: "Moderation",
  about: "Whether text or images are harmful, by category, with scores. Free.",
  gives: "JSON: flagged, its categories and scores",
  files: { images: { many: true, max: 20e6, types: /^image\/(png|jpeg|webp|gif)$/ } },
  input: {
    type: "object",
    properties: {
      text: { type: "string", description: "Text to check." },
      images: { type: "array", items: { type: "string" }, description: "Paths of images to check." },
    },
  },
  model: "omni-moderation-latest",
  models: /moderation/,
  price: "free",
  estimate: () => 0,
  async run(c, i, { model, files }) {
    const input = [...(i.text ? [{ type: "text", text: str(i.text, 100000) }] : []), ...(files.images || []).map((f) => ({ type: "image_url", image_url: { url: dataUrl(f) } }))];
    if (!input.length) throw Object.assign(new Error("Give text or images to check."), { status: 400 });
    const r = await askJson<{ model?: string; results?: { flagged: boolean; categories: Record<string, boolean>; category_scores: Record<string, number> }[] }>(`${BASE()}/v1/moderations`, jsonBody({ model, input }, auth(c.key)), opts(c.key));
    const x = r.results?.[0];
    return { json: { flagged: !!x?.flagged, flagged_categories: Object.keys(x?.categories || {}).filter((k) => x.categories[k]), scores: x?.category_scores || {} }, usd: 0, model: r.model || model };
  },
};

const decide: ApiDef = {
  name: "Decide",
  about: "Yes/no, choice and score questions about some content, each answered with its probabilities.",
  gives: "JSON: each answer with its probabilities",
  try: true,
  input: DECIDE_INPUT,
  model: "gpt-4.1-mini",
  models: /^(gpt-|o\d)(?!.*(image|audio|realtime|tts|transcribe|embedding|moderation|search))/,
  price: "per token: gpt-4.1-mini $0.40 a million in",
  estimate: (i, m) => textUsd(m, tokensIn(i.about) + tokensIn(i.questions) + 200, 200),
  async run(c, i, { model }) {
    const req = i as unknown as DecideRequest;
    const go = async (stated: boolean) => {
      const plan = decidePlan(req.about, req.questions, stated);
      const r = await askJson<{ model?: string; usage?: Usage }>(
        `${BASE()}/v1/responses`,
        jsonBody({ model, instructions: plan.system, input: plan.prompt, text: { format: { type: "json_schema", name: "answers", schema: plan.schema, strict: true } }, ...(stated ? {} : { include: ["message.output_text.logprobs"], top_logprobs: 10 }), ...(reasoning(model) ? { reasoning: { effort: "low" } } : { temperature: 0 }) }, auth(c.key)),
        opts(c.key),
      );
      const out = outputOf(r as Parameters<typeof outputOf>[0]);
      let got: Record<string, unknown>;
      try {
        got = JSON.parse(out.text);
      } catch {
        throw Object.assign(new Error(`OpenAI's answer wasn't JSON: ${out.text.slice(0, 200)}`), { status: 502 });
      }
      const tin = r.usage?.input_tokens || 0;
      const tout = r.usage?.output_tokens || 0;
      const d = decided(plan, req.questions, got, out.steps, r.model || model);
      return { json: d, usd: textUsd(model, tin, tout), model: d.model, tokens: { in: tin, out: tout } };
    };
    if (reasoning(model)) return go(true);
    try {
      return await go(false);
    } catch (e) {
      if (refusesLogprobs(e)) return go(true);
      throw e;
    }
  },
};

export const APIS: Record<string, ApiDef> = { text, image, speech, transcribe, embed, moderate, decide };
export const FIELDS = apiFields(APIS);

// The models the key can use, by id.
export async function models(key: string): Promise<string[]> {
  const r = await askJson<{ data?: { id: string }[] }>(`${BASE()}/v1/models`, { headers: auth(key) }, opts(key, 20e3));
  return (r.data || []).map((m) => m.id).sort();
}
export async function check(key: string, _c?: ConnectorConf): Promise<string> {
  const list = await models(key);
  return `A key that can use ${list.length} model${list.length === 1 ? "" : "s"}`;
}
