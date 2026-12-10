// API connectors (design/api-connectors.md): an OpenAI, Gemini or Jev connector offers APIs (text, images, speech,
// decisions…), each switched Off, On or Ask first on the Connectors page. agentbook-server makes each call with the
// connector's key, which never leaves it; agents call them with ab_api, and agentbook's own features with
// connectors.decide(). What the server, agentbook-cli and the page share: the switches as a connector's settings,
// what a call gives back, and the questions a decide API answers.

// An API's switch, kept in its connector's settings as `api_<id>`; its model as `model_<id>` ("" for the kind's
// default). Each connector's day limit in dollars (`day_limit`), and the workspaces whose threads can't use it
// (`leave_out`: their ids or names, comma-separated).
export type ApiSwitch = "off" | "on" | "ask";
export const SWITCHES: ApiSwitch[] = ["off", "on", "ask"];
export const switchKey = (api: string) => `api_${api}`;
export const modelKey = (api: string) => `model_${api}`;
export const DAY_LIMIT = "5";
export const switchOf = (settings: Record<string, string> | null | undefined, api: string): ApiSwitch => {
  const v = settings?.[switchKey(api)];
  return v === "on" || v === "ask" ? v : "off";
};
export const dayLimitOf = (settings: Record<string, string> | null | undefined): number => {
  const n = Number(settings?.day_limit);
  return Number.isFinite(n) && n >= 0 ? n : Number(DAY_LIMIT);
};
export const leftOut = (settings: Record<string, string> | null | undefined): string[] =>
  String(settings?.leave_out || "")
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean);

// A JSON Schema, as an API's input is described to agents.
export type JsonSchema = { [k: string]: unknown };

// An API as the page shows it on a connector's card (kinds()'s `apis`): what it does, what it gives back, whether it
// takes long, the input fields that take a file, its default model, and its price in words.
export interface ApiInfo {
  id: string;
  name: string;
  about: string;
  gives: string;
  long?: boolean;
  files?: string[];
  model: string;
  price: string;
  // It starts at Ask first when it's turned on (video: one clip can cost dollars).
  ask_first?: boolean;
  // The page can try it with a prompt.
  try?: boolean;
}
// An API as an agent lists it (ab_api list): its full name ("openai.image"), its connector, its switch, its model,
// and what it takes.
export interface ApiListed {
  api: string;
  connector: string;
  name: string;
  about: string;
  gives: string;
  switch: "on" | "ask";
  model: string;
  models?: string[];
  input: JsonSchema;
  files?: string[];
  long?: boolean;
  price: string;
}

// A file an API gave back, kept on the server as an upload (its id), for agentbook-cli to fetch and save.
export interface ApiFileOut {
  id: string;
  name: string;
  size: number;
  sha: string;
  type: string;
}
// A file an agent gives an API (an image to edit, audio to transcribe): agentbook-cli reads it from the path the
// agent named and sends its bytes.
export interface ApiFileIn {
  name: string;
  type: string;
  data: string; // base64
}
// What a call gives back: text or JSON (up to TEXT_MAX characters inline), files, how much it used and cost, and
// the call's id in the log. A long one gives a job instead; one that asks first, a question to put on Needs you.
export interface ApiReply {
  call?: string;
  api: string;
  model?: string;
  text?: string;
  json?: unknown;
  files?: ApiFileOut[];
  usd?: number;
  ms?: number;
  spent_today?: number;
  day_limit?: number;
  job?: ApiJob;
  ask?: { title: string; detail: string; preview: string; key: string; usd: number };
  notes?: string[];
}
export const TEXT_MAX = 20000;
// A long call (video), as it goes: the server asks the provider until it's done, and keeps it a day.
export interface ApiJob {
  id: string;
  api: string;
  state: "running" | "done" | "failed";
  started: string;
  ended?: string | null;
  progress?: number | null;
  error?: string | null;
  reply?: ApiReply | null;
}
/* ---------- decide: narrow questions with probabilities ---------- */

// The questions a decide API answers, in Jev's shape (the others are made to answer it): yes or no, one of some
// options (by name, with what each means), or a score on levels (described in order, the first the lowest).
export type Question = { type: "yes_no"; ask: string; yes?: string; no?: string } | { type: "choice"; ask: string; options: Record<string, string> } | { type: "score"; ask: string; levels: string[] };
export interface DecideRequest {
  // What the questions are about: text, or JSON.
  about: unknown;
  questions: Record<string, Question>;
  model?: string;
}
// Each answer with its probabilities: yes_no's `p` is that it's yes; choice's, each option's; score's, each level's
// (`value`: the most likely level, from 0, and `expected`: the levels weighed by them).
export type Answer = { type: "yes_no"; yes: boolean; p: number } | { type: "choice"; pick: string; p: Record<string, number> } | { type: "score"; value: number; expected: number; p: number[] };
// Where the probabilities came from: Jev's own ("native"), a language model's token probabilities ("logprobs"), or
// what it said it was sure of ("stated": yes / unsure / no, sure / unsure). A caller keeps its thresholds per `how`.
export type DecideHow = "native" | "logprobs" | "stated";
export interface Decision {
  answers: Record<string, Answer>;
  how: DecideHow;
  model: string;
}
// A question checked as an agent or a feature sends it: null when it's whole, else what's wrong.
export function questionError(name: string, q: unknown): string | null {
  const x = q as Partial<Question> & { options?: unknown; levels?: unknown };
  if (!x || typeof x !== "object") return `${name}: a question is an object`;
  if (typeof x.ask !== "string" || !x.ask.trim()) return `${name}: ask is the question, in words`;
  if (x.type === "yes_no") return null;
  if (x.type === "choice") {
    const n = x.options && typeof x.options === "object" ? Object.keys(x.options).length : 0;
    return n >= 2 && n <= 26 ? null : `${name}: a choice has 2 to 26 options, by name`;
  }
  if (x.type === "score") return Array.isArray(x.levels) && x.levels.length >= 2 && x.levels.length <= 10 && x.levels.every((l) => typeof l === "string") ? null : `${name}: a score has 2 to 10 levels, described in order`;
  return `${name}: type is yes_no, choice or score`;
}
export const DECIDE_INPUT: JsonSchema = {
  type: "object",
  properties: {
    about: { description: "What the questions are about: text, or JSON." },
    questions: {
      type: "object",
      description: "By a name of yours: { type: 'yes_no', ask, yes?, no? } | { type: 'choice', ask, options: { name: what it means } } | { type: 'score', ask, levels: [lowest … highest] }",
      additionalProperties: { type: "object" },
    },
  },
  required: ["about", "questions"],
};
// What a language model stated, as probabilities: sure yes 0.95, unsure 0.5, sure no 0.05; a pick it's sure of 0.9
// (unsure 0.6), the rest shared.
export const STATED = { yes: 0.95, unsure: 0.5, no: 0.05, sure: 0.9, unsure_pick: 0.6 };
export function statedChoice(options: string[], pick: string, sure: boolean): Record<string, number> {
  const top = sure ? STATED.sure : STATED.unsure_pick;
  const rest = options.length > 1 ? (1 - top) / (options.length - 1) : 0;
  return Object.fromEntries(options.map((o) => [o, o === pick ? top : rest]));
}
// Probabilities over labels from a step's top tokens (`top`: token → log probability): each label's share of those
// that are it (a token matches a label when, without quotes and spaces, it's the label or its start). Null when
// none are.
export function labelProbs(top: { token: string; logprob: number }[], labels: string[]): Record<string, number> | null {
  const sums: Record<string, number> = Object.fromEntries(labels.map((l) => [l, 0]));
  let any = false;
  for (const t of top) {
    const tok = t.token.replace(/["\s]/g, "").toLowerCase();
    if (!tok) continue;
    const hit = labels.filter((l) => l.toLowerCase() === tok);
    const pre = hit.length ? hit : labels.filter((l) => l.toLowerCase().startsWith(tok));
    if (pre.length !== 1) continue;
    sums[pre[0]] += Math.exp(t.logprob);
    any = true;
  }
  const total = Object.values(sums).reduce((a, b) => a + b, 0);
  return any && total > 0 ? Object.fromEntries(labels.map((l) => [l, sums[l] / total])) : null;
}
// The step whose token starts a JSON field's value, in a model's answer told token by token: each step's token, and
// its top alternatives. `text` is the tokens joined.
export function valueStep(tokens: string[], field: string): number {
  const text = tokens.join("");
  const at = text.indexOf(`"${field}"`);
  if (at < 0) return -1;
  const colon = text.indexOf(":", at + field.length + 2);
  if (colon < 0) return -1;
  let v = colon + 1;
  while (v < text.length && /[\s"]/.test(text[v])) v++;
  let pos = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (pos + tokens[i].length > v) return i;
    pos += tokens[i].length;
  }
  return -1;
}
