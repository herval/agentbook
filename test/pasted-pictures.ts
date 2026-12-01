#!/usr/bin/env node
// A picture pasted into a prompt in Claude Code's terminal shows on the thread with the message, as one sent from the
// page does. The prompt hook has the text only ("[Image #1] what's this?"): the picture is in the session's
// transcript, which Claude Code writes as the hook returns or a moment after. A message sent mid-turn is in it
// another way (a queued_command attachment), and gets its pictures the same.
// Run: node test/pasted-pictures.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-pasted-"));
const PORT = testPort(5300);
const URL = `http://127.0.0.1:${PORT}`;
const env = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(PORT),
  AGENTBOOK_URL: URL,
  AGENTBOOK_CODEX: "0",
  AGENTBOOK_HERMES: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: "/usr/bin/false",
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  CLAUDE_PLUGIN_ROOT: ROOT,
  CLAUDE_CODE_ENTRYPOINT: "cli",
  AGENTBOOK_RUNTIME_MS: "300",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "CLAUDE_JOB_DIR", "CLAUDE_PID", "ZDOTDIR"]) delete env[k];
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });
const ID = "pasted-1";
const T = path.join(HOME, "claude", "projects", "-dev-app", `${ID}.jsonl`);
fs.mkdirSync(path.dirname(T), { recursive: true });
fs.writeFileSync(T, "");

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 8000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
};
let COOKIE = "";
const call = (p: string) => fetch(URL + p, { headers: { cookie: COOKIE } });
const hook = (event: string, input: Json) => spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify({ cwd: project, session_id: ID, transcript_path: T, ...input }), env: { ...env, AGENTBOOK_PID: "7100" }, encoding: "utf8", timeout: 15000 });
const said = async (text: string) => {
  const d: Json = await (await call(`/api/sessions/${ID}`)).json();
  return ((d.messages || []) as Json[]).find((m) => m.from === "human" && m.text === text) || null;
};
const append = (e: Json) => fs.appendFileSync(T, `${JSON.stringify({ sessionId: ID, cwd: project, timestamp: new Date().toISOString(), ...e })}\n`);
const picture = (bytes: Buffer, type = "image/png") => ({ type: "image", source: { type: "base64", media_type: type, data: bytes.toString("base64") } });
// Small enough, and different from each other: what's kept is compared byte for byte.
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("first picture")]);
const JPG = Buffer.concat([Buffer.from("ffd8ffe0", "hex"), Buffer.from("second picture")]);
const MID = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("sent mid-turn")]);

const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
try {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(URL + "/api/health")).ok) break;
    } catch {}
    await sleep(100);
  }
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];

  hook("SessionStart", { source: "startup" });
  // The hook first, then the transcript, as Claude Code may write it.
  const asked = "[Image #1] [Image #2] what's in these?";
  hook("UserPromptSubmit", { prompt: asked });
  await sleep(300);
  append({ type: "user", uuid: "u1", message: { role: "user", content: [{ type: "text", text: asked }, picture(PNG), picture(JPG, "image/jpeg")] } });
  const m = await until(async () => {
    const x = await said(asked);
    return x?.files?.length ? x : null;
  });
  check(m?.files?.map((f: Json) => f.name).join(",") === "image-1.png,image-2.jpg", `a prompt's pasted pictures go on its message, named by their number in it (${JSON.stringify(m?.files)})`);
  const bytes = await Promise.all((m?.files || []).map(async (f: Json) => Buffer.from(await (await call(`/api/files/${f.id}`)).arrayBuffer())));
  check(bytes.length === 2 && bytes[0].equals(PNG) && bytes[1].equals(JPG), "and open as what was pasted");

  // Mid-turn: Claude Code hands it over as an attachment, not a prompt of its own.
  const more = "[Image #3] and this one";
  hook("UserPromptSubmit", { prompt: more });
  append({ type: "attachment", uuid: "a1", attachment: { type: "queued_command", prompt: [{ type: "text", text: more }, picture(MID)], commandMode: "prompt", origin: { kind: "human" } } });
  const m2 = await until(async () => {
    const x = await said(more);
    return x?.files?.length ? x : null;
  });
  check(m2?.files?.map((f: Json) => f.name).join(",") === "image-3.png", `one sent mid-turn gets its picture too (${JSON.stringify(m2?.files)})`);
  const mid = m2?.files?.[0] ? Buffer.from(await (await call(`/api/files/${m2.files[0].id}`)).arrayBuffer()) : null;
  check(mid?.equals(MID), "the one sent mid-turn");
  check((await said(asked))?.files?.length === 2, "and the first message keeps only its own");

  // A prompt with no picture pasted gets none, even saying "[Image #1]" (pasted on another turn, or typed).
  const typed = "what was in [Image #1] again?";
  hook("UserPromptSubmit", { prompt: typed });
  append({ type: "user", uuid: "u2", message: { role: "user", content: typed } });
  await sleep(2500);
  const m3 = await said(typed);
  check(m3 && !m3.files?.length, "a prompt that only names a picture gets none");
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
