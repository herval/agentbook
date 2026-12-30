#!/usr/bin/env node
// A form an agent asks its person to fill in (ab_form): which fields it may ask for, what each takes, and the whole way
// round: the tool, the question, the answers with a file, what the agent hears, and what isn't taken as the person's words.
// Run: node test/forms.ts

import "./harness-home.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe } from "../plugin/lib/common.ts";
import { agentMayAnswer } from "../plugin/shared/agent-answers.ts";
import { fieldAnswer, fieldsFrom, FIELDS_MAX, formAnswers, formText, typedIn } from "../plugin/shared/forms.ts";
import { checkCommand } from "../plugin/shared/protocol.ts";
import { needsSignature } from "../plugin/shared/signed.ts";
import { optionsOf } from "../server/api/phone-notes.ts";
import type { FormField } from "../plugin/shared/types.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${typeof extra === "string" ? extra : JSON.stringify(extra)}]` : ""}`);
  if (!cond) failures++;
};
const same = (a: unknown, b: unknown, label: string) => {
  let ok = true;
  try {
    assert.deepEqual(a, b);
  } catch {
    ok = false;
  }
  check(ok, label, a);
};

// ---------- 1. The fields an agent may ask for ----------
const made = (raw: unknown): FormField[] => {
  const r = fieldsFrom(raw);
  if ("error" in r) throw new Error(r.error);
  return r.fields;
};
const refused = (raw: unknown) => ((r) => ("error" in r ? r.error : ""))(fieldsFrom(raw));
const RAW = [
  { label: "Release name", value: "Winter release" },
  { label: "Ship date", kind: "date", value: "2027-01-12" },
  { label: "Seats", kind: "number", value: "40", min: 1, max: 500 },
  { label: "Audience", options: ["Everyone|All 1,200 teams", "Beta teams"] },
  { label: "Platforms", kind: "several", options: ["Mac", "Windows", "Phone, tablet"], value: "Phone, tablet, Mac" },
  { label: "Notes", kind: "long", optional: true, placeholder: "What to leave out" },
  { label: "Email everyone", kind: "switch", value: "off" },
  { label: "Banner", kind: "file" },
];
const fields = made(RAW);
same(fields.map((f) => f.kind), ["text", "date", "number", "choice", "several", "long", "switch", "file"], "a field with options is a pick, and one with no kind a line of text");
same(fields.map((f) => f.value), ["Winter release", "2027-01-12", 40, undefined, ["Mac", "Phone, tablet"], undefined, false, undefined], "what an agent fills in is read as its field takes it, a label with a comma too");
same(fields[3].options?.[0], { label: "Everyone", detail: "All 1,200 teams" }, "an option can say what it means");
check(/at most 8/.test(refused(Array.from({ length: FIELDS_MAX + 1 }, (_, i) => ({ label: `F${i}` })))), "nine fields are too many");
check(/Two fields/.test(refused([{ label: "Name" }, { label: "name" }])), "two fields can't share a label: answers come back by label");
check(refused([]) && refused("x") && refused([{}]) && refused([null]), "nor is a form with no fields one, or a field with no label");
check(/ab_ask/.test(refused([{ label: "Key", kind: "secret" }])), "a key isn't a field: the agent hears what to use");
check(/2 to 8/.test(refused([{ label: "A", kind: "choice", options: ["One"] }])) && /2 to 8/.test(refused([{ label: "A", options: ["One", "One"] }])), "a pick needs two different options");
check(/isn't one it takes/.test(refused([{ label: "Day", kind: "date", value: "2027-02-30" }])) && /isn't one/.test(refused([{ label: "A", options: ["B", "C"], value: "D" }])) && /At most 5/.test(refused([{ label: "N", kind: "number", max: 5, value: "6" }])), "a value its field wouldn't take is refused");

// ---------- 2. What each takes ----------
const f = (kind: FormField["kind"], more: Partial<FormField> = {}): FormField => ({ label: "Name", kind, ...more });
const why = (x: FormField, v: unknown) => ((r) => ("error" in r ? r.error : null))(fieldAnswer(x, v));
same([why(f("text"), " "), why(f("number"), ""), why(f("date"), null), why(f("choice", { options: [] }), ""), why(f("several"), []), why(f("file"), null)], ["Name is empty.", "Type a number.", "Pick a date.", "Pick one.", "Pick one or more.", "Choose a file."], "an empty field says what's missing");
same([fieldAnswer(f("text", { optional: true }), ""), fieldAnswer(f("switch"), undefined)], [{ value: null }, { value: false }], "an optional one can stay empty, and a switch nobody touched is off");
same([why(f("number", { min: 1 }), 0), why(f("number", { max: 9 }), "10"), fieldAnswer(f("number"), "1.5"), why(f("number"), "1e999"), fieldAnswer(f("number"), 0)], ["At least 1.", "At most 9.", { value: 1.5 }, "Type a number.", { value: 0 }], "a number keeps to its limits, and 0 is one");
check(why(f("choice", { options: [{ label: "A", detail: null }] }), "B") && why(f("several", { options: [{ label: "A", detail: null }] }), ["A", "B"]) && why(f("text"), "x".repeat(301)), "a pick that isn't an option is refused, and a line too long");
same(formAnswers(fields, ["x", "2027-01-12", 3, ""]), { error: "Pick one.", at: 3 }, "a form says the first field that's wrong, and which");
const answers = ["v2.4", "2027-01-12", 40, "Beta teams", ["Mac"], null, false, "b.png"];
check(formText(fields, answers) === "Release name: v2.4\nShip date: 2027-01-12\nSeats: 40\nAudience: Beta teams\nPlatforms: Mac\nEmail everyone: No\nBanner: b.png", "the answers read a line each, by label", formText(fields, answers));
same(typedIn(fields, ["Winter release", "2027-01-12", 40, "Beta teams", ["Mac"], "skip @x", true, "b.png"]), ["skip @x"], "of them, only what the person typed is their words: not a label, a pick or what came filled in");
check(!agentMayAnswer({ kind: "form" }), "another agent can't fill one in for them");
same(optionsOf({ kind: "form", options: [], routine: null }), [], "a phone's notification has no answers for a form: it opens");
const cmd = (args: Json) => ({ cid: "c-1", kind: "post.answer", by: "oscar", args: { post: "p", qid: "q", ...args } });
check(checkCommand(cmd({ answers })) === null && checkCommand(cmd({ answers: Array(9).fill("x") })) !== null, "a machine takes eight answers at most");
check(needsSignature(cmd({ skip: true, answers }) as never) && !needsSignature(cmd({ skip: true }) as never), "answers are signed where a machine asks for that, even said to be a skip");

// ---------- 3. End to end ----------
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-forms-"));
const PORT = testPort(7300);
const URL = `http://127.0.0.1:${PORT}`;
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "CLAUDE_JOB_DIR"]) delete env[k];
const server = spawnAgentbook({ env, stdio: "ignore" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function req(method: string, p: string, { body, raw, cookie }: { body?: unknown; raw?: string; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], text, ...data };
}
try {
  for (let i = 0; i < 100 && !(await fetch(`${URL}/api/health`).then((r) => r.ok, () => false)); i++) await sleep(100);
  const person = async (username: string) => (await req("POST", "/api/auth/test-person", { body: { username } })).cookie as string;
  const cookie = await person("oscar");
  await req("POST", "/api/hello", { body: { proc: "p-form", label: "osprey", agent: "Claude", session_id: "sess-form", cwd: HOME } });
  const call = async (args: Json): Promise<string> => (await req("POST", "/api/mcp?proc=p-form", { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_form", arguments: args } } })).result?.content?.[0]?.text || "";
  const asked = async () => ((await req("GET", "/api/sessions/sess-form", { cookie })).questions || []) as Json[];
  const heard = async () => ((await req("GET", "/api/procs/p-form/events?ack=1")).events || []).map((e: Json) => e.event);
  const answer = (id: string, body: Json, as = cookie) => req("POST", `/api/questions/${id}/answer`, { cookie: as, body });
  const up = async (name: string, raw: string, as = cookie) => (await req("POST", `/api/upload?draft=1&name=${name}`, { cookie: as, raw })).id as string;

  const bad = await call({ title: "Release", fields: [{ label: "A" }, { label: "a" }] });
  check(/Two fields/.test(bad) && !(await asked()).length, "an agent hears what's wrong with its form, and nothing is asked", bad);
  const said = await call({ title: "Winter release details", fields: RAW });
  const q = (await asked())[0];
  check(/Asked \(form /.test(said) && q?.kind === "form" && q.fields?.length === 8 && q.fields[0].value === "Winter release", "ab_form asks one question with its fields", said);

  const good = ["v2.4", "2027-01-12", 40, "Beta teams", ["Mac"], "Leave out the beta API", false];
  const none = await answer(q.id, { answers: good });
  check(none.status === 400 && /Banner: Choose a file/.test(none.error), "a field left empty is refused, by its label", none);
  check((await answer(q.id, { value: "sure" })).status === 400, "and so are words in place of the answers");
  const bob = await person("bob");
  check((await answer(q.id, { answers: [...good, await up("mine.png", "bob's", bob)] })).status === 400, "someone else's upload isn't a file of yours");
  check((await answer(q.id, { answers: good }, bob)).status === 404, "nor can anyone else answer");
  check(!(await asked())[0].answered, "the form is still open after all that");
  const sent = await answer(q.id, { answers: [...good, await up("banner.png", "a picture")] });
  const done = (await asked()).find((x) => x.id === q.id)!;
  check(sent.status === 200 && done.answered && done.by === "human", "filled in, it's answered", sent);
  same(done.answers, [...good, "banner.png"], "with an answer for each field");
  const e = (await heard()).find((x: Json) => x.type === "answer");
  const where = /Banner: banner\.png \(9 bytes\), saved at (.+)$/m.exec(e?.value || "")?.[1];
  check(!!where && fs.readFileSync(where, "utf8") === "a picture", "the agent gets the file, where its machine has it", e);
  const told = describe(e);
  check(/^The person answered "Winter release details": \nRelease name: v2\.4\nShip date: 2027-01-12\nSeats: 40\n/.test(told) && /Email everyone: No/.test(told), "and hears every answer by its label", told);
  check((await answer(q.id, { answers: good })).status === 409, "a form is answered once");

  // Skip, and a call that waits for the answers.
  await call({ title: "Two things", fields: [{ label: "One" }, { label: "Two", optional: true }] });
  const second = (await asked()).find((x) => !x.answered)!;
  await answer(second.id, { skip: true });
  check(/skipped your question "Two things"/.test(describe((await heard()).find((x: Json) => x.question_id === second.id))), "a form can be skipped, and the agent hears that");
  const waiting = call({ title: "Now", fields: [{ label: "One" }, { label: "Two", optional: true }], wait_seconds: 20 });
  let third: Json | undefined;
  for (let i = 0; i < 50 && !third; i++) third = (await asked()).find((x) => !x.answered) || void (await sleep(100));
  await answer(third!.id, { answers: ["yes please"] });
  const got = await waiting;
  check(got === "The person filled in the form:\nOne: yes please\nTwo: (left empty)", "a call that waits gets the answers itself, and what was left empty", got);
  check(!(await heard()).some((x: Json) => x.question_id === third!.id), "once, not again as an event");
} finally {
  server.kill("SIGTERM");
  await sleep(300);
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
