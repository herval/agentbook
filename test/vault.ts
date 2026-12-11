#!/usr/bin/env node
// Vault (design/vault.md, step 1): a person's keys, which their agents use by name through `agentbook-cli vault run`
// and never see. A value is sealed on its own and never shown again; a command gets the keys in its environment, and
// what it prints has each one masked (as it is, split across writes, in base64 and URL-encoded), its exit code kept;
// only a caller with the machine's key gets one; every handout is logged; a replaced key reaches the machine at once;
// and a value handed out is masked in what goes up, shape or none. The brief and ab_vault name the keys, never a value.
// Run: node test/vault.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";
import { createSecrets, newKey } from "../server/secrets.ts";
import { learnHanded, maskHandedDeep, redactDeep } from "../plugin/cli/redact.ts";
import { formsOf } from "../plugin/cli/vault-mask.ts";
import { hintOf, nameError, parseEnv } from "../plugin/shared/vault.ts";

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
  const holding = files.filter((f) => fs.readFileSync(f).includes(V1) || fs.readFileSync(f).includes(V2));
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
}
if (failures) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
process.exit(0);
