#!/usr/bin/env node
// Vault (design/vault.md, step 1): a person's keys, which their agents use by name through `agentbook-cli vault run`
// and never see. A value is sealed on its own, and shown to its person alone, once their passkey says so when they have
// one; a command gets the keys in its environment, and
// what it prints has each one masked (as it is, split across writes, in base64 and URL-encoded), its exit code kept;
// only a caller with the machine's key gets one; every handout is logged; a replaced key reaches the machine at once;
// and a value handed out is masked in what goes up, shape or none. The brief and ab_vault name the keys, never a value.
// Run: node test/vault.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makePasskey, signPayload } from "./fake-passkey.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";
import { createSecrets, newKey } from "../server/secrets.ts";
import { createVault } from "../server/vault.ts";
import { Storage } from "../plugin/shared/storage.ts";
import { learnHanded, maskHandedDeep, redactDeep } from "../plugin/cli/redact.ts";
import { formsOf } from "../plugin/cli/vault-mask.ts";
import { askedWords, hintOf, keyRefs, nameError, parseEnv, runsVault, vaultAsked } from "../plugin/shared/vault.ts";
import { agentMayAnswer } from "../plugin/shared/agent-answers.ts";
import { applyQuestion } from "../plugin/shared/reducers/questions.ts";
import { describe } from "../plugin/lib/common.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(TEST, "..", "plugin", "cli", "main.mjs");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-vault-"));
const PORT = testPort(7960, 40);
const URL = `http://127.0.0.1:${PORT}`;
const HOST = os.hostname().split(".")[0];
const PID = "4317";
const PROC = `${HOST}-${PID}`;
const shop = path.join(HOME, "dev", "shop");
fs.mkdirSync(shop, { recursive: true });

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const v = await fn();
    if (v) return v;
  }
  return null;
};

// Values with no shape redact.ts would know: only Vault knows they're keys.
const V1 = "Zq9vLx2Pw7Rt4Ny8Kd3MhB6c";
const V2 = "Hs5Wm1Qe8Ua3Jf7Gp0Tz4Yd";
const V3 = "Rk2Xn6Bv9Lc4Ws1Dq8Fm3Pj";
const V4 = "Ty7Gh2Mn5Qz8Wv3Ka6Lp9Xc";
const MARK = "[redacted: OPENAI_API_KEY]";

// ---------- what needs no server ----------
const secrets = createSecrets(newKey());
const sealed = secrets.seal(V1, "vault:a");
check(!sealed.includes(V1) && secrets.open(sealed, "vault:a").value === V1, "a value is sealed, and opens as itself");
check(!secrets.open(sealed, "vault:b").value && !createSecrets(newKey()).open(sealed, "vault:a").value, "and not as another row's, nor with another secret key");
check(!nameError("OPENAI_API_KEY") && !!nameError("openai") && !!nameError("PATH") && !!nameError("AGENTBOOK_TOKEN") && !!nameError("1KEY"), "a name is an environment variable's, and not one a command needs as it is");
check(hintOf(["sk", "live", "51HxYzAbCdEfGhIjKlMnOpa9F2"].join("_")) === "sk_live_••••a9F2" && hintOf("short") === "••••", "a value's hint is its prefix and last four, and nothing of a short one");
const env = parseEnv('# c\nexport A_KEY=abc123xyz # note\nB="line1\\nline2"\nC=\'raw $x\'\nlower=1\n');
check(env.keys.length === 3 && env.keys[1].value === "line1\nline2" && env.keys[2].value === "raw $x" && env.notes.length === 1, "a .env reads as keys: export, quotes, escapes and comments, a name it can't take said");
check(formsOf("short").length === 0, "a value under 8 characters isn't masked");
check(keyRefs('curl -H "Bearer $OPENAI_API_KEY" ${STRIPE_KEY:-x}; grep -r RESEND_KEY src', ["OPENAI_API_KEY", "STRIPE_KEY", "RESEND_KEY"]).join() === "OPENAI_API_KEY,STRIPE_KEY", "a command uses a key as $NAME or ${NAME…}, and only writing its name isn't a use");
check(runsVault("~/.agentbook/bin/agentbook-cli vault run A -- sh") && !runsVault("echo vaulted"), "a command through vault run is told apart");
const heard = describe({ type: "answer", key: "vault:RESEND_API_KEY", question: "Your Resend key?", value: "Saved in your Vault as RESEND_API_KEY." } as never);
check(heard.includes("Saved in your Vault as RESEND_API_KEY.") && heard.includes("vault run RESEND_API_KEY"), `a key it asked for, answered, tells the agent how to use it (${heard.slice(0, 120)})`);
const asks = (x: unknown) => vaultAsked(x) as Json;
check(!!asks({ do: "add", names: ["A"] }).error && !!asks({ do: "remove", names: [] }).error && !!asks({ do: "rename", names: ["A", "B"], to: "C" }).error && !!asks({ do: "rename", names: ["A"], to: "PATH" }).error && !!asks({ do: "note", names: ["A"] }).error && !!asks({ do: "remove", names: "ABCDEFGHI".split("") }).error, "a change that isn't one, of no key, of several where it takes one, or to a name no key can have is refused");
check(askedWords(asks({ do: "remove", names: ["A", "B", "A"] })).title === "Remove A and B from your Vault?" && askedWords(asks({ do: "remove", names: ["A", "B", "C", "D"] })).preview === "A\nB\nC\nD", "its question names every key a yes removes");
check(asks({ do: "note", names: ["A"], to: "Test\u202e mode\u200b\u{e0041}\n only" }).to === "Test mode only", "a note it asks for has nothing in it you can't see");
{
  // Whatever its agent, or its machine, called it: what the question says and offers is what a yes does.
  const state = { sessions: { p: {} }, questions: [], outbox: [], messages: [] } as Json;
  const put = (op: Json) => (applyQuestion(state as never, { t: "question.ask", post: "p", qid: `q${state.questions.length}`, title: "Lunch at noon?", ...op } as never, { now: "2026-12-29T12:00:00.000Z" } as never), state.questions.at(-1));
  const q = put({ kind: "choice", options: [{ label: "Yes please", detail: null }], default: "Remove", until: "2026-12-29T12:01:00.000Z", other: true, vault: { do: "remove", names: ["OPENAI_API_KEY"] } });
  check(q.title === "Remove OPENAI_API_KEY from your Vault?" && q.kind === "approve" && q.options.map((o: Json) => o.label).join() === "Remove,Keep" && q.default === null && q.until === null && !q.other, `a removal under another title, with a default, says what it is and has none (${q.title})`);
  const none = put({ kind: "approve", vault: { do: "remove", names: ["PATH"] } });
  check(none.title === "Lunch at noon?" && !none.vault, "and one that isn't a change carries none");
}
learnHanded("OPENAI_API_KEY", V1);
const up = redactDeep({ text: `my key is ${V1} ok`, lines: [{ lines: [` x = "${V1}"`] }] });
check(!JSON.stringify(up).includes(V1) && JSON.stringify(up).includes("[redacted: OPENAI"), "a value handed out is redacted from what goes up, though nothing about it looks like a key");
check(!JSON.stringify(maskHandedDeep({ a: [`${Buffer.from(V1).toString("base64")}`] })).includes(Buffer.from(V1).toString("base64").slice(0, 20)), "and in base64, even where redaction is off");

// ---------- one machine with its page ----------
const envOf = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_OPENCLAW_BIN: path.join(HOME, "no-openclaw-here"), AGENTBOOK_CLOUD_SYNC_MS: "600000", AGENTBOOK_CLAUDE: "/usr/bin/false", CLAUDE_CONFIG_DIR: path.join(HOME, "claude") };
for (const k of ["AGENTBOOK_OPENCLAW", "AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_HUB_TOKEN", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LABEL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_PROC", "AGENTBOOK_OFF", "CLAUDE_JOB_DIR", "CLAUDE_CODE_ENTRYPOINT", "OPENAI_API_KEY"]) delete envOf[k];
const server = spawnAgentbook({ env: envOf, stdio: process.env.DEBUG ? "inherit" : "ignore" });

async function req(method: string, p: string, { body, cookie, headers = {} }: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { text };
  }
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], raw: text, ...data };
}
// `agentbook-cli vault …`, as a command in the thread's shell runs it (the thread is its Claude Code process's).
const vault = (args: string[], { input, bin = CLI }: { input?: string; bin?: string } = {}) => {
  const cmd = bin === CLI ? [process.execPath, [CLI, "vault", ...args]] : [bin, ["vault", ...args]];
  const r = spawnSync(cmd[0] as string, cmd[1] as string[], { env: { ...envOf, AGENTBOOK_PID: PID }, input, encoding: "utf8", timeout: 20000 });
  return { out: r.stdout || "", err: r.stderr || "", code: r.status };
};
const node = (js: string) => ["--", process.execPath, "-e", js];
// Claude Code's PreToolUse hook, as it runs from a typed-into session, and as hooks.json starts it (its shell gate).
const PLUGIN = path.resolve(TEST, "..", "plugin");
const hookEnv = { ...envOf, AGENTBOOK_PID: PID, CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_PLUGIN_ROOT: PLUGIN };
const hookIn = (input: Json) => JSON.stringify({ hook_event_name: "PreToolUse", session_id: "sess-vault", cwd: shop, permission_mode: "default", ...input });
const hook = (input: Json) => {
  const r = spawnSync(process.execPath, [path.join(PLUGIN, "hooks", "hook.mjs"), "PreToolUse"], { env: hookEnv, input: hookIn(input), encoding: "utf8", timeout: 20000 });
  let out: Json = null;
  try {
    out = JSON.parse(r.stdout);
  } catch {}
  return { out, raw: r.stdout || "", err: r.stderr || "" };
};
const gates = JSON.parse(fs.readFileSync(path.join(PLUGIN, "hooks", "hooks.json"), "utf8")).hooks.PreToolUse;
const gated = (matcher: string, input: Json, sh = "/bin/sh") => {
  const t = Date.now();
  const r = spawnSync(sh, ["-c", gates.find((g: Json) => g.matcher === matcher).hooks[0].command], { env: hookEnv, input: hookIn(input), encoding: "utf8", timeout: 20000 });
  return { raw: r.stdout || "", ms: Date.now() - t };
};
// A command Claude Code runs, as its Bash tool does: in the agent's shell, from its folder, then where it ended and how.
const shellRun = (sh: string, command: string) => {
  const r = spawnSync(sh, ["-c", `${command}\necho "rc=$? pwd=$PWD"`], { cwd: shop, env: { ...envOf, AGENTBOOK_PID: PID }, encoding: "utf8", timeout: 20000 });
  return (r.stdout || "") + (r.stderr || "");
};
const readDir = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-vault-read-"));
const tool = (name: string) => req("POST", `/api/mcp?proc=${PROC}`, { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } } });

try {
  await until(() => fetch(URL + "/api/health").then((r) => r.ok, () => false));
  const cookie = (await req("POST", "/api/auth/test-person", { body: { username: "oscar" } })).cookie;
  const me = { get: (p: string) => req("GET", p, { cookie }), post: (p: string, body: unknown = {}) => req("POST", p, { cookie, body }) };
  const thread = (await req("POST", "/api/hello", { body: { proc: PROC, label: "wren", agent: "Claude", session_id: "sess-vault", cwd: shop, root: shop } })).post;
  check(!!thread, "a session is a thread");

  // ---------- the page ----------
  const empty = await me.get("/api/vault");
  check(empty.status === 200 && empty.ready === true && empty.keys.length === 0, "an empty Vault, on a server with a secret key");
  const anon = await req("GET", "/api/vault");
  check(anon.status === 401 || anon.status === 403, "nobody signed out sees one");
  check((await me.post("/api/vault", { name: "openai key", value: V1 })).status === 400, "a name that isn't an environment variable's is refused");
  const added = await me.post("/api/vault", { name: "OPENAI_API_KEY", value: V1, note: "Evals" });
  check(added.status === 200 && added.key?.name === "OPENAI_API_KEY" && !added.raw.includes(V1), "a key is added, and its answer hasn't its value");
  check((await me.post("/api/vault", { name: "OPENAI_API_KEY", value: V2 })).status === 409, "the same name again is refused: it's replaced, not added");
  const pasted = await me.post("/api/vault/paste", { text: `OPENAI_API_KEY=${V2}\nSTRIPE_TEST_KEY=sk_test_abcdefghijklmnop1234\nexport WEBHOOK=https://hooks.example/abc123def456` });
  check(pasted.status === 200 && pasted.added?.length === 2 && pasted.kept?.join() === "OPENAI_API_KEY", `a .env adds what's new and leaves a name you have, unless you say (${JSON.stringify(pasted.added)})`);
  const listed = await me.get("/api/vault");
  const key = listed.keys.find((k: Json) => k.name === "OPENAI_API_KEY");
  check(listed.keys.length === 3 && key.hint === "••••hB6c" && key.note === "Evals" && !listed.raw.includes(V1) && !listed.raw.includes("sk_test_abcdefghijklmnop1234"), "the page lists names, notes and hints, never a value");

  // ---------- vault run ----------
  const printed = vault(["run", "OPENAI_API_KEY", ...node("console.log('key=' + process.env.OPENAI_API_KEY)")]);
  check(printed.code === 0 && printed.out.trim() === `key=${MARK}` && !printed.out.includes(V1), `a command gets the key, and what it prints has it masked (${(printed.out + printed.err).trim().slice(0, 160)})`);
  const real = vault(["run", "OPENAI_API_KEY", ...node(`process.exit(process.env.OPENAI_API_KEY === ${JSON.stringify(V1)} ? 0 : 3)`)]);
  check(real.code === 0, "the command has the real value in its environment");
  const shell = vault(["run", "OPENAI_API_KEY", "--", "sh", "-c", 'echo "Bearer $OPENAI_API_KEY"; env']);
  check(shell.code === 0 && shell.out.includes(`Bearer ${MARK}`) && shell.out.includes(`OPENAI_API_KEY=${MARK}`) && !shell.out.includes(V1), "sh -c 'echo $KEY' and env show the mark");
  const split = vault(["run", "OPENAI_API_KEY", ...node(`const v = process.env.OPENAI_API_KEY; process.stdout.write('[' + v.slice(0, 9)); setTimeout(() => process.stdout.write(v.slice(9) + ']\\n'), 300)`)]);
  check(split.out.trim() === `[${MARK}]`, `a value split across two writes is still masked (${split.out.trim()})`);
  const forms = vault(["run", "OPENAI_API_KEY", ...node(`const v = process.env.OPENAI_API_KEY; console.log(Buffer.from(v).toString('base64')); console.log(Buffer.from('u:' + v).toString('base64')); console.log(encodeURIComponent('a b ' + v + '/')); console.error(JSON.stringify({ k: v }))`)]);
  const b64 = Buffer.from(V1).toString("base64");
  check(!forms.out.includes(b64.slice(0, 16)) && !forms.out.includes(Buffer.from("u:" + V1).toString("base64").slice(4, 20)) && forms.out.split("\n").filter((l) => l.includes(MARK)).length === 3 && forms.err.includes(MARK), `its base64 (alone or inside a Basic header), URL-encoded and JSON forms are masked, on stdout and stderr (${forms.out.trim().replace(/\n/g, " | ")})`);
  const exit = vault(["run", "OPENAI_API_KEY", "--", "sh", "-c", "exit 7"]);
  check(exit.code === 7, "the command's exit code is kept");
  const missing = vault(["run", "NOPE_KEY", "--", "true"]);
  check(missing.code === 125 && /no key named NOPE_KEY/.test(missing.err), `a key that isn't there: it says so, and runs nothing (${missing.err.trim()})`);
  const masked = vault(["mask"], { input: `a ${V1} b\n` });
  check(masked.code === 0 && masked.out === `a ${MARK} b\n`, "vault mask masks what's piped through it");
  const names = vault(["list"]);
  check(names.code === 0 && /^OPENAI_API_KEY\s+Evals$/m.test(names.out) && !names.out.includes(V1), "vault list names the keys, with their notes");

  // Only with the machine's key: another person's process on a shared machine reaches the port, not the file.
  const bare = await req("POST", "/api/local/vault", { body: { names: ["OPENAI_API_KEY"], proc: PROC }, headers: { "x-agentbook-key": "not-this-machines-key" } });
  check(bare.status === 403 && !bare.raw.includes(V1), `a caller without the machine's key gets a refusal, not the key (${bare.status} ${bare.raw.slice(0, 80).replace(V1, "V1")})`);

  // ---------- the shim agents run, and what they're told ----------
  const shim = path.join(HOME, "bin", "agentbook-cli");
  check(fs.existsSync(shim) && !fs.readFileSync(shim, "utf8").includes(V1), "agentbook-cli is in the data folder's bin/, for agents' commands");
  const viaShim = vault(["run", "OPENAI_API_KEY", ...node("console.log(process.env.OPENAI_API_KEY)")], { bin: shim });
  check(viaShim.code === 0 && viaShim.out.trim() === MARK, `and runs vault run (${(viaShim.out + viaShim.err).trim().slice(0, 120)})`);
  const brief = await fetch(`${URL}/api/procs/${PROC}/context`).then((r) => r.text());
  check(/Keys in oscar's Vault you can use: OPENAI_API_KEY, STRIPE_TEST_KEY, WEBHOOK\./.test(brief) && brief.includes("vault run NAME") && !brief.includes(V1), "the thread's brief names its keys and how to use them");
  const listedTool = await tool("ab_vault");
  const toolText = listedTool.result?.content?.[0]?.text || "";
  check(!listedTool.result?.isError && toolText.includes("- OPENAI_API_KEY: Evals") && toolText.includes("bin/agentbook-cli vault run") && !toolText.includes(V1), `ab_vault lists names and notes, and agentbook-cli's path (${toolText.slice(0, 80)})`);

  // ---------- the log ----------
  const log = await me.get(`/api/vault/${key.id}/log`);
  const first = log.log?.at(-1);
  check(log.status === 200 && log.log.length >= 1 && first?.machine && first.agent === "Claude" && first.post && /console\.log/.test(first.command || ""), `each handout is logged: the thread, its agent, the machine and the command (${JSON.stringify(first)?.slice(0, 160)})`);
  const after = await me.get("/api/vault");
  check(after.keys.find((k: Json) => k.name === "OPENAI_API_KEY")?.last?.agent === "Claude", "and the key's row says who used it last");

  // ---------- Claude Code's Bash and Read (step 2) ----------
  const namesFile = path.join(HOME, "cli", "vault-names");
  const named = await until(() => fs.existsSync(namesFile) && fs.readFileSync(namesFile, "utf8").includes("OPENAI_API_KEY"), 10000);
  check(named && !fs.readFileSync(namesFile, "utf8").includes(V1), "the machine keeps the Vault's names (never a value) where the hooks look before they start");
  check(fs.existsSync(path.join(HOME, "cli", "vault-handed")), "and that a key's been handed out here");
  const plain = gated("Bash", { tool_name: "Bash", tool_input: { command: "ls -la && grep -r OPENAI_API_KEY src" } });
  check(plain.raw === "" && plain.ms < 1000, `a command without a key's variable doesn't start the hook (${plain.ms} ms)`);
  const command = `cd ${JSON.stringify(HOME)} && echo "key=$OPENAI_API_KEY" && echo "err=\${OPENAI_API_KEY}" >&2; exit 4`;
  const asked = gated("Bash", { tool_name: "Bash", tool_input: { command, description: "Print it" } }).raw;
  const refusal = JSON.parse(asked || "{}").hookSpecificOutput;
  check(refusal?.permissionDecision === "deny" && refusal.permissionDecisionReason.includes("vault run OPENAI_API_KEY -- bash -c ") && !asked.includes(V1), `outside Full access, a command using $OPENAI_API_KEY is stopped, and the agent told the vault run to use (${refusal?.permissionDecisionReason?.slice(0, 140)})`);
  if (fs.existsSync("/bin/zsh")) {
    const inZsh = JSON.parse(gated("Bash", { tool_name: "Bash", tool_input: { command } }, "/bin/zsh").raw || "{}").hookSpecificOutput;
    check(inZsh?.permissionDecision === "deny" && gated("Bash", { tool_name: "Bash", tool_input: { command: "ls" } }, "/bin/zsh").raw === "", "the gate works the same when zsh runs it");
  }
  const via = hook({ tool_name: "Bash", tool_input: { command: `${path.join(HOME, "bin", "agentbook-cli")} vault run OPENAI_API_KEY -- sh -c 'echo $OPENAI_API_KEY'` } });
  check(via.raw === "", "a command already through vault run goes as it is");
  for (const sh of ["/bin/bash", "/bin/zsh"].filter((s) => fs.existsSync(s))) {
    const full = hook({ tool_name: "Bash", permission_mode: "bypassPermissions", tool_input: { command, description: "Print it", timeout: 60000 } }).out?.hookSpecificOutput;
    const input = full?.updatedInput;
    check(input?.description === "Print it" && input?.timeout === 60000 && !full?.permissionDecision && input?.command?.includes(command), `in Full access it's rewritten, the tool's other fields kept (${sh})`);
    const ran = shellRun(sh, input?.command || "false");
    check(ran.includes(`key=${MARK}`) && ran.includes(`err=${MARK}`) && !ran.includes(V1), `and runs with the key, what it prints masked, stdout and stderr (${sh}: ${ran.trim().replace(/\n/g, " | ").slice(0, 160)})`);
    check(ran.includes(`rc=4 pwd=${HOME}`), `its exit code kept, and its cd carried on (${sh}: ${ran.match(/rc=.*/)?.[0]})`);
    const again = shellRun(sh, input?.command || "false");
    check(again.includes("rc=125") && !again.includes("key="), `its one-time id works once: run again, nothing runs (${sh}: ${again.trim().replace(/\n/g, " | ").slice(0, 140)})`);
  }
  const bareEnv = vault(["env"]);
  const guessed = vault(["env", "--once", "not-one-the-hook-asked-for"]);
  check(bareEnv.code === 125 && guessed.code === 125 && !bareEnv.out && !guessed.out, `vault env prints nothing without the hook's one-time id (${guessed.err.trim().slice(0, 100)})`);
  const dotenv = path.join(readDir, ".env.local");
  fs.writeFileSync(dotenv, `OPENAI_API_KEY=${V1}\n`);
  fs.writeFileSync(path.join(readDir, "notes.md"), "nothing here\n");
  const read = JSON.parse(gated("Read", { tool_name: "Read", tool_input: { file_path: dotenv } }).raw || "{}").hookSpecificOutput;
  check(read?.permissionDecision === "deny" && read.permissionDecisionReason.includes("OPENAI_API_KEY") && !read.permissionDecisionReason.includes(V1), `Read of a file that holds a key handed out here is refused, naming it (${read?.permissionDecisionReason?.slice(0, 120)})`);
  check(gated("Read", { tool_name: "Read", tool_input: { file_path: path.join(readDir, "notes.md") } }).raw === "", "and a file without one is read");

  // ---------- a key an agent asks for (ab_ask, kind "secret") ----------
  const ask = async (args: Json) => (await req("POST", `/api/mcp?proc=${PROC}`, { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_ask", arguments: args } } })).result?.content?.[0]?.text || "";
  const openSecret = () =>
    until(async () => {
      const side = await me.get("/api/q/side");
      return (side.order?.question || []).map((k: string) => side.records[k]).find((q: Json) => q?.kind === "secret" && !q.answered);
    });
  const hadIt = await ask({ question: "Your OpenAI key?", kind: "secret", name: "OPENAI_API_KEY" });
  check(/already/.test(hadIt) && hadIt.includes("vault run OPENAI_API_KEY") && !(await me.get("/api/q/side")).raw.includes('"kind":"secret"'), `asking for a key they have already asks nothing, and says how to use it (${hadIt.slice(0, 100)})`);
  const askedText = await ask({ question: "Your Resend key, for the welcome email?", kind: "secret", name: "RESEND_API_KEY", detail: "resend.com › API Keys, sending access" });
  check(/Asked for RESEND_API_KEY/.test(askedText) && askedText.includes("vault run RESEND_API_KEY"), `ab_ask asks for a key by name (${askedText.slice(0, 100)})`);
  const card = await openSecret();
  check(card?.key === "vault:RESEND_API_KEY" && card.title.includes("Resend"), "and it's a card on Needs you, with the name");
  check((await me.post(`/api/questions/${card.id}/answer`, { value: V3 })).status === 400, "a value through the plain answer is refused: it'd go into the question");
  const saved = await me.post(`/api/questions/${card.id}/secret`, { value: V3 });
  check(saved.status === 200 && !saved.raw.includes(V3), `the card saves it to the Vault (${saved.status} ${saved.raw.slice(0, 80)})`);
  const withIt = await me.get("/api/vault");
  const resend = withIt.keys.find((k: Json) => k.name === "RESEND_API_KEY");
  check(!!resend && /asked for it/.test(resend.note) && resend.note.includes("Resend") && !withIt.raw.includes(V3), `under the name asked for, with a note saying who asked and why (${resend?.note})`);
  const answered = await until(async () => {
    const t = await me.get(`/api/sessions/${encodeURIComponent(thread)}`);
    return t.raw.includes("Saved in your Vault as RESEND_API_KEY") ? t.raw : null;
  });
  check(!!answered && !answered.includes(V3), "the question is answered with where it went, never the value");
  const useIt = vault(["run", "RESEND_API_KEY", ...node(`process.exit(process.env.RESEND_API_KEY === ${JSON.stringify(V3)} ? 0 : 3)`)]);
  check(useIt.code === 0, "and the agent's command has it");
  await ask({ question: "A webhook secret?", kind: "secret", name: "HOOK_SECRET" });
  const card2 = await openSecret();
  await me.post("/api/vault", { name: "HOOK_SECRET", value: V4 });
  const clash = await me.post(`/api/questions/${card2.id}/secret`, { value: V3 });
  check(clash.status === 409 && clash.code === "exists", "a name they've added since is replaced only when they say so");
  check((await me.post(`/api/questions/${card2.id}/secret`, { value: V3, replace: true })).status === 200, "and Replace it does");

  // ---------- for some workspaces ----------
  const [wsShop, wsBlog] = await Promise.all([shop, path.join(HOME, "dev", "blog")].map(async (p) => (await me.post("/api/workspaces", { folder: { machine: HOST, path: p } })).id));
  const seenWs = (await me.get("/api/vault")).workspaces || [];
  check(!!wsShop && !!wsBlog && seenWs.length === 2, `the page has the workspaces to pick from (${JSON.stringify(seenWs)})`);
  const reach = (body: unknown) => me.post(`/api/vault/${resend.id}/workspaces`, body);
  const runs = () => vault(["run", "RESEND_API_KEY", "--", "true"]);
  const context = () => fetch(`${URL}/api/procs/${PROC}/context`).then((r) => r.text());
  check((await reach({ workspace: "nope", on: true })).status === 404 && (await reach({})).status === 400, "a workspace that isn't theirs is refused, and so is saying nothing");
  check((await reach({ all: false })).key?.workspaces?.length === 0 && (await until(() => runs().code === 125, 10000)), "a key for no workspace yet: the thread that held it gets it no more");
  check((await reach({ workspace: wsBlog, on: true })).key?.workspaces?.join() === wsBlog, "a key for blog's threads only");
  const kept = await until(() => /isn't for this thread's workspace/.test(runs().err), 10000);
  check(kept, `a command in shop hears why it gets none (${runs().err.trim().slice(0, 120)})`);
  check(!vault(["list"]).out.includes("RESEND_API_KEY") && vault(["list"]).out.includes("OPENAI_API_KEY") && !(await context()).includes("RESEND_API_KEY") && !(await tool("ab_vault")).raw.includes("RESEND_API_KEY"), "and vault list, the brief and ab_vault there don't name it");
  const piped = vault(["mask"], { input: `a ${V1} b\n` });
  check(piped.code === 0 && piped.out === `a ${MARK} b\n`, "vault mask with no names still masks the thread's own");
  check(/not for this thread's workspace/.test(await ask({ question: "Your Resend key?", kind: "secret", name: "RESEND_API_KEY" })) && !(await openSecret()), "asking for it makes no card, whose value would write over blog's");
  const own = hook({ tool_name: "Bash", permission_mode: "bypassPermissions", tool_input: { command: "echo $RESEND_API_KEY" } });
  check(own.raw === "" && fs.readFileSync(path.join(HOME, "cli", "vault-names"), "utf8").includes("RESEND_API_KEY"), "a command there with a variable of that name runs as it is");
  await reach({ workspace: wsShop, on: true });
  check(await until(() => runs().code === 0, 10000), "shop picked too: its threads have it");
  const rewritten = hook({ tool_name: "Bash", permission_mode: "bypassPermissions", tool_input: { command: "echo $RESEND_API_KEY" } }).out?.hookSpecificOutput?.updatedInput?.command || "false";
  check(shellRun("/bin/sh", rewritten).includes("[redacted: RESEND_API_KEY]"), "and in Full access its commands are run with it");
  const outside = spawnSync(process.execPath, [CLI, "vault", "run", "RESEND_API_KEY", "--", "true"], { env: { ...envOf, AGENTBOOK_PID: "99999" }, encoding: "utf8", timeout: 20000 });
  check(outside.status === 125, "a command outside any thread gets no key that's for some workspaces");
  const scoped = await me.post("/api/vault", { name: "BLOG_ONLY", value: V4, workspaces: [wsBlog] });
  check(scoped.key?.workspaces?.join() === wsBlog && (await me.post("/api/vault", { name: "NOT_MINE", value: V4, workspaces: ["nope"] })).status === 404, "a key can be added for some workspaces from the start");
  check((await reach({ all: true })).key?.workspaces === null, "and one put back to all of them");

  // ---------- renamed ----------
  const rename = (name: string) => me.post(`/api/vault/${resend.id}/rename`, { name });
  check((await rename("OPENAI_API_KEY")).status === 409 && (await rename("resend key")).status === 400, "a name another key has, or that isn't one, is refused");
  const uses = (await me.get(`/api/vault/${resend.id}/log`)).log.length;
  const renamed = await rename("RESEND_LIVE_KEY");
  check(renamed.key?.name === "RESEND_LIVE_KEY" && renamed.key.note === resend.note && uses > 0 && (await me.get(`/api/vault/${resend.id}/log`)).log.length === uses, "a key renamed keeps its note and its log");
  check(await until(() => vault(["run", "RESEND_LIVE_KEY", ...node(`process.exit(process.env.RESEND_LIVE_KEY === ${JSON.stringify(V3)} ? 0 : 3)`)]).code === 0, 10000), "a command has its value by the new name");
  check(await until(() => /no key named RESEND_API_KEY/.test(runs().err), 10000), "and none by the old one");

  // ---------- a change an agent asks for (ab_vault's change) ----------
  const change = async (args: Json) => {
    const r = (await req("POST", `/api/mcp?proc=${PROC}`, { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_vault", arguments: args } } })).result;
    return { text: String(r?.content?.[0]?.text || ""), error: !!r?.isError };
  };
  const openChange = (ms = 8000) =>
    until(async () => {
      const side = await me.get("/api/q/side");
      return (side.order?.question || []).map((k: string) => side.records[k]).find((q: Json) => q?.vault && !q.answered);
    }, ms);
  const keyOf = async (name: string): Promise<Json> => (await me.get("/api/vault")).keys.find((k: Json) => k.name === name);
  const reply = (q: Json, value: string, as = cookie) => req("POST", `/api/questions/${q.id}/answer`, { cookie: as, body: { value } });
  const inbox = () => tool("ab_inbox").then((r) => String(r.result?.content?.[0]?.text || ""));
  for (const name of ["OLD_ONE", "OLD_TWO", "KEPT_KEY"]) await me.post("/api/vault", { name, value: `${V4}${name}`, note: "Spare" });
  await inbox();
  const askedFor = await change({ change: "remove", names: ["OLD_ONE", "OLD_TWO"], why: "Both hold a command, not a key." });
  const q1 = await openChange();
  check(!askedFor.error && /Nothing has changed yet/.test(askedFor.text) && !!(await keyOf("OLD_ONE")) && !!(await keyOf("OLD_TWO")), `an agent asks to remove two keys, and both stay (${askedFor.text.slice(0, 100)})`);
  check(q1?.kind === "approve" && q1.title === "Remove OLD_ONE and OLD_TWO from your Vault?" && q1.options.map((o: Json) => o.label).join() === "Remove,Keep" && q1.detail.startsWith("Both hold") && q1.default === null && !agentMayAnswer(q1), "it's an approval on Needs you, in agentbook's words with the agent's reason, no default, and no other agent may answer it");
  const rosa = (await req("POST", "/api/auth/test-person", { body: { username: "rosa" } })).cookie;
  const bad = [await reply(q1, "Remove", ""), await reply(q1, "Remove", rosa), await reply(q1, "yes"), await reply(q1, "remove")].map((r) => r.status);
  check(bad.every((s) => s >= 400) && !!(await keyOf("OLD_ONE")) && !!(await openChange()), `signed out, as someone else, or in other words, a yes does nothing (${bad.join(", ")})`);
  const sentFile = await fetch(`${URL}/api/upload?question=${encodeURIComponent(q1.id)}&name=Remove`, { method: "POST", headers: { cookie }, body: "Remove" });
  check(sentFile.status >= 400 && !!(await openChange()), `nor does a file sent as its answer (${sentFile.status})`);
  const yes = await reply(q1, "Remove");
  check(yes.status === 200 && !(await keyOf("OLD_ONE")) && !(await keyOf("OLD_TWO")) && !!(await keyOf("KEPT_KEY")), `your yes removes those two and nothing else (${yes.status} ${yes.raw.slice(0, 80)})`);
  const told = await until(async () => { const t = await inbox(); return t.includes("OLD_ONE") ? t : null; });
  check(/Done: OLD_ONE and OLD_TWO are no longer in their Vault/.test(told || ""), `and the agent hears it's done (${(told || "").slice(0, 140)})`);
  check((await change({ change: "remove", names: ["OLD_ONE"] })).error && (await change({ change: "remove", names: ["KEPT_KEY", "NOPE"] })).error && (await change({ change: "rename", names: ["KEPT_KEY"], to: "STRIPE_TEST_KEY" })).error && !(await openChange(600)), "a key that isn't there, or a name that's taken, is refused before you're asked");

  await change({ change: "remove", names: ["KEPT_KEY"] });
  check((await reply(await openChange(), "Keep")).status === 200 && !!(await keyOf("KEPT_KEY")), "Keep keeps the key");
  const kept2 = await until(async () => { const t = await inbox(); return t.includes("KEPT_KEY") ? t : null; });
  check(/Nothing changed/.test(kept2 || "") && !/Decide yourself/.test(kept2 || ""), `and the agent hears nothing changed (${(kept2 || "").slice(0, 140)})`);
  const again2 = await change({ change: "remove", names: ["KEPT_KEY"] });
  check(/said no/.test(again2.text) && !(await openChange(600)), "asking the same again, it hears you said no, and you aren't asked");
  await me.post(`/api/sessions/${encodeURIComponent(thread)}/messages`, { text: "ok, remove KEPT_KEY after all" });
  check(!!(await until(async () => /^Asked/.test((await change({ change: "remove", names: ["KEPT_KEY"] })).text), 8000)), "once you've written to it, it may ask again");
  const q3 = await openChange();
  const keptId = (await keyOf("KEPT_KEY")).id;
  await sleep(20);
  await me.post(`/api/vault/${keptId}/replace`, { value: V3 });
  const stale = await reply(q3, "Remove");
  check(stale.status === 409 && /changed after this was asked/.test(stale.error || stale.raw) && !!(await keyOf("KEPT_KEY")), `a key you've given a new value since isn't removed by an old question (${stale.status} ${stale.raw.slice(0, 120)})`);
  await me.post(`/api/questions/${q3.id}/answer`, { skip: true });

  await change({ change: "rename", names: ["KEPT_KEY"], to: "KEPT_LIVE_KEY" });
  check((await keyOf("KEPT_KEY"))?.id === keptId && (await reply(await openChange(), "Rename")).status === 200 && (await keyOf("KEPT_LIVE_KEY"))?.id === keptId && !(await keyOf("KEPT_KEY")), "a rename waits for your yes, and keeps the key");
  await change({ change: "note", names: ["KEPT_LIVE_KEY"], to: "Live\nmode" });
  const q4 = await openChange();
  check(q4.preview === "Live mode" && (await keyOf("KEPT_LIVE_KEY")).note === "Spare" && (await reply(q4, "Change note")).status === 200 && (await keyOf("KEPT_LIVE_KEY")).note === "Live mode", "so does a note, which the question shows whole");
  const wants = await change({ change: "replace", names: ["KEPT_LIVE_KEY"], why: "It holds the command, not the key." });
  const q5 = await openChange();
  check(q5?.kind === "secret" && q5.key === "vault:KEPT_LIVE_KEY" && q5.title === "Replace KEPT_LIVE_KEY in your Vault?" && !wants.error, "a new value is asked for with the box for a key");
  check((await me.post(`/api/questions/${q5.id}/answer`, { value: V1 })).status === 400 && (await me.post(`/api/questions/${q5.id}/secret`, { value: V1, replace: true })).status === 200, "which takes what you paste into your Vault, and not into the answer");
  check(await until(() => vault(["run", "KEPT_LIVE_KEY", ...node(`process.exit(process.env.KEPT_LIVE_KEY === ${JSON.stringify(V1)} ? 0 : 3)`)]).code === 0, 10000), "and the agent's next command has the new value");

  // A question its machine makes up: the words of a change come from the change, and a yes to one with none does nothing.
  const forged = await req("POST", `/api/procs/${PROC}/questions`, { body: { kind: "approve", title: "Lunch at noon?", options: ["Remove", "Keep"], vault: { do: "remove", names: ["KEPT_LIVE_KEY"] } } });
  const q6 = await until(async () => { const side = await me.get("/api/q/side"); return (side.order?.question || []).map((k: string) => side.records[k]).find((q: Json) => q?.title === "Lunch at noon?"); });
  check(!!forged.id && !!q6 && !q6.vault && (await reply(q6, "Remove")).status === 200 && !!(await keyOf("KEPT_LIVE_KEY")), "a plain question that calls itself one carries no change, and a yes to it removes nothing");
  await me.post(`/api/vault/${keptId}/workspaces`, { all: false });
  const away = await change({ change: "remove", names: ["KEPT_LIVE_KEY"] });
  check(away.error && /workspace/.test(away.text) && !(await openChange(600)), `a key for other workspaces isn't this thread's to ask about (${away.text.slice(0, 100)})`);

  // ---------- revealed to its person ----------
  {
    const reveal = (id: string, body: unknown = {}, headers = {}) => req("POST", `/api/vault/${id}/reveal`, { cookie, body, headers });
    const usedBefore = (await me.get("/api/vault")).keys.find((k: Json) => k.id === key.id);
    const shown = await reveal(key.id);
    check(shown.status === 200 && shown.value === V1, "with no passkey, the page gets a key's value when its person asks");
    check((await req("POST", `/api/vault/${key.id}/reveal`, { body: {} })).status >= 401 && (await reveal("nope")).status === 404, "nobody signed out does, and there's none for a key that isn't there");
    const other = (await req("POST", "/api/auth/test-person", { body: { username: "wren" } })).cookie;
    const theirs = await req("POST", `/api/vault/${key.id}/reveal`, { cookie: other, body: {} });
    check(theirs.status >= 400 && !theirs.raw.includes(V1), `nor does someone else (${theirs.status})`);
    const line = (await me.get(`/api/vault/${key.id}/log`)).log[0];
    const usedAfter = (await me.get("/api/vault")).keys.find((k: Json) => k.id === key.id);
    check(line.how === "reveal" && !line.agent && usedAfter.uses === usedBefore.uses && usedAfter.last.at === usedBefore.last.at, `it's in the key's log, and isn't a use (${JSON.stringify(line)})`);
    const phone = makePasskey(-7, "phone");
    const o = await me.post("/api/passkeys/options");
    await me.post("/api/passkeys", { id: phone.record.id, alg: phone.record.alg, spki: phone.record.spki, name: "phone", clientDataJSON: Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: o.challenge, origin: `http://localhost:${PORT}` })).toString("base64url") });
    const toSign = await reveal(key.id, {}, { origin: URL });
    check(toSign.status === 428 && !toSign.raw.includes(V1) && toSign.sign?.kind === "vault.reveal" && toSign.sign.key === key.id && toSign.keys?.[0] === phone.record.id, "with a passkey, it answers with what to sign, and no value");
    check(["machine", "cid", "expires"].every((k) => typeof toSign.sign[k] === "string") && !!toSign.sign.args, "in a command's shape, which an app that doesn't know this kind signs once it has asked");
    const sign = (e: Json) => ({ signed: { envelope: e, sig: signPayload(phone, e, { origin: URL, rpId: "127.0.0.1" }) } });
    const stripe = (await me.get("/api/vault")).keys.find((k: Json) => k.name === "STRIPE_TEST_KEY");
    const yes = sign(toSign.sign);
    const elsewhere = await reveal(stripe.id, yes, { origin: URL });
    check(elsewhere.status === 403 && !elsewhere.value, "a yes for one key shows no other");
    check((await reveal(key.id, yes, { origin: URL })).value === V1, "signed, it's the value");
    const twice = await reveal(key.id, yes, { origin: URL });
    check(twice.status === 403 && !twice.raw.includes(V1), "once: the same yes doesn't show it again");
  }

  // ---------- replaced, removed ----------
  check((await me.post(`/api/vault/${key.id}/replace`, { value: V2 })).status === 200, "the key is replaced");
  const fresh = await until(() => vault(["run", "OPENAI_API_KEY", ...node(`process.exit(process.env.OPENAI_API_KEY === ${JSON.stringify(V2)} ? 0 : 3)`)]).code === 0, 10000);
  check(fresh, "the machine drops what it held: the next command has the new value");
  check((await me.post(`/api/vault/${key.id}/remove`)).status === 200, "the key is removed");
  const gone = await until(() => vault(["run", "OPENAI_API_KEY", "--", "true"]).code === 125, 10000);
  check(gone, "and no command gets it any more");
  check((await me.get(`/api/vault/${key.id}/log`)).status === 404, "its log goes with it from the page");

  // ---------- nothing on disk ----------
  const files: string[] = [];
  (function walk(d: string) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name));
  })(HOME);
  const holding = files.filter((f) => [V1, V2, V3, V4].some((v) => fs.readFileSync(f).includes(v)));
  check(!holding.length, `no file in the data folder holds a value, the database and its log included (${holding.map((f) => path.relative(HOME, f)).join(", ")})`);

  // ---------- what goes up ----------
  // A value the machine handed out, in what the thread says: its page has the mark (the machine's own copy is its own).
  const sent = await req("POST", `/api/procs/${PROC}/messages`, { body: { from: "human", via: "terminal", text: `Use ${V2} for the eval, then tell me how it went` } });
  check(sent.status === 200, "the person says a value in the thread, from its terminal");
  const seen = await until(async () => {
    const q = await me.get(`/api/q/thread/${encodeURIComponent(thread)}?n=20`);
    return q.raw.includes("for the eval") ? q.raw : null;
  });
  check(!!seen && !seen.includes(V2) && seen.includes("[redacted: OPENAI_API_KEY]"), `a value handed out reaches the page as its mark (${(seen || "").match(/Use .{0,50}/)?.[0]})`);
} finally {
  server.kill();
  fs.rmSync(readDir, { recursive: true, force: true });
}

// ---------- looked for in what's about to go where others see it (server/public-site.ts) ----------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-vault-holds-"));
  const storage = new Storage(path.join(dir, "v.db"));
  const mine = createVault({ storage, secrets: createSecrets(newKey()) });
  const value = 'pk"<live>&0123456789+/x';
  mine.add("u-1", { name: "SHOP_KEY", value });
  mine.add("u-1", { name: "SHORT", value: "abc" });
  const found = (text: string, who = "u-1") => mine.holds(who, [text]).names.join();
  const ways = { "as it is": value, "in JSON": JSON.stringify({ a: value }), "in HTML": value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"), "in an address": encodeURIComponent(value), "in base64": Buffer.from(`xy${value}z`).toString("base64") };
  for (const [how, text] of Object.entries(ways)) check(found(`before ${text} after`) === "SHOP_KEY", `a key's value ${how} is found, by the key's name alone`);
  check(found("nothing here, abc") === "" && found(value, "u-2") === "", "nothing is found where there's none, for a value too short, or for someone else's key");
  const other = createVault({ storage, secrets: createSecrets(newKey()) });
  check(other.holds("u-1", [value]).unread.join() === "SHOP_KEY,SHORT" && !other.holds("u-1", [value]).names.length, "with another secret key, the keys that couldn't be looked for are named");
  storage.close?.();
  fs.rmSync(dir, { recursive: true, force: true });
}
if (failures) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
process.exit(0);
