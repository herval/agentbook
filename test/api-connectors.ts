// API connectors (design/api-connectors.md): OpenAI, Gemini and Jev connected with a key, each API switched Off, On
// or Ask first, and agents calling them through agentbook-cli (ab_api's routes), against stand-ins for the three
// (test/fake-apis.ts). The key stays on the server; files come back into the agent's folder and onto its thread;
// the day limit, a workspace left out, and Ask first hold; decide answers with probabilities, natively or from log
// probabilities or stated; a long call (Veo) is a job.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decidePlan, decided, priceFor, masked } from "../server/integrations/connectors/api-kit.ts";
import { labelProbs, valueStep, questionError, statedChoice } from "../plugin/shared/apis.ts";
import type { Question } from "../plugin/shared/apis.ts";
import { PNG, MP4, startApis } from "./fake-apis.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-apis-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(4900);
const URL = `http://127.0.0.1:${PORT}`;
const project = path.join(HOME, "dev", "site");
fs.mkdirSync(project, { recursive: true });
execFileSync("git", ["init", "-q"], { cwd: project });
execFileSync("git", ["remote", "add", "origin", "https://github.com/acme/site.git"], { cwd: project });
fs.writeFileSync(path.join(project, "photo.png"), PNG);
fs.writeFileSync(path.join(project, "talk.mp3"), Buffer.from("ID3-fake-audio"));

let failures = 0;
const check = (cond: unknown, label: string, more = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${more}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { text };
  }
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], raw: text, ...data };
}
const as = (cookie: string) => ({ cookie, get: (p: string) => req("GET", p, { cookie }), post: (p: string, body?: unknown) => req("POST", p, { cookie, body: body || {} }) });
const agent = (proc: string) => ({ get: (p: string) => req("GET", `/api/procs/${proc}${p}`), post: (p: string, body?: unknown) => req("POST", `/api/procs/${proc}${p}`, { body }) });
const b64 = (buf: Buffer) => buf.toString("base64");

// ---------- the parts that need no server ----------
{
  const qs: Record<string, Question> = { done: { type: "yes_no", ask: "Is it done?" }, mood: { type: "choice", ask: "Which mood?", options: { calm: "quiet", tense: "" } }, size: { type: "score", ask: "How big?", levels: ["small", "medium", "large"] } };
  const plan = decidePlan("The build passed.", qs, false);
  check(JSON.stringify(plan.labels) === JSON.stringify({ done: ["yes", "no"], mood: ["A", "B"], size: ["0", "1", "2"] }) && (plan.schema.required as string[]).length === 3 && /A: calm \(quiet\)/.test(plan.prompt) && /Levels, lowest first/.test(plan.prompt), "a decide plan asks yes/no, a letter per option and a digit per level, as a strict schema");
  const tokens = ["{", '"done":"', "yes", '"', ',"mood":"', "B", '"', ',"size":"', "2", '"', "}"];
  check(valueStep(tokens, "done") === 2 && valueStep(tokens, "mood") === 5 && valueStep(tokens, "size") === 8 && valueStep(tokens, "nope") === -1, "a field's value is found among the answer's tokens");
  const steps = tokens.map((t) => ({ token: t, top: t === "yes" ? [{ token: "yes", logprob: Math.log(0.7) }, { token: "no", logprob: Math.log(0.3) }] : t === "B" ? [{ token: "B", logprob: Math.log(0.6) }, { token: "A", logprob: Math.log(0.4) }] : t === "2" ? [{ token: "2", logprob: Math.log(0.5) }, { token: "1", logprob: Math.log(0.5) }] : [{ token: t, logprob: 0 }] }));
  const d = decided(plan, qs, { done: "yes", mood: "B", size: "2" }, steps, "gpt-4.1-mini");
  check(d.how === "logprobs" && d.answers.done.type === "yes_no" && Math.abs((d.answers.done as { p: number }).p - 0.7) < 1e-3 && (d.answers.mood as { pick: string }).pick === "tense" && Math.abs((d.answers.size as { expected: number }).expected - 1.5) < 1e-3, "log probabilities become each answer's probabilities: yes at 0.7, the picked option by name, a score's expected level", JSON.stringify(d));
  const stated = decided(decidePlan("x", qs, true), qs, { done: "unsure", mood: { pick: "A", sure: "unsure" }, size: { pick: "0", sure: "sure" } }, null, "o3");
  check(stated.how === "stated" && (stated.answers.done as { p: number }).p === 0.5 && (stated.answers.mood as { p: Record<string, number> }).p.calm === 0.6 && (stated.answers.size as { p: number[] }).p[0] === 0.9, "what a model states becomes probabilities: unsure 0.5, an unsure pick 0.6, a sure one 0.9");
  check(labelProbs([{ token: ' "ye', logprob: Math.log(0.5) }, { token: "no", logprob: Math.log(0.5) }], ["yes", "no"])?.yes === 0.5 && labelProbs([{ token: "maybe", logprob: 0 }], ["yes", "no"]) === null, "a token that starts a label counts for it; none that match say nothing");
  check(questionError("q", { type: "choice", ask: "?", options: { a: "" } }) && questionError("q", { type: "score", ask: "?", levels: ["a", "b"] }) === null && questionError("q", { type: "maybe", ask: "?" }), "questions are checked: a choice needs two options, a score two levels, a type it knows");
  check(statedChoice(["a", "b", "c"], "b", true).b === 0.9 && Math.abs(statedChoice(["a", "b", "c"], "b", true).a - 0.05) < 1e-9, "a stated pick shares what's left among the others");
  const table = { "gpt-4.1-mini": { in: 0.4, out: 1.6 }, "gpt-4.1": { in: 2, out: 8 }, "gpt-5-pro": { in: 15, out: 120 } };
  check(priceFor(table, "gpt-4.1-mini-2025", (p) => p.in + p.out).in === 0.4 && priceFor(table, "gpt-4.1", (p) => p.in + p.out).in === 2 && priceFor(table, "brand-new-model", (p) => p.in + p.out).in === 15, "a model is priced by the longest name it starts with, and one the table doesn't know as the dearest");
  check(masked("Incorrect API key provided: sk-abc123456789xyz.", "sk-abc123456789xyz") === "Incorrect API key provided: ….", "a key in a provider's error is masked");
}

// ---------- the server ----------
const fake = await startApis();
const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), AGENTBOOK_CLAUDE_ROUTINES: "0", AGENTBOOK_OPENAI_URL: `${fake.url}/openai`, AGENTBOOK_GEMINI_URL: `${fake.url}/gemini`, AGENTBOOK_JEV_URL: `${fake.url}/jev`, AGENTBOOK_API_WAIT_MS: "300", AGENTBOOK_API_POLL_MS: "150", AGENTBOOK_CONNECTOR_TICK_MS: "60000" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR"]) delete env[k];
let server;
async function start() {
  server = spawnAgentbook({ env, stdio: ["ignore", "ignore", "pipe"] });
  server.stderr.on("data", (d) => process.env.DEBUG && process.stderr.write(d));
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(URL + "/api/health")).ok) return;
    } catch {}
    await sleep(100);
  }
}
async function stop() {
  const gone = new Promise((r) => server.once("exit", r));
  server.kill("SIGTERM");
  await gone;
}
const everything: string[] = [];
const seen = (r: Json) => {
  everything.push(r.raw || JSON.stringify(r));
  return r;
};

await start();
try {
  const oscar = as((await req("POST", "/api/auth/test-person", { body: { username: "oscar" } })).cookie);
  await req("POST", "/api/hello", { body: { proc: "box-1", label: "heron", agent: "Claude", session_id: "sess-a", cwd: project, root: project } });
  const claude = agent("box-1");

  const none = seen(await claude.get("/apis"));
  check(none.status === 200 && Array.isArray(none.apis) && !none.apis.length, "with no connector, an agent hears there's no API to call", JSON.stringify(none));

  // Connecting OpenAI: the key is tried, a wrong one turned down with the key masked, and every API starts Off.
  const kinds = (await oscar.get("/api/connectors")).kinds || [];
  const k = kinds.find((x) => x.kind === "openai");
  check(k?.apis?.some((a) => a.id === "image" && a.files.includes("images")) && k.fields?.api_image?.of?.includes("ask") && kinds.find((x) => x.kind === "gemini")?.apis?.some((a) => a.id === "video" && a.long && a.ask_first) && kinds.find((x) => x.kind === "jev")?.apis?.map((a) => a.id).join() === "decide,locate", "OpenAI, Gemini and Jev are kinds with APIs: their switches are settings, video is long and asks first, Jev decides and locates");
  const wrong = seen(await oscar.post("/api/connectors", { kind: "openai", api_key: "sk-wrong-key-0123456789" }));
  check(wrong.status === 400 && /turned the key down/.test(wrong.error || "") && !wrong.error.includes("sk-wrong-key-0123456789"), "a wrong key is turned down, with the key masked in what OpenAI said", wrong.error);
  const saved = seen(await oscar.post("/api/connectors", { kind: "openai", api_key: fake.openaiKey }));
  check(saved.status === 200 && saved.connector?.id === "openai" && /can use 7 models/.test(saved.connector.who || "") && saved.connector.apis && saved.connector.settings?.api_text === "off" && saved.connector.settings?.day_limit === "5", "a good key is kept: who it is, every API Off, a $5 day limit", JSON.stringify(saved.connector));
  const modelCalls = () => fake.calls.filter((c) => c.path === "/openai/v1/models").length;
  const listing = modelCalls();
  check(!(seen(await claude.get("/apis")).apis || []).length, "connected but switched off, it offers agents nothing");
  // That list asked OpenAI for the key's models in the background (the model picker's, apis.ts list): counted once
  // it's in, or it lands after `before` and looks like the key checked again.
  for (let i = 0; i < 100 && modelCalls() === listing; i++) await sleep(20);
  const before = modelCalls();
  await oscar.post("/api/connectors", { id: "openai", settings: { api_text: "on", api_image: "on", api_speech: "on", api_transcribe: "on", api_embed: "on", api_decide: "on", api_moderate: "ask" } });
  check(modelCalls() === before, "switching APIs doesn't ask OpenAI about the key again");
  const listed = seen(await claude.get("/apis"));
  const names = (listed.apis || []).map((a) => a.api);
  check(names.join() === "openai.text,openai.image,openai.speech,openai.transcribe,openai.embed,openai.moderate,openai.decide" && listed.apis.find((a) => a.api === "openai.moderate").switch === "ask" && listed.apis.find((a) => a.api === "openai.image").input?.properties?.prompt, "an agent lists the APIs switched on, with what each takes and which ask first", names.join());

  // Calls: text inline, an image saved into the agent's folder and shown on its thread.
  const t = seen(await claude.post("/apis/call", { api: "openai.text", input: { prompt: "hi there" }, dir: project, here: true }));
  const sent = fake.calls.filter((c) => c.path === "/openai/v1/responses").at(-1);
  check(t.status === 200 && t.text === "echo: hi there" && t.model === "gpt-5-mini" && t.usd > 0 && t.call && sent?.key === fake.openaiKey, "a text call answers inline, priced, made with the key on the server", JSON.stringify(t));
  const img = seen(await claude.post("/apis/call", { api: "openai.image", input: { prompt: "a heron", n: 2 }, dir: project, here: true }));
  const p0 = img.saved?.[0]?.path;
  check(img.status === 200 && img.saved?.length === 2 && p0?.startsWith(path.join(project, ".agentbook", "api")) && fs.readFileSync(p0).equals(PNG) && img.saved[1].path !== p0, "images are saved in .agentbook/api/ in the agent's folder, each under a name of its own", JSON.stringify(img.saved));
  check(/\.agentbook\/api\//.test(fs.readFileSync(path.join(project, ".git", "info", "exclude"), "utf8")), "and that folder is kept out of git");
  const onThread = (await stateOf(oscar.get)).sessions?.find((s) => s.label === "heron");
  check(img.saved[0].url?.startsWith("/api/files/") && (await fetch(URL + img.saved[0].url, { headers: { cookie: oscar.cookie } })).ok, "each is on the thread, where its person opens it", JSON.stringify(onThread?.files?.length));
  const named = seen(await claude.post("/apis/call", { api: "openai.image", input: { prompt: "a heron" }, save_to: "art/hero.png", dir: project, here: true }));
  check(named.saved?.[0]?.path === path.join(project, "art", "hero.png") && fs.existsSync(path.join(project, "art", "hero.png")), "save_to says where it goes");
  const imgCalls = fake.calls.filter((c) => c.path.startsWith("/openai/v1/images")).length;
  const escape = seen(await claude.post("/apis/call", { api: "openai.image", input: { prompt: "x" }, save_to: "../../outside.png", dir: project, here: true }));
  const gitIn = seen(await claude.post("/apis/call", { api: "openai.image", input: { prompt: "x" }, save_to: ".git/hooks/pre-commit", dir: project, here: true }));
  const farDir = seen(await claude.post("/apis/call", { api: "openai.image", input: { prompt: "x" }, save_to: "far.png", dir: HOME, here: true }));
  check(escape.status === 400 && /outside this thread's folder/.test(escape.error || "") && gitIn.status === 400 && fake.calls.filter((c) => c.path.startsWith("/openai/v1/images")).length === imgCalls + 1 && farDir.saved?.[0]?.path === path.join(project, "far.png") && !fs.existsSync(path.join(HOME, "far.png")), "a file goes only inside the thread's folder: save_to outside it or in .git is refused before anything's paid for", JSON.stringify([escape.error, gitIn.error, farDir.saved]));
  fs.mkdirSync(path.join(project, "linked"));
  fs.symlinkSync(HOME, path.join(project, "linked", "out"));
  const viaLink = seen(await claude.post("/apis/call", { api: "openai.image", input: { prompt: "x" }, save_to: "linked/out/sneaky.png", dir: project, here: true }));
  check(viaLink.status === 502 && !fs.existsSync(path.join(HOME, "sneaky.png")), "nor through a link out of it", JSON.stringify(viaLink).slice(0, 200));
  const edit = seen(await claude.post("/apis/call", { api: "openai.image", input: { prompt: "brighter", images: ["photo.png"] }, files: { images: [{ name: "photo.png", type: "image/png", data: b64(PNG) }] }, dir: project, here: true }));
  check(edit.status === 200 && fake.calls.some((c) => c.path === "/openai/v1/images/edits" && c.type.startsWith("multipart/")), "an image given is edited, sent as a file", JSON.stringify(edit).slice(0, 300));
  const wrongType = seen(await claude.post("/apis/call", { api: "openai.image", input: { prompt: "x", images: ["a.txt"] }, files: { images: [{ name: "a.txt", type: "text/plain", data: b64(Buffer.from("hi")) }] }, dir: project, here: true }));
  check(wrongType.status === 400 && /takes image/.test(wrongType.error || ""), "a file of a type the API doesn't read is refused", wrongType.error);
  const sp = seen(await claude.post("/apis/call", { api: "openai.speech", input: { text: "hello" }, dir: project, here: true }));
  const tr = seen(await claude.post("/apis/call", { api: "openai.transcribe", input: { audio: "talk.mp3" }, files: { audio: [{ name: "talk.mp3", type: "audio/mpeg", data: b64(Buffer.from("ID3-fake-audio")) }] }, dir: project, here: true }));
  const em = seen(await claude.post("/apis/call", { api: "openai.embed", input: { texts: ["a", "b", "c"] }, dir: project, here: true }));
  check(sp.saved?.[0]?.name.endsWith(".mp3") && tr.text === "hello from the fake" && Math.abs(tr.usd - 0.0006) < 1e-6 && em.text === "3 vectors of 8 dimensions." && JSON.parse(fs.readFileSync(em.saved[0].path, "utf8")).vectors.length === 3, "speech is saved as audio, a transcript priced by its minutes, embeddings saved as a file of vectors", JSON.stringify({ sp: sp.saved, tr: tr.usd, em: em.text }));
  const long = seen(await claude.post("/apis/call", { api: "openai.text", input: { prompt: "long" }, dir: project, here: true }));
  check(long.text?.length === 20000 && long.saved?.[0]?.name.endsWith("answer.txt") && fs.readFileSync(long.saved[0].path, "utf8").length === 25000 && /answer\.txt/.test(long.notes?.[0] || ""), "a text over 20,000 characters comes back cut, with all of it as a file");

  // decide: OpenAI's from log probabilities, a reasoning model's stated.
  const qs = { passed: { type: "yes_no", ask: "Did the build pass?" }, area: { type: "choice", ask: "Which area?", options: { web: "the page", server: "the server" } }, risk: { type: "score", ask: "How risky?", levels: ["low", "medium", "high"] } };
  const dec = seen(await claude.post("/apis/call", { api: "openai.decide", input: { about: "CI: all green on web.", questions: qs }, dir: project, here: true }));
  check(dec.json?.how === "logprobs" && dec.json.answers.passed.yes && Math.abs(dec.json.answers.passed.p - 0.8) < 1e-3 && dec.json.answers.area.pick === "web" && dec.json.answers.risk.value === 0 && dec.json.answers.risk.p.length === 3, "OpenAI decides with probabilities from its log probabilities", JSON.stringify(dec.json));
  const decR = seen(await claude.post("/apis/call", { api: "openai.decide", model: "gpt-5-mini", input: { about: "x", questions: { passed: qs.passed } }, dir: project, here: true }));
  check(decR.json?.how === "stated" && decR.json.answers.passed.p === 0.95, "a reasoning model states its answers, at 0.95 when it's sure", JSON.stringify(decR.json));
  const badQ = seen(await claude.post("/apis/call", { api: "openai.decide", input: { about: "x", questions: { q: { type: "choice", ask: "?", options: { only: "" } } } } }));
  check(badQ.status === 400 && /2 to 26 options/.test(badQ.error || ""), "a question that isn't whole is refused before anything is sent");

  // Off, Ask first, the day limit, a workspace left out.
  await oscar.post("/api/connectors", { id: "openai", settings: { api_speech: "off" } });
  const off = seen(await claude.post("/apis/call", { api: "openai.speech", input: { text: "x" } }));
  check(off.status === 403 && /is off/.test(off.error || ""), "an API switched off is refused, with where to switch it on", off.error);
  const askIt = seen(await claude.post("/apis/call", { api: "openai.moderate", input: { text: "some text" }, dir: project, here: true }));
  const qid = askIt.asked?.question;
  const qs1 = (await stateOf(oscar.get)).questions || [];
  const q = qs1.find((x) => /Moderation API/.test(x.title || ""));
  check(qid && q?.kind === "approve" && /\$0/.test(q.detail || "") && !fake.calls.some((c) => c.path === "/openai/v1/moderations"), "Ask first puts the call on Needs you, with its cost, and makes no call", JSON.stringify(q));
  const early = seen(await claude.post("/apis/call", { api: "openai.moderate", input: { text: "some text" }, approved: qid }));
  check(early.status === 409 && /isn't answered yet/.test(early.error || ""), "before it's answered, approved does nothing");
  const answered = await oscar.post(`/api/questions/${q.id}/answer`, { value: "Run it" });
  let other: Json = {};
  for (let i = 0; i < 50; i++) {
    other = seen(await claude.post("/apis/call", { api: "openai.moderate", input: { text: "other text" }, approved: qid }));
    if (!(other.status === 409 && /isn't answered/.test(other.error || ""))) break;
    await sleep(100);
  }
  check(answered.status === 200 && other.status === 200 && other.asked && !fake.calls.some((c) => c.path === "/openai/v1/moderations"), "a yes is for the call it was asked about: another input asks again", `${answered.status} ${JSON.stringify(other).slice(0, 200)}`);
  const yes = seen(await claude.post("/apis/call", { api: "openai.moderate", input: { text: "some text" }, approved: qid, dir: project, here: true }));
  check(yes.status === 200 && yes.json?.flagged && yes.json.flagged_categories.join() === "violence", "once it's yes, that call is made", JSON.stringify(yes).slice(0, 300));
  const again = seen(await claude.post("/apis/call", { api: "openai.moderate", input: { text: "some text" }, approved: qid }));
  check(again.status === 409 && /for one call/.test(again.error || ""), "and the yes is spent");
  await oscar.post("/api/connectors", { id: "openai", settings: { day_limit: "0.0001" } });
  const over = seen(await claude.post("/apis/call", { api: "openai.text", input: { prompt: "hi" } }));
  check(over.status === 429 && /day limit/.test(over.error || "") && /raise the limit/.test(over.error), "past the day limit, calls are refused with why", over.error);
  await oscar.post("/api/connectors", { id: "openai", settings: { day_limit: "5" } });
  const ws = await oscar.post("/api/workspaces", { repo: "acme/site" });
  await oscar.post("/api/connectors", { id: "openai", settings: { leave_out: ws.workspace?.name || ws.name || "site" } });
  const out = seen(await claude.post("/apis/call", { api: "openai.text", input: { prompt: "hi" } }));
  check(out.status === 403 && /leaves the workspace/.test(out.error || "") && !(seen(await claude.get("/apis")).apis || []).length, "a workspace left out can't call it, and its agents don't see it", `${ws.status} ${JSON.stringify(ws).slice(0, 200)} ${out.status} ${out.error}`);
  await oscar.post("/api/connectors", { id: "openai", settings: { leave_out: "" } });

  // Gemini: text with Search grounding, an image, speech as WAV, decide with Gemini 3 stated, and Veo as a job.
  const g = seen(await oscar.post("/api/connectors", { kind: "gemini", api_key: fake.geminiKey, settings: { api_text: "on", api_image: "on", api_speech: "on", api_decide: "on", api_video: "on", api_embed: "on" } }));
  check(g.status === 200 && /can use 7 models/.test(g.connector?.who || ""), "Gemini connects with an AI Studio key", JSON.stringify(g).slice(0, 300));
  const gt = seen(await claude.post("/apis/call", { api: "gemini.text", input: { prompt: "what's new", web_search: true, files: ["photo.png"] }, files: { files: [{ name: "photo.png", type: "image/png", data: b64(PNG) }] }, dir: project, here: true }));
  check(gt.text === "gemini says: what's new (1 file)" && gt.usd > 0.035, "Gemini reads the files given, grounded in Search at its price", JSON.stringify(gt));
  const gi = seen(await claude.post("/apis/call", { api: "gemini.image", input: { prompt: "a heron" }, dir: project, here: true }));
  const gs = seen(await claude.post("/apis/call", { api: "gemini.speech", input: { text: "hello" }, dir: project, here: true }));
  check(gi.saved?.[0]?.name.endsWith(".png") && gi.text === "Here it is." && gs.saved?.[0]?.name.endsWith(".wav") && fs.readFileSync(gs.saved[0].path).subarray(0, 4).toString() === "RIFF", "Gemini's image is saved, and its speech as a WAV file");
  const gd = seen(await claude.post("/apis/call", { api: "gemini.decide", input: { about: "x", questions: qs }, dir: project, here: true }));
  const gd3 = seen(await claude.post("/apis/call", { api: "gemini.decide", model: "gemini-3-pro-preview", input: { about: "x", questions: qs } }));
  check(gd.json?.how === "logprobs" && Math.abs(gd.json.answers.passed.p - 0.8) < 1e-3 && gd3.json?.how === "stated", "Gemini 2.5 decides from log probabilities; Gemini 3, which refuses them, states its answers", JSON.stringify([gd.json?.how, gd3.json?.how, gd3.error]));
  const v = seen(await claude.post("/apis/call", { api: "gemini.video", input: { prompt: "a heron takes off", seconds: 4 }, dir: project, here: true }));
  check(v.status === 200 && v.job?.state === "running" && v.usd === 0.6, "a Veo video is a job, priced as it starts", JSON.stringify(v));
  let jr: Json = {};
  for (let i = 0; i < 40; i++) {
    jr = seen(await claude.post("/apis/job", { job: v.job.id, wait: 2, dir: project, here: true }));
    if (jr.job?.state !== "running") break;
  }
  check(jr.job?.state === "done" && jr.saved?.[0]?.path && fs.readFileSync(jr.saved[0].path).equals(MP4) && fake.calls.filter((c) => c.path.startsWith("/gemini/v1beta/files/")).every((c) => c.key === fake.geminiKey), "the job ends with its video saved in the agent's folder, fetched with the key from Google's own address only", JSON.stringify(jr).slice(0, 400));
  await sleep(500);
  const heard = (await stateOf(oscar.get)).sessions?.find((s) => s.label === "heron");
  check(!!heard, "the thread is still there after a job ends");

  // Jev: native decisions, and where something is in an image.
  const j = seen(await oscar.post("/api/connectors", { kind: "jev", api_key: fake.jevKey, settings: { api_decide: "on", api_locate: "on" } }));
  check(j.status === 200 && /jev-1\.14\.0/.test(j.connector?.who || ""), "Jev connects, its key tried with a tiny question", JSON.stringify(j).slice(0, 200));
  const jd = seen(await claude.post("/apis/call", { api: "jev.decide", input: { about: { build: "green" }, questions: qs } }));
  const sentJ = fake.calls.filter((c) => c.path === "/jev/v1/systemone").at(-1)?.body as Json;
  check(jd.json?.how === "native" && jd.json.answers.passed.p === 0.83 && jd.json.answers.area.pick === "web" && jd.json.answers.risk.value === 2 && sentJ?.questions?.passed?.type === "noul" && Array.isArray(sentJ.questions.risk.criteria) && sentJ.state?.build === "green" && Math.abs(jd.usd - 1200 * 0.042e-6) < 1e-12, "Jev answers natively: noul, choice and score, priced by its input tokens", JSON.stringify(jd.json));
  const loc = seen(await claude.post("/apis/call", { api: "jev.locate", input: { image: "photo.png", ask: "the heron" }, files: { image: [{ name: "photo.png", type: "image/png", data: b64(PNG) }] } }));
  const sentL = fake.calls.filter((c) => c.path === "/jev/v1/systemone").at(-1)?.body as Json;
  const ph = sentL?.state;
  check(loc.json?.box?.right === 0.6 && sentL?.assets?.[ph]?.data_base64 === b64(PNG) && sentL.assets[ph].format === "png", "Jev locates in an image sent as an asset named in its state", JSON.stringify(loc));

  // The page: Try, the log, today's spending.
  const tried = seen(await oscar.post("/api/connectors/openai/try", { api: "image", input: { prompt: "a heron" } }));
  check(tried.status === 200 && tried.files?.[0]?.url && (await fetch(URL + tried.files[0].url, { headers: { cookie: oscar.cookie } })).ok, "Try on a card makes the call and links what it made");
  const tryAsk = seen(await oscar.post("/api/connectors/openai/try", { api: "moderate", input: { text: "x" } }));
  check(tryAsk.status === 200 && tryAsk.json?.flagged !== undefined && !tryAsk.ask, "its owner trying an Ask first API isn't asked");
  const logged = seen(await oscar.get("/api/connectors/openai/log"));
  const outcomes = new Set((logged.calls || []).map((c) => c.outcome));
  check(["ok", "asked", "refused", "error"].every((o) => outcomes.has(o) || o === "error") && logged.calls.some((c) => c.via === "page") && logged.calls.some((c) => c.result?.files?.length), "the log has each call: made, asked, refused, from an agent or the page, with what came back", JSON.stringify([...outcomes]));
  const usage = (await oscar.get("/api/connectors")).api_usage || [];
  const ou = usage.find((x) => x.id === "openai");
  check(ou?.spent > 0 && ou.limit === 5 && ou.apis?.image?.n >= 4, "today's spending and calls show per connector and API", JSON.stringify(ou));
  const models = seen(await oscar.get("/api/connectors/openai/models?api=image"));
  check(models.models?.join() === "gpt-image-1", "an API's model picker lists the key's models that fit it", JSON.stringify(models));
  const alice = as((await req("POST", "/api/auth/test-person", { body: { username: "alice" } })).cookie);
  check((await alice.get("/api/connectors/openai/log")).calls?.length === 0 && (await alice.post("/api/connectors/openai/try", { api: "text", input: { prompt: "x" } })).status === 404, "someone else sees no log and can't try another person's connector");

  // A flow pins a connector by id. Losing the connector can never silently
  // send the same data to a different provider, or select the No branch.
  const local = seen(await oscar.get("/api/pipelines?flows")).machines[0];
  check(local.deciders.some((c) => c.id === "jev"), "the flow editor lists enabled Decide connectors");
  const draft = { name: "Billing", start: "first", steps: [
    { id: "first", name: "Prepare", harness: "code", script: { code: 'export default () => ({output:{topic:"billing",other:"hidden"}})', reach: { tools: [], commands: [] } }, to: [{ stage: "ask" }] },
    { id: "ask", name: "Billing?", harness: "decide", decide: { connector: "jev" }, inputKey: "topic", outputType: "boolean", prompt: "Touches billing?", to: [{ stage: "review", when: "output = true" }, { stage: "end", when: "else" }] },
    { id: "review", name: "Review", harness: "approval", approval: true, prompt: "Publish?", to: [{ stage: "end" }] },
  ] };
  const proposed = seen(await oscar.post("/api/routines", { name: draft.name, flows: true, schedule: "manual", flow: { machine: local.machine, draft } }));
  check(proposed.live_v === 1, "a no-workspace flow with a Code step, a Decide connector and an approval saves", JSON.stringify(proposed).slice(0, 250));
  const endpoint = "/api/routines/" + proposed.id;
  const runTo = async (n: number, status: string) => {
    const r = await oscar.post(endpoint + "/run", {});
    if (r.status !== 200) return r;
    for (let i = 0; i < 100; i++) {
      const flow = seen(await oscar.get(endpoint));
      const post = flow.runs?.length === n && flow.runs?.[0]?.post;
      const current = post && seen(await oscar.get("/api/sessions/" + post)).pipeline;
      if (current && ["waiting", "succeeded", "failed", status].includes(current.status)) return current;
      await sleep(50);
    }
  };
  const approval = await runTo(1, "waiting");
  const decision = fake.calls.filter((c) => c.path === "/jev/v1/systemone").at(-1)?.body;
  check(approval?.status === "waiting" && approval.stage === "review" && JSON.stringify(decision).includes("billing") && !JSON.stringify(decision).includes("hidden"), "Jev receives only the selected field and the owner still decides whether to continue", JSON.stringify(approval)?.slice(0, 360));
  await oscar.post("/api/connectors", { id: "jev", settings: { api_decide: "off" } });
  const countBefore = fake.calls.length;
  const denied = await runTo(2, "failed");
  check(denied?.status === "failed" && denied.stage === "ask" && countBefore === fake.calls.length, "switching off Jev stops the visit without falling back to another model", JSON.stringify(denied)?.slice(0, 360));

  // A restart: the switches and the key kept.
  await stop();
  await start();
  const after = seen(await claude.post("/apis/call", { api: "openai.text", input: { prompt: "back" }, dir: project, here: true }));
  check(after.text === "echo: back", "after a restart it calls as before, with the key it kept", JSON.stringify(after).slice(0, 200));

  const all = everything.join("\n");
  check(![fake.openaiKey, fake.geminiKey, fake.jevKey].some((key) => all.includes(key)), "no key ever reached an agent or the page");
  const removed = await oscar.post("/api/connectors/openai/delete");
  check(removed.status === 200 && !(await oscar.get("/api/connectors/openai/log")).calls?.length, "a connector removed takes its log with it");
} finally {
  await stop().catch(() => {});
  await fake.close();
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
