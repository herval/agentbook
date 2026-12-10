// Jev (TypeSafe's System One) as an API connector (design/api-connectors.md): a decision model, which answers narrow
// questions about some state with probabilities of its own (docs.typesafe.ai/api/system-one.md). decide asks noul
// (yes/no), choice and score questions; locate asks a box question, where something is in an image (Jev 1.14).
//
// $0.042 a million input tokens; its output is free. AGENTBOOK_JEV_URL: a stand-in for api.typesafe.ai.

import crypto from "node:crypto";
import { DECIDE_INPUT } from "../../../plugin/shared/apis.ts";
import type { Answer, DecideRequest, Question } from "../../../plugin/shared/apis.ts";
import type { ConnectorConf } from "../connectors.ts";
import { apiFields, askJson, jsonBody, need, tokensIn } from "./api-kit.ts";
import type { ApiDef } from "./api-kit.ts";

export const kind = "jev";
export const name = "Jev";
export const KEY = "API key";
export const ABOUT = "TypeSafe's Jev, a decision model: yes/no, choice and score questions about some content, answered with probabilities, and where something is in an image. For your agents (ab_api) and agentbook's own checks. agentbook makes each call with your key, which never reaches an agent.";

const BASE = () => (process.env.AGENTBOOK_JEV_URL || "https://api.typesafe.ai").replace(/\/$/, "");
const auth = (key: string) => ({ authorization: `Bearer ${key}` });
const opts = (key: string, timeout?: number) => ({ key, name: "Jev", ...(timeout ? { timeout } : {}) });
const PER_M = 0.042;
// Long context (past 64k tokens a request, 32k a question): up to 262k, when it's needed.
const LONG = 60000;

// A question in Jev's words.
function jevQuestion(q: Question) {
  if (q.type === "yes_no") return { type: "noul", instructions: q.ask, ...(q.yes || q.no ? { criteria: { true: q.yes || null, false: q.no || null } } : {}) };
  if (q.type === "choice") return { type: "choice", instructions: q.ask, criteria: q.options };
  return { type: "score", instructions: q.ask, criteria: q.levels };
}
type JevAnswer = { type: string; noul?: number; choice?: string; probabilities?: Record<string, number> | number[]; score?: number; box?: { top: number; bottom: number; left: number; right: number }; confidence?: number | null };
// Jev's answer in agentbook's: noul is the probability of yes; a score's probabilities are keyed by level, from "0".
function answerOf(q: Question, a: JevAnswer): Answer {
  if (q.type === "yes_no") return { type: "yes_no", yes: (a.noul ?? 0) >= 0.5, p: a.noul ?? 0 };
  if (q.type === "choice") {
    const p = (a.probabilities && !Array.isArray(a.probabilities) ? a.probabilities : {}) as Record<string, number>;
    return { type: "choice", pick: a.choice || Object.keys(q.options)[0], p };
  }
  const raw = a.probabilities;
  const p = q.levels.map((_, i) => (Array.isArray(raw) ? raw[i] : raw?.[String(i)]) ?? 0);
  return { type: "score", value: p.indexOf(Math.max(...p)), expected: a.score ?? p.reduce((s, x, i) => s + x * i, 0), p };
}

const decide: ApiDef = {
  name: "Decide",
  about: "Yes/no, choice and score questions about some content, each answered with probabilities of Jev's own.",
  gives: "JSON: each answer with its probabilities",
  try: true,
  input: DECIDE_INPUT,
  model: "jev-latest",
  models: /^jev/,
  price: "$0.042 a million input tokens; output free",
  estimate: (i) => ((tokensIn(i.about) + tokensIn(i.questions)) * PER_M) / 1e6,
  async run(c, i, { model }) {
    const req = i as unknown as DecideRequest;
    const questions = Object.fromEntries(Object.entries(req.questions).map(([k, q]) => [k, jevQuestion(q)]));
    const long = tokensIn(req.about) > LONG ? { "TypeSafe-Danger-Zone-Long-Context": "true" } : {};
    const r = await askJson<{ model?: string; answers?: Record<string, JevAnswer>; usage?: { input_tokens?: number; output_tokens?: number } }>(`${BASE()}/v1/systemone`, jsonBody({ model, state: req.about, questions }, { ...auth(c.key), ...long }), opts(c.key));
    const answers = Object.fromEntries(Object.entries(req.questions).map(([k, q]) => [k, answerOf(q, r.answers?.[k] || { type: "?" })]));
    const tin = r.usage?.input_tokens || 0;
    return { json: { answers, how: "native", model: r.model || model }, usd: (tin * PER_M) / 1e6, model: r.model || model, tokens: { in: tin, out: r.usage?.output_tokens || 0 } };
  },
};

const locate: ApiDef = {
  name: "Locate",
  about: "Where something is in an image: a box, as fractions of its height and width from the top left (Jev 1.14).",
  gives: "JSON: the box and how sure it is",
  files: { image: { max: 20e6, types: /^image\/(png|jpeg)$/ } },
  input: {
    type: "object",
    properties: {
      image: { type: "string", description: "Path of the image (PNG or JPEG)." },
      ask: { type: "string", description: "What to find, e.g. 'the submit button'." },
    },
    required: ["image", "ask"],
  },
  model: "jev-latest",
  models: /^jev/,
  price: "$0.042 a million input tokens",
  estimate: () => 0.001,
  async run(c, i, { model, files }) {
    const f = files.image?.[0];
    if (!f) throw Object.assign(new Error("image is required: a path."), { status: 400 });
    const ph = crypto.randomUUID();
    const r = await askJson<{ model?: string; answers?: Record<string, JevAnswer>; usage?: { input_tokens?: number } }>(
      `${BASE()}/v1/systemone`,
      jsonBody({ model, state: ph, assets: { [ph]: { type: "image", format: f.type === "image/png" ? "png" : "jpeg", data_base64: f.data.toString("base64") } }, questions: { where: { type: "box", instructions: need(i.ask, "ask") } } }, { ...auth(c.key), "TypeSafe-Danger-Zone-Images": "true" }),
      opts(c.key),
    );
    const a = r.answers?.where;
    const tin = r.usage?.input_tokens || 0;
    return { json: { box: a?.box || null, confidence: a?.confidence ?? null }, usd: (tin * PER_M) / 1e6, model: r.model || model, tokens: { in: tin, out: 0 } };
  },
};

export const APIS: Record<string, ApiDef> = { decide, locate };
export const FIELDS = apiFields(APIS);

export async function models(key: string): Promise<string[]> {
  const r = await askJson<{ data?: ({ id?: string; name?: string } | string)[]; models?: ({ id?: string; name?: string } | string)[] } | ({ id?: string; name?: string } | string)[]>(`${BASE()}/v1/models`, { headers: auth(key) }, opts(key, 20e3));
  const list = Array.isArray(r) ? r : r.data || r.models || [];
  return list
    .map((m) => (typeof m === "string" ? m : m.id || m.name || ""))
    .filter(Boolean)
    .sort();
}
export async function check(key: string, _c?: ConnectorConf): Promise<string> {
  // /v1/models may answer without a key: a tiny question tells whether the key is good.
  const r = await askJson<{ model?: string; usage?: { input_tokens?: number } }>(`${BASE()}/v1/systemone`, jsonBody({ model: "jev-latest", state: "agentbook checking its key", questions: { ok: { type: "noul", instructions: "This is a test." } } }, auth(key)), opts(key, 30e3));
  return `A key that asks ${r.model || "Jev"}`;
}
