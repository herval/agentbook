// What the API connectors (openai.ts, gemini.ts, jev.ts) share: an API's definition (APIS, in each kind's file),
// asking a provider with its key masked out of whatever it says back, prices from a table, and the decide API made of
// a language model: questions asked as a strict JSON schema, with probabilities from its token log probabilities
// when it gives them, else from what it states (design/api-connectors.md).

import { STATED, labelProbs, statedChoice, valueStep } from "../../../plugin/shared/apis.ts";
import type { Answer, DecideHow, Decision, JsonSchema, Question } from "../../../plugin/shared/apis.ts";
import type { ConnectorConf } from "../connectors.ts";

// A file given to an API: its name, its type, its bytes.
export interface InFile {
  name: string;
  type: string;
  data: Buffer;
}
// What a call made: text or JSON, files, what it cost, and the model that answered. A long one: the provider's job,
// and how often to ask after it.
export interface ApiOut {
  text?: string;
  json?: unknown;
  files?: InFile[];
  usd: number;
  model: string;
  tokens?: { in: number; out: number };
  seconds?: number;
  job?: { id: string; every_ms: number };
  notes?: string[];
}
// A long call asked after: done (with what it made) or not yet (how far along), or failed.
export interface ApiPoll {
  done: boolean;
  progress?: number | null;
  out?: ApiOut;
  error?: string;
}
export interface ApiCtx {
  model: string;
  // The files the agent named, by the input field that takes them.
  files: Record<string, InFile[]>;
}
// An API a kind offers: what it is (for the page and ab_api list), its input (a JSON Schema), the fields that take
// files (with the most bytes and the types each takes), its default model and which of the provider's models fit it,
// its price in words and in dollars before it's asked (`estimate`, for Ask first), and making the call.
export interface ApiDef {
  name: string;
  about: string;
  gives: string;
  long?: boolean;
  ask_first?: boolean;
  try?: boolean;
  files?: Record<string, { many?: boolean; max: number; types: RegExp }>;
  input: JsonSchema;
  model: string;
  models?: RegExp;
  price: string;
  estimate(input: Record<string, unknown>, model: string): number;
  run(c: ConnectorConf, input: Record<string, unknown>, ctx: ApiCtx): Promise<ApiOut>;
  poll?(c: ConnectorConf, job: string, ctx: ApiCtx): Promise<ApiPoll>;
}

/* ---------- asking a provider ---------- */

// A provider's own error, with the key (and anything shaped like one) masked.
export const masked = (text: string, key?: string) => {
  let t = String(text || "");
  if (key && key.length >= 8) t = t.split(key).join("…");
  return t.replace(/\b(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,})/g, "…");
};
export interface AskOpts {
  key: string;
  name: string;
  timeout?: number;
}
// Ask a provider: its answer (a Response, ok), or an Error saying what it said, with its status, the key masked.
export async function ask(url: string, init: RequestInit, { key, name, timeout = 120e3 }: AskOpts): Promise<Response> {
  let r: Response;
  try {
    r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
  } catch (e) {
    const why = e.name === "TimeoutError" ? `didn't answer in ${Math.round(timeout / 1000)} s` : `couldn't be reached (${masked(e.message, key)})`;
    throw Object.assign(new Error(`${name} ${why}.`), { status: 502 });
  }
  if (r.ok) return r;
  const body = await r.text().catch(() => "");
  let said = body;
  try {
    const j = JSON.parse(body);
    const d = j.error?.message || j.error || j.detail || j.message;
    said = typeof d === "string" ? d : Array.isArray(d) ? d.map((x) => [x.loc?.join?.("."), x.msg].filter(Boolean).join(": ")).join("; ") : JSON.stringify(d ?? j);
  } catch {}
  const what = r.status === 401 || r.status === 403 ? "turned the key down" : r.status === 429 ? "says it's asked too often, or the account is out of credit" : `answered HTTP ${r.status}`;
  throw Object.assign(new Error(`${name} ${what}: ${masked(said, key).slice(0, 500) || r.statusText}`), { status: r.status === 429 ? 429 : r.status >= 500 ? 502 : 400, provider: r.status });
}
export async function askJson<T = Record<string, unknown>>(url: string, init: RequestInit, opts: AskOpts): Promise<T> {
  const r = await ask(url, init, opts);
  return (await r.json()) as T;
}
export const jsonBody = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({ method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

/* ---------- prices ---------- */

// The entry of a price table for a model: the longest name it starts with, else the most expensive (`cost` says
// which that is), so a model the table doesn't know never costs less than it might.
export function priceFor<T>(table: Record<string, T>, model: string, cost: (p: T) => number): T {
  const hit = Object.keys(table)
    .filter((k) => model.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  if (hit) return table[hit];
  return Object.values(table).sort((a, b) => cost(b) - cost(a))[0];
}
// Tokens priced per million, in and out.
export type TokenPrice = { in: number; out: number };
export const tokenUsd = (table: Record<string, TokenPrice>, model: string, tin: number, tout: number) => {
  const p = priceFor(table, model, (x) => x.in + x.out);
  return (tin * p.in + tout * p.out) / 1e6;
};
// About how many tokens some text is, before it's sent.
export const tokensIn = (v: unknown) => Math.ceil((typeof v === "string" ? v : JSON.stringify(v ?? "")).length / 4);

/* ---------- inputs ---------- */

export const str = (v: unknown, max = 100000) => (typeof v === "string" ? v.slice(0, max) : v == null ? "" : String(v).slice(0, max));
export const need = (v: unknown, what: string) => {
  if (typeof v !== "string" || !v.trim()) throw Object.assign(new Error(`${what} is required.`), { status: 400 });
  return v;
};
export const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
export const extOf = (type: string) => ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/ogg": "ogg", "audio/opus": "opus", "audio/aac": "aac", "audio/flac": "flac", "video/mp4": "mp4", "application/json": "json" })[type] || "bin";
// PCM audio (Gemini's speech: 16-bit, mono) as a WAV file.
export function wav(pcm: Buffer, rate = 24000): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

/* ---------- decide, made of a language model ---------- */

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
// Each question's labels, as the model answers it: yes / no, a letter per option, a digit per level. Stated: yes /
// unsure / no, and a pick with sure / unsure.
export interface DecidePlan {
  prompt: string;
  system: string;
  schema: JsonSchema;
  labels: Record<string, string[]>;
  stated: boolean;
}
export function decidePlan(about: unknown, questions: Record<string, Question>, stated: boolean): DecidePlan {
  const props: Record<string, JsonSchema> = {};
  const labels: Record<string, string[]> = {};
  const lines: string[] = [];
  for (const [name, q] of Object.entries(questions)) {
    if (q.type === "yes_no") {
      labels[name] = ["yes", "no"];
      props[name] = { type: "string", enum: stated ? ["yes", "unsure", "no"] : ["yes", "no"] };
      lines.push(`${name}: ${q.ask}${q.yes ? `\n  yes means: ${q.yes}` : ""}${q.no ? `\n  no means: ${q.no}` : ""}${stated ? "\n  Answer yes, no, or unsure when you can't tell." : "\n  Answer yes or no."}`);
      continue;
    }
    const opts = q.type === "choice" ? Object.entries(q.options) : q.levels.map((l, i) => [String(i), l] as [string, string]);
    const ls = q.type === "choice" ? opts.map((_, i) => LETTERS[i]) : opts.map((_, i) => String(i));
    labels[name] = ls;
    const pick = { type: "string", enum: ls };
    props[name] = stated ? { type: "object", properties: { pick, sure: { type: "string", enum: ["sure", "unsure"] } }, required: ["pick", "sure"], additionalProperties: false } : pick;
    const list = opts.map(([o, d], i) => `  ${ls[i]}: ${q.type === "choice" ? `${o}${d ? ` (${d})` : ""}` : d}`).join("\n");
    lines.push(`${name}: ${q.ask}\n${q.type === "score" ? "  Levels, lowest first:\n" : ""}${list}\n  Answer with the ${q.type === "choice" ? "letter" : "level's number"}${stated ? ", and whether you're sure" : ""}.`);
  }
  const schema = { type: "object", properties: props, required: Object.keys(props), additionalProperties: false };
  const text = typeof about === "string" ? about : JSON.stringify(about, null, 1);
  return {
    system: "You answer questions about some content, each with one of the labels it allows, as JSON with one field per question. Judge only from the content.",
    prompt: `Questions:\n\n${lines.join("\n\n")}\n\nThe content:\n\n${text}`,
    schema,
    labels,
    stated,
  };
}
// A step of a model's answer: its token, and its top alternatives with their log probabilities.
export interface Step {
  token: string;
  top: { token: string; logprob: number }[];
}
// The answers a model gave as JSON (`got`), with their probabilities from its steps when it gave them.
export function decided(plan: DecidePlan, questions: Record<string, Question>, got: Record<string, unknown>, steps: Step[] | null, model: string): Decision {
  const tokens = steps?.map((s) => s.token) || [];
  let how: DecideHow = plan.stated ? "stated" : "logprobs";
  const answers: Record<string, Answer> = {};
  for (const [name, q] of Object.entries(questions)) {
    const ls = plan.labels[name];
    const raw = got[name];
    const label = String((raw && typeof raw === "object" ? (raw as { pick?: unknown }).pick : raw) ?? "");
    const sure = !(raw && typeof raw === "object" && (raw as { sure?: unknown }).sure === "unsure");
    let probs: Record<string, number> | null = null;
    if (!plan.stated && steps) {
      const i = valueStep(tokens, name);
      probs = i >= 0 ? labelProbs(steps[i].top.length ? steps[i].top : [{ token: steps[i].token, logprob: 0 }], ls) : null;
    }
    if (!probs) {
      if (!plan.stated) how = "stated";
      probs = q.type === "yes_no" ? { yes: label === "yes" ? STATED.yes : label === "no" ? STATED.no : STATED.unsure, no: 0 } : statedChoice(ls, ls.includes(label) ? label : ls[0], sure);
      if (q.type === "yes_no") probs.no = 1 - probs.yes;
    }
    if (q.type === "yes_no") answers[name] = { type: "yes_no", yes: probs.yes >= 0.5, p: round(probs.yes) };
    else if (q.type === "choice") {
      const names = Object.keys(q.options);
      const p = Object.fromEntries(names.map((o, i) => [o, round(probs[ls[i]] || 0)]));
      answers[name] = { type: "choice", pick: names.reduce((a, b) => (p[b] > p[a] ? b : a), names[0]), p };
    } else {
      const p = ls.map((l) => round(probs[l] || 0));
      answers[name] = { type: "score", value: p.indexOf(Math.max(...p)), expected: round(p.reduce((s, x, i) => s + x * i, 0)), p };
    }
  }
  return { answers, how, model };
}
const round = (x: number) => Math.round(x * 1e4) / 1e4;
// A provider turning down log probabilities (a reasoning model, Gemini 3): asked again, to state its answers.
export const refusesLogprobs = (e: { message?: string; provider?: number }) => e.provider === 400 && /logprob/i.test(e.message || "");

/* ---------- a kind's settings ---------- */

// The settings an API connector keeps (connectors.ts's FIELDS): each API's switch and model, its day limit in
// dollars, and the workspaces left out.
export function apiFields(apis: Record<string, ApiDef>): Record<string, { of?: string[]; default: string; label?: string }> {
  const f: Record<string, { of?: string[]; default: string; label?: string }> = {};
  for (const [id, a] of Object.entries(apis)) {
    f[`api_${id}`] = { of: ["off", "on", "ask"], default: "off", label: a.name };
    f[`model_${id}`] = { default: "", label: `${a.name}: model` };
  }
  f.day_limit = { default: "5", label: "Day limit ($)" };
  f.leave_out = { default: "", label: "Workspaces left out" };
  return f;
}
