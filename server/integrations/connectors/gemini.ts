// Gemini as an API connector (design/api-connectors.md): Google's Gemini API with an AI Studio key. Text through
// generateContent (images, audio, PDFs and video in; a JSON schema; Google Search grounding), images (Gemini's image
// models, and Imagen), speech, embeddings, video (Veo, a long job), and decide (a strict JSON schema, with
// probabilities from log probabilities: Gemini 2.5 gives them, Gemini 3 doesn't, so it states its answers).
//
// Prices are list prices, approximate; Google's bill is what counts. A model the tables don't know is priced as the
// most expensive one they do.
//
// AGENTBOOK_GEMINI_URL: a stand-in for generativelanguage.googleapis.com (test/fake-apis.ts).

import { DECIDE_INPUT } from "../../../plugin/shared/apis.ts";
import type { DecideRequest } from "../../../plugin/shared/apis.ts";
import type { ConnectorConf } from "../connectors.ts";
import { apiFields, ask, askJson, decidePlan, decided, extOf, jsonBody, need, oneOf, priceFor, refusesLogprobs, str, tokenUsd, tokensIn, wav } from "./api-kit.ts";
import type { ApiDef, InFile, Step, TokenPrice } from "./api-kit.ts";

export const kind = "gemini";
export const name = "Gemini";
export const KEY = "API key";
export const ABOUT = "Google's Gemini API for your agents (ab_api): text, images, speech, embeddings, Veo video and decisions, each switched on here. A key from Google AI Studio. agentbook makes each call with it, and it never reaches an agent.";

const BASE = () => (process.env.AGENTBOOK_GEMINI_URL || "https://generativelanguage.googleapis.com").replace(/\/$/, "");
const auth = (key: string) => ({ "x-goog-api-key": key });
const opts = (key: string, timeout?: number) => ({ key, name: "Gemini", ...(timeout ? { timeout } : {}) });

const TEXT: Record<string, TokenPrice> = {
  "gemini-3-pro": { in: 2, out: 12 },
  "gemini-3-flash": { in: 0.5, out: 3 },
  "gemini-2.5-pro": { in: 1.25, out: 10 },
  "gemini-2.5-flash-lite": { in: 0.1, out: 0.4 },
  "gemini-2.5-flash": { in: 0.3, out: 2.5 },
  "gemini-2.0-flash-lite": { in: 0.075, out: 0.3 },
  "gemini-2.0-flash": { in: 0.1, out: 0.4 },
};
const GROUNDING = 0.035;
const IMAGE_EACH: Record<string, number> = { "gemini-3-pro-image": 0.134, "gemini-2.5-flash-image": 0.039, "imagen-4.0-ultra": 0.06, "imagen-4.0-fast": 0.02, "imagen-4.0": 0.04, "imagen-3": 0.03 };
const SPEECH: Record<string, TokenPrice> = { "gemini-2.5-pro-preview-tts": { in: 1, out: 20 }, "gemini-2.5-flash-preview-tts": { in: 0.5, out: 10 } };
const EMBED_PER_M = 0.15;
const VIDEO_PER_SECOND: Record<string, number> = { "veo-3.1-fast": 0.15, "veo-3.1": 0.4, "veo-3.0-fast": 0.15, "veo-3.0": 0.4, "veo-2.0": 0.35 };

type Part = { text?: string; inlineData?: { mimeType: string; data: string }; inline_data?: { mime_type: string; data: string }; thought?: boolean };
type Gen = {
  candidates?: { content?: { parts?: Part[] }; finishReason?: string; groundingMetadata?: unknown; logprobsResult?: { chosenCandidates?: { token: string; logProbability: number }[]; topCandidates?: { candidates?: { token: string; logProbability: number }[] }[] } }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  modelVersion?: string;
  promptFeedback?: { blockReason?: string };
};
const inline = (f: InFile) => ({ inline_data: { mime_type: f.type, data: f.data.toString("base64") } });
const generate = (c: ConnectorConf, model: string, body: unknown, timeout = 300e3) => askJson<Gen>(`${BASE()}/v1beta/models/${encodeURIComponent(model)}:generateContent`, jsonBody(body, auth(c.key)), opts(c.key, timeout));
const partsOf = (r: Gen) => r.candidates?.[0]?.content?.parts || [];
const textOf = (r: Gen) =>
  partsOf(r)
    .filter((p) => p.text && !p.thought)
    .map((p) => p.text)
    .join("");
const blobsOf = (r: Gen) => partsOf(r).map((p) => (p.inlineData ? { type: p.inlineData.mimeType, data: p.inlineData.data } : p.inline_data ? { type: p.inline_data.mime_type, data: p.inline_data.data } : null)).filter(Boolean);
const tokensOf = (r: Gen) => ({ in: r.usageMetadata?.promptTokenCount || 0, out: (r.usageMetadata?.candidatesTokenCount || 0) + (r.usageMetadata?.thoughtsTokenCount || 0) });
// Nothing came back: why, when Google says.
function empty(r: Gen, what: string): never {
  const why = r.promptFeedback?.blockReason || r.candidates?.[0]?.finishReason;
  throw Object.assign(new Error(`Gemini gave no ${what}${why ? ` (${why})` : ""}.`), { status: 502 });
}

const text: ApiDef = {
  name: "Text",
  about: "generateContent: a prompt, with images, audio, video or PDFs; JSON when you give a schema; Google Search grounding when asked.",
  gives: "text, or JSON with a schema",
  try: true,
  files: { files: { many: true, max: 20e6, types: /^(image\/|audio\/|video\/|application\/pdf$|text\/)/ } },
  input: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "What to ask." },
      system: { type: "string", description: "Instructions for the model." },
      files: { type: "array", items: { type: "string" }, description: "Paths of images, audio, video or PDFs to read (20 MB in all)." },
      schema: { type: "object", description: "A JSON Schema: the answer is JSON that fits it." },
      web_search: { type: "boolean", description: "Ground it in Google Search ($0.035 a prompt)." },
      max_tokens: { type: "integer", description: "The most tokens it may write." },
    },
    required: ["prompt"],
  },
  model: "gemini-2.5-flash",
  models: /^gemini-(?!.*(image|tts|embedding|live|native-audio))/,
  price: "per token: gemini-2.5-flash $0.30 / $2.50 a million in / out",
  estimate: (i, m) => tokenUsd(TEXT, m, tokensIn(i.prompt) + tokensIn(i.system) + 1000, Number(i.max_tokens) || 2000),
  async run(c, i, { model, files }) {
    const schema = i.schema && typeof i.schema === "object" ? i.schema : null;
    const r = await generate(c, model, {
      contents: [{ role: "user", parts: [{ text: need(i.prompt, "prompt") }, ...(files.files || []).map(inline)] }],
      ...(i.system ? { systemInstruction: { parts: [{ text: str(i.system) }] } } : {}),
      ...(i.web_search ? { tools: [{ google_search: {} }] } : {}),
      generationConfig: { ...(schema ? { responseMimeType: "application/json", responseJsonSchema: schema } : {}), ...(i.max_tokens ? { maxOutputTokens: Number(i.max_tokens) } : {}) },
    });
    const said = textOf(r);
    if (!said && !partsOf(r).length) empty(r, "answer");
    const t = tokensOf(r);
    let json: unknown;
    if (schema) {
      try {
        json = JSON.parse(said);
      } catch {}
    }
    return { ...(json !== undefined ? { json } : { text: said }), usd: tokenUsd(TEXT, model, t.in, t.out) + (r.candidates?.[0]?.groundingMetadata ? GROUNDING : 0), model: r.modelVersion || model, tokens: t };
  },
};

const RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"] as const;
const image: ApiDef = {
  name: "Images",
  about: "Make or edit images: Gemini's image models (from a prompt and images you give it), or Imagen.",
  gives: "PNG files",
  try: true,
  files: { images: { many: true, max: 20e6, types: /^image\/(png|jpeg|webp)$/ } },
  input: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "What to make, or how to change the images." },
      images: { type: "array", items: { type: "string" }, description: "Paths of images to edit or work from (Gemini's image models)." },
      aspect_ratio: { type: "string", enum: [...RATIOS] },
      n: { type: "integer", minimum: 1, maximum: 4, description: "How many (Imagen only; 1)." },
    },
    required: ["prompt"],
  },
  model: "gemini-2.5-flash-image",
  models: /(image|imagen)/,
  price: "about $0.04 an image (gemini-2.5-flash-image)",
  estimate: (i, m) => (m.startsWith("imagen") ? Math.min(Math.max(Number(i.n) || 1, 1), 4) : 1) * priceFor(IMAGE_EACH, m, (p) => p),
  async run(c, i, { model, files }) {
    const prompt = need(i.prompt, "prompt");
    const ratio = i.aspect_ratio ? oneOf(i.aspect_ratio, RATIOS, "1:1") : null;
    const each = priceFor(IMAGE_EACH, model, (p) => p);
    if (model.startsWith("imagen")) {
      const n = Math.min(Math.max(Number(i.n) || 1, 1), 4);
      const r = await askJson<{ predictions?: { bytesBase64Encoded?: string; mimeType?: string }[] }>(`${BASE()}/v1beta/models/${encodeURIComponent(model)}:predict`, jsonBody({ instances: [{ prompt }], parameters: { sampleCount: n, ...(ratio ? { aspectRatio: ratio } : {}) } }, auth(c.key)), opts(c.key, 300e3));
      const out = (r.predictions || []).filter((p) => p.bytesBase64Encoded).map((p, k) => ({ name: `image-${k + 1}.${extOf(p.mimeType || "image/png")}`, type: p.mimeType || "image/png", data: Buffer.from(p.bytesBase64Encoded, "base64") }));
      if (!out.length) throw Object.assign(new Error("Imagen made no image (its safety filter may have stopped it)."), { status: 502 });
      return { files: out, usd: out.length * each, model };
    }
    const r = await generate(c, model, { contents: [{ role: "user", parts: [{ text: prompt }, ...(files.images || []).map(inline)] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"], ...(ratio ? { imageConfig: { aspectRatio: ratio } } : {}) } });
    const out = blobsOf(r)
      .filter((b) => b.type.startsWith("image/"))
      .map((b, k) => ({ name: `image-${k + 1}.${extOf(b.type)}`, type: b.type, data: Buffer.from(b.data, "base64") }));
    if (!out.length) empty(r, "image");
    const said = textOf(r);
    return { files: out, ...(said ? { text: said } : {}), usd: out.length * each, model: r.modelVersion || model, tokens: tokensOf(r) };
  },
};

const speech: ApiDef = {
  name: "Speech",
  about: "Text read aloud by Gemini's speech models, in one of its voices, as you describe.",
  gives: "WAV audio",
  input: {
    type: "object",
    properties: {
      text: { type: "string", description: "What to say." },
      voice: { type: "string", description: "Kore (the default), Puck, Charon, Fenrir, Aoede, Leda, Orus, Zephyr, and others." },
      instructions: { type: "string", description: "How to say it, e.g. 'Say cheerfully'." },
    },
    required: ["text"],
  },
  model: "gemini-2.5-flash-preview-tts",
  models: /tts/,
  price: "per token: $0.50 in, $10 a million audio tokens out (flash)",
  estimate: (i, m) => tokenUsd(SPEECH, m, tokensIn(i.text), tokensIn(i.text) * 8),
  async run(c, i, { model }) {
    const said = need(i.text, "text");
    const r = await generate(c, model, { contents: [{ role: "user", parts: [{ text: i.instructions ? `${str(i.instructions, 500)}: ${said}` : said }] }], generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: str(i.voice, 40) || "Kore" } } } } });
    const b = blobsOf(r).find((x) => x.type.startsWith("audio/"));
    if (!b) empty(r, "audio");
    const rate = Number(/rate=(\d+)/.exec(b.type)?.[1]) || 24000;
    const pcm = Buffer.from(b.data, "base64");
    const data = /wav/.test(b.type) ? pcm : wav(pcm, rate);
    const t = tokensOf(r);
    return { files: [{ name: "speech.wav", type: "audio/wav", data }], usd: tokenUsd(SPEECH, model, t.in, t.out), model: r.modelVersion || model, tokens: t, seconds: Math.round(pcm.length / (rate * 2)) };
  },
};

const embed: ApiDef = {
  name: "Embeddings",
  about: "Vectors for texts, to compare or search them; saved as a JSON file.",
  gives: "a JSON file of vectors",
  input: {
    type: "object",
    properties: {
      texts: { type: "array", items: { type: "string" }, description: "The texts, up to 100." },
      dimensions: { type: "integer", description: "Fewer dimensions than the model's own (768, 1536 or 3072 for gemini-embedding-001)." },
    },
    required: ["texts"],
  },
  model: "gemini-embedding-001",
  models: /embedding/,
  price: "$0.15 a million tokens",
  estimate: (i) => (tokensIn(i.texts) * EMBED_PER_M) / 1e6,
  async run(c, i, { model }) {
    const texts = (Array.isArray(i.texts) ? i.texts : [i.texts]).map((t) => str(t, 30000)).filter(Boolean).slice(0, 100);
    if (!texts.length) throw Object.assign(new Error("texts is required: a list of texts."), { status: 400 });
    const dims = i.dimensions ? Number(i.dimensions) : null;
    const r = await askJson<{ embeddings?: { values: number[] }[] }>(`${BASE()}/v1beta/models/${encodeURIComponent(model)}:batchEmbedContents`, jsonBody({ requests: texts.map((t) => ({ model: `models/${model}`, content: { parts: [{ text: t }] }, ...(dims ? { outputDimensionality: dims } : {}) })) }, auth(c.key)), opts(c.key));
    const vectors = (r.embeddings || []).map((e) => e.values);
    const tin = tokensIn(texts.join(""));
    return { text: `${vectors.length} vectors of ${vectors[0]?.length || 0} dimensions.`, files: [{ name: "embeddings.json", type: "application/json", data: Buffer.from(JSON.stringify({ model, dimensions: vectors[0]?.length || 0, vectors })) }], usd: (tin * EMBED_PER_M) / 1e6, model, tokens: { in: tin, out: 0 } };
  },
};

const video: ApiDef = {
  name: "Video",
  about: "Veo: a short clip from a prompt, or from an image as its first frame. It takes minutes: the call answers with a job, and the clip comes to the thread when it's done.",
  gives: "an MP4 file",
  long: true,
  ask_first: true,
  files: { image: { max: 20e6, types: /^image\/(png|jpeg)$/ } },
  input: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "What happens in it, and how it looks and sounds." },
      image: { type: "string", description: "Path of an image to start from (PNG or JPEG)." },
      aspect_ratio: { type: "string", enum: ["16:9", "9:16"] },
      seconds: { type: "integer", enum: [4, 6, 8], description: "How long (8; Veo 3.1 takes 4 and 6 too)." },
      negative_prompt: { type: "string", description: "What not to show." },
    },
    required: ["prompt"],
  },
  model: "veo-3.0-fast-generate-001",
  models: /^veo/,
  price: "per second of video: $0.15 (fast) to $0.40",
  estimate: (i, m) => (Number(i.seconds) || 8) * priceFor(VIDEO_PER_SECOND, m, (p) => p),
  async run(c, i, { model, files }) {
    const f = files.image?.[0];
    const secs = [4, 6, 8].includes(Number(i.seconds)) ? Number(i.seconds) : null;
    const r = await askJson<{ name?: string }>(
      `${BASE()}/v1beta/models/${encodeURIComponent(model)}:predictLongRunning`,
      jsonBody({ instances: [{ prompt: need(i.prompt, "prompt"), ...(f ? { image: { bytesBase64Encoded: f.data.toString("base64"), mimeType: f.type } } : {}) }], parameters: { ...(i.aspect_ratio ? { aspectRatio: oneOf(i.aspect_ratio, ["16:9", "9:16"], "16:9") } : {}), ...(secs ? { durationSeconds: secs } : {}), ...(i.negative_prompt ? { negativePrompt: str(i.negative_prompt, 2000) } : {}) } }, auth(c.key)),
      opts(c.key),
    );
    if (!r.name) throw Object.assign(new Error("Gemini didn't start the video."), { status: 502 });
    return { job: { id: r.name, every_ms: Number(process.env.AGENTBOOK_API_POLL_MS || 10000) }, usd: (secs || 8) * priceFor(VIDEO_PER_SECOND, model, (p) => p), model, seconds: secs || 8 };
  },
  async poll(c, job, { model }) {
    const r = await askJson<{ done?: boolean; error?: { message?: string }; response?: { generateVideoResponse?: { generatedSamples?: { video?: { uri?: string } }[]; raiMediaFilteredReasons?: string[] } } }>(`${BASE()}/v1beta/${job.replace(/^\/+/, "")}`, { headers: auth(c.key) }, opts(c.key, 30e3));
    if (!r.done) return { done: false };
    if (r.error) return { done: true, error: `Veo couldn't make it: ${r.error.message || "no reason given"}` };
    const v = r.response?.generateVideoResponse;
    const uri = v?.generatedSamples?.[0]?.video?.uri;
    if (!uri) return { done: true, error: `Veo made no video${v?.raiMediaFilteredReasons?.length ? `: ${v.raiMediaFilteredReasons.join("; ")}` : ""}.` };
    // The key goes only to Google's own address (or its stand-in), never to one a response names elsewhere.
    const same = new URL(uri, BASE()).origin === new URL(BASE()).origin;
    const got = await ask(new URL(uri, BASE()).href, { headers: same ? auth(c.key) : {} }, opts(c.key, 300e3));
    return { done: true, out: { files: [{ name: "video.mp4", type: "video/mp4", data: Buffer.from(await got.arrayBuffer()) }], usd: 0, model } };
  },
};

const decide: ApiDef = {
  name: "Decide",
  about: "Yes/no, choice and score questions about some content, each answered with its probabilities.",
  gives: "JSON: each answer with its probabilities",
  try: true,
  input: DECIDE_INPUT,
  model: "gemini-2.5-flash",
  models: /^gemini-(?!.*(image|tts|embedding|live|native-audio))/,
  price: "per token: gemini-2.5-flash $0.30 a million in",
  estimate: (i, m) => tokenUsd(TEXT, m, tokensIn(i.about) + tokensIn(i.questions) + 200, 200),
  async run(c, i, { model }) {
    const req = i as unknown as DecideRequest;
    const go = async (stated: boolean) => {
      const plan = decidePlan(req.about, req.questions, stated);
      const r = await generate(c, model, {
        systemInstruction: { parts: [{ text: plan.system }] },
        contents: [{ role: "user", parts: [{ text: plan.prompt }] }],
        generationConfig: { responseMimeType: "application/json", responseJsonSchema: plan.schema, temperature: 0, ...(stated ? {} : { responseLogprobs: true, logprobs: 10 }), ...(/flash/.test(model) && !/^gemini-3/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}) },
      });
      const said = textOf(r);
      let got: Record<string, unknown>;
      try {
        got = JSON.parse(said);
      } catch {
        throw Object.assign(new Error(`Gemini's answer wasn't JSON: ${said.slice(0, 200)}`), { status: 502 });
      }
      const lp = r.candidates?.[0]?.logprobsResult;
      const steps: Step[] | null = lp?.chosenCandidates?.length ? lp.chosenCandidates.map((s, k) => ({ token: s.token, top: (lp.topCandidates?.[k]?.candidates || []).map((t) => ({ token: t.token, logprob: t.logProbability })) })) : null;
      const t = tokensOf(r);
      const d = decided(plan, req.questions, got, steps, r.modelVersion || model);
      return { json: d, usd: tokenUsd(TEXT, model, t.in, t.out), model: d.model, tokens: t };
    };
    if (/^gemini-3/.test(model)) return go(true);
    try {
      return await go(false);
    } catch (e) {
      if (refusesLogprobs(e)) return go(true);
      throw e;
    }
  },
};

export const APIS: Record<string, ApiDef> = { text, image, speech, embed, video, decide };
export const FIELDS = apiFields(APIS);

export async function models(key: string): Promise<string[]> {
  const r = await askJson<{ models?: { name: string }[] }>(`${BASE()}/v1beta/models?pageSize=1000`, { headers: auth(key) }, opts(key, 20e3));
  return (r.models || []).map((m) => m.name.replace(/^models\//, "")).sort();
}
export async function check(key: string, _c?: ConnectorConf): Promise<string> {
  const list = await models(key);
  return `A key that can use ${list.length} model${list.length === 1 ? "" : "s"}`;
}
