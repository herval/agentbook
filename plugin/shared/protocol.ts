// How agentbook-cli and agentbook-server talk:
// - ops: a machine's news, up. Numbered by the CLI, idempotent, acknowledged by the server. Most are its store's
//   own ops under the names below; the server applies them to what it keeps for that machine.
// - info: what a machine knows right now and the page shows (its folders, what each post is doing this moment,
//   each agent's models and routines). Sent when it changes; each one replaces the last.
// - commands: what someone did on the page, down. A closed list of kinds, each with a schema. The CLI refuses
//   anything else. Two run a shell: post.run, only a code block that's in the message it names, and term.open, its
//   owner's own shell, which they type into.
// - reads: what only the machine knows, fetched when someone looks, and kept by the server for a while.
// Every schema is checked on both sides: the server checks a machine's ops, the CLI the server's commands.

export const PROTOCOL = 1;
// The oldest agentbook-cli a server talks to: an older one is told to update, rather than half working.
export const MIN_PROTOCOL = 1;

import type { State } from "./types.ts";
import type { OpKind, OpOf } from "./ops.ts";
import { INSTALLABLE, CHANNELED, UPDATABLE } from "./runtimes.ts";
import { MAKERS } from "./bots.ts";
import { DRAFT_BYTES, PIPELINE_BYTES } from "./pipeline-draft.ts";
import { COURSE_BYTES } from "./pipelines.ts";
import { GOAL_MAX } from "./goals.ts";
import { PROVIDERS, SIGN_IN } from "./runtime-providers.ts";

/* ---------- schemas ---------- */

// A field: "string", "number", "boolean", "object", "array", "any", or { type, max, enum, items, fields, optional,
// nullable }. A name ending in "?" is optional. Strings and arrays have a size limit (`max`); objects and arrays
// of objects are limited as JSON (`bytes`).
// What typeOf says a value is.
export type FieldType = "string" | "number" | "boolean" | "object" | "array" | "any" | "null";
// A spec's `type` can be a list of them (any one will do); an array's `items` and an object's `values` check each
// one; `fields` an object's fields, with `extra` for one they don't name.
export interface Spec {
  type: FieldType | FieldType[];
  max?: number;
  bytes?: number;
  enum?: readonly unknown[];
  nullable?: boolean;
  items?: Spec;
  values?: Spec;
  fields?: Fields;
  extra?: Extra;
}
export type Fields = Record<string, Spec | FieldType>;
// What check does with a field the schema doesn't name.
export type Extra = "refuse" | "drop";
// What an op makes that the page gives an id of its own (server/relay.ts), by the op's fields that name it.
interface Makes {
  session_id?: string | null;
  proc?: string;
  agent?: string;
  lid?: string;
  qid?: string;
  fid?: string;
  mid?: string;
}
// An op kind: the store op it is (`t`), its fields, what it makes, and whether it's a post's work or the gate's audit
// (kept apart from the machine's store).
export interface OpSpec {
  t: OpKind;
  fields: Fields;
  makes?: (op: Makes) => [kind: string, local: string | undefined][];
  work?: boolean;
  audit?: boolean;
}
// A command or a read: its fields, whether it steers the machine, how long it waits, whether it carries a secret or
// is only of use now; a read's `owner` (only its machine's owner may) and how long its answer is kept. `kept`: the
// server's own bookkeeping of where a thread is (its task, group, page), never something its person sent it, so no
// thread shows it as waiting for its machine.
export interface CommandSpec {
  fields: Fields;
  steer?: boolean;
  // Signed in its own args, by your passkey, which the machine checks whoever hands it on (mesh.hubs): not steering,
  // so no owner's signature on the command itself.
  signed_inside?: boolean;
  expires?: number;
  secret?: boolean;
  now?: boolean;
  kept?: boolean;
  // Its answer is the person's own writing, from elsewhere: the machine doesn't note it down with what it did.
  unkept?: boolean;
  owner?: boolean;
  keep?: "last" | "forever";
  // Its answer has a secret in it (a bot's new key): the machine never writes that down (uplink.ts).
  answers_secret?: boolean;
}
const S = (max = 2000): Spec => ({ type: "string", max });
const N: Spec = { type: "number" };
const B: Spec = { type: "boolean" };
const ANY = (bytes = 64 * 1024): Spec => ({ type: "any", bytes });
const OBJ = (bytes = 64 * 1024): Spec => ({ type: "object", bytes });
// What the work a lead booked waits for next (goals.ts's BookedNext).
const NEXT: Spec = { type: "object", fields: { "day?": S(10), "for?": S(80), text: S(300) }, nullable: true };
// A routine's OK, signed by its owner's passkey, that its runs carry.
const OK = OBJ(64 * 1024);
// (`wrote`, in place of an OK: the run's prompt is one the agent it's for wrote itself, on that machine, which has it on
// record: gate.ts.)
const ARR = (items: Spec, max = 100, bytes = 256 * 1024): Spec => ({ type: "array", items, max, bytes });
const ID = S(300);
// The threads an op's words name, pinned as they were written (pinsOf in reducers/sessions.ts): name -> thread id.
const PINS: Spec = { type: "object", values: ID, bytes: 16 * 1024 };
// A routine's run, on what it started (a launch, a message): the routine, by its id and name (routines.ts).
const ROUTINE_REF: Spec = { type: "object", fields: { id: S(100), name: S(200), "why?": S(20) }, nullable: true };
// A peer-to-peer ping between agents sharing a thread.
const PING_REF: Spec = { type: "object", fields: { id: ID, from_post: ID, from_label: S(80), from_agent: S(80), hop: N, "max_hops?": N, "admin?": ID, "lead?": ID, "starter?": ID }, nullable: true };
// A hook of the thread's own that woke it (ab_when, hooks.ts): which, and whether its deadline passed instead.
const POLL_WAKE: Spec = { type: "object", fields: { id: ID, what: S(10), "from?": { type: "string", max: 120, nullable: true }, "title?": { type: "string", max: 300, nullable: true } }, nullable: true };
const HOOK_WAKE: Spec = { type: "object", fields: { id: ID, "expired?": B }, nullable: true };
// What it waited for (HookWait), for the page. A field a newer machine adds is dropped, not the message with it.
const HOOK_WAIT: Spec = { type: "object", fields: { on: S(20), until: S(40), "all?": B, subjects: ARR({ type: "object", fields: { key: S(1000), label: S(300) }, extra: "drop" }, 50), "by?": S(40), "say?": { type: "string", max: 4000, nullable: true } }, extra: "drop", nullable: true };
// A code block run from a message (post.run): how much of it there may be, how much of what it printed is kept with
// the post, and how a run stands.
export const RUN_CODE_MAX = 20000;
export const RUN_OUT_MAX = 64 * 1024;
export const RUN_STATES = ["running", "done", "stopped", "failed"];

// What typeof says, with null and lists apart.
type TypeName = FieldType | "bigint" | "symbol" | "undefined" | "function";
const typeOf = (v: unknown): TypeName => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);
// What typeOf calls an object: one that isn't null or a list.
const isObject = (v: unknown): v is Record<string, unknown> => typeOf(v) === "object";
const size = (v: unknown): number => {
  try {
    return Buffer.byteLength(JSON.stringify(v) || "");
  } catch {
    return Infinity;
  }
};

// Whether `value` matches `schema` (fields of an object): an error in words, or null. `extra`: what to do with a
// field the schema doesn't name: "refuse" (commands), or "drop" (ops, so a newer CLI can talk to an older server).
export function check(fields: Fields, value: unknown, { extra = "refuse", where = "" }: { extra?: Extra; where?: string } = {}): string | null {
  if (!isObject(value)) return `${where || "it"} isn't an object`;
  for (const key of Object.keys(value)) {
    if (fields[key] || fields[`${key}?`]) continue;
    if (extra === "drop") delete value[key];
    else return `${where}${key} isn't something it takes`;
  }
  for (const [name, spec0] of Object.entries(fields)) {
    const optional = name.endsWith("?");
    const key = optional ? name.slice(0, -1) : name;
    const spec: Spec = typeof spec0 === "string" ? { type: spec0 } : spec0;
    const v = value[key];
    if (v === undefined || (v === null && (optional || spec.nullable))) {
      if (!optional && v === undefined) return `${where}${key} is missing`;
      continue;
    }
    const err = checkValue(spec, v, `${where}${key}`);
    if (err) return err;
  }
  return null;
}

// A spec's `type` can be a list of them (any one of them will do); an object's `values` checks each of its values (a
// map, by id); and a record's `extra` is what its `fields` do with one they don't know, as check's.
function checkValue(spec: Spec, v: unknown, where: string): string | null {
  const t = typeOf(v);
  if (spec.type === "any") return spec.bytes && size(v) > spec.bytes ? `${where} is too big` : null;
  const one = Array.isArray(spec.type) ? spec.type.find((x) => x === t) : null;
  if (Array.isArray(spec.type)) return one ? checkValue({ ...spec, type: one }, v, where) : `${where} should be ${spec.type.map((x) => (x === "array" ? "a list" : `a ${x}`)).join(" or ")}`;
  if (spec.type !== t) return `${where} should be ${spec.type === "array" ? "a list" : `a ${spec.type}`}`;
  if (typeof v === "string" && v.length > (spec.max ?? 2000)) return `${where} is too long`;
  if (typeof v === "number" && !Number.isFinite(v)) return `${where} isn't a number`;
  if (spec.enum && !spec.enum.includes(v)) return `${where} isn't one of ${spec.enum.join(", ")}`;
  if (Array.isArray(v)) {
    if (v.length > (spec.max ?? 100)) return `${where} has too many`;
    if (spec.bytes && size(v) > spec.bytes) return `${where} is too big`;
    if (spec.items) {
      for (let i = 0; i < v.length; i++) {
        const err = spec.items.fields ? check(spec.items.fields, v[i], { extra: spec.items.extra || "refuse", where: `${where}[${i}].` }) : checkValue(spec.items, v[i], `${where}[${i}]`);
        if (err) return err;
      }
    }
  }
  if (isObject(v)) {
    if (spec.bytes && size(v) > spec.bytes) return `${where} is too big`;
    if (spec.fields) return check(spec.fields, v, { extra: spec.extra || "refuse", where: `${where}.` });
    if (spec.values) {
      for (const [k, x] of Object.entries(v)) {
        const err = spec.values.fields ? check(spec.values.fields, x, { extra: spec.values.extra || "refuse", where: `${where}.${k}.` }) : checkValue(spec.values, x, `${where}.${k}`);
        if (err) return err;
      }
    }
  }
  return null;
}

/* ---------- ops: a machine's news ---------- */

// Each op kind: the store op it is (`t`), and its fields. A machine's ids are its own: the server keeps each
// machine's things apart, and gives the page an id for each one it makes (`makes`): the same, unless another
// machine has it already, when it gets the machine's name in front (server/relay.ts).
const POST_FIELDS = {
  "proc?": S(120),
  "agent?": S(120),
  "agent_name?": S(80),
  "kind?": S(40),
  "label?": S(40),
  "named?": B,
  "session_id?": { type: "string", max: 200, nullable: true },
  "transcript?": { type: "string", max: 2000, nullable: true },
  "cwd?": { type: "string", max: 2000, nullable: true },
  "root?": { type: "string", max: 2000, nullable: true },
  "repo?": { type: "string", max: 300, nullable: true },
  "branch?": { type: "string", max: 300, nullable: true },
  "pid?": { type: "any", bytes: 40 },
  "host?": { type: "string", max: 200, nullable: true },
  "channel?": B,
  "launch?": { type: "string", max: 300, nullable: true },
  "cloud?": { type: "string", max: 40, nullable: true },
  // Claude Desktop ("desktop") or VS Code ("vscode"), where what's typed into it is typed.
  "app?": { type: "string", enum: ["desktop", "vscode"], nullable: true },
  "url?": { type: "string", max: 2000, nullable: true },
  "prompt?": { type: "string", max: 12000, nullable: true },
  "started?": S(40),
  "updated?": S(40),
} satisfies Fields;

// (A literal, so that the check below sees each op's own fields.)
const SPECS = {
  "post.hello": { t: "session.hello", fields: POST_FIELDS, makes: (op) => [["post", op.session_id || op.proc], ["agent", op.agent]] },
  "post.status": { t: "session.status", fields: { post: ID, "state?": S(40), "text?": S(400), "turn?": S(10), "transcript?": S(2000), "failed?": { type: "string", max: 40, nullable: true }, "app?": { type: "string", enum: ["desktop", "vscode"] } } },
  "post.gone": { t: "session.gone", fields: { post: ID, "reason?": S(200), "ended?": S(40), "rests?": B } },
  "post.sleep": { t: "session.sleep", fields: { post: ID, "reason?": S(200) } },
  "post.post": { t: "session.post", fields: { post: ID, "title?": S(200), "text?": { type: "string", max: 8000, nullable: true }, "rename?": B, "pins?": PINS } },
  "post.update": { t: "session.update", fields: { post: ID, text: S(600), "link?": { type: "string", max: 2000, nullable: true }, "changes?": OBJ(16 * 1024), "pr?": OBJ(4096), "notify?": B, "sub?": OBJ(512), "pins?": PINS } },
  // What it waits for with ab_when (hooks.ts): a hook made, or one gone. The server fires them (server/api/hooks.ts).
  "post.when": { t: "session.when", fields: { post: ID, "hook?": OBJ(16 * 1024), "id?": S(40), "off?": S(10) } },
  "post.pr": { t: "session.pr", fields: { post: ID, url: S(500), "number?": N, "repo?": S(300), "how?": S(20), "at?": S(40), "off?": B, "gh?": { type: "object", bytes: 32 * 1024, nullable: true } } },
  "post.attach": { t: "session.attach", fields: { post: ID, key: S(60), "type?": S(20), "title?": S(200), "data?": OBJ(512 * 1024), "remove?": B } },
  // How its turn went, to show on the reply that ends it: its verdict, what it didn't check, what it
  // made. Each part replaces what the turn had of it; the reply takes them all (message.add).
  "post.shape": { t: "session.shape", fields: { post: ID, shape: OBJ(96 * 1024), "pins?": PINS } },
  "post.where": { t: "session.where", fields: { post: ID, "cwd?": S(2000), "root?": S(2000), "repo?": S(300), "branch?": { type: "string", max: 300, nullable: true } } },
  "post.landed": { t: "session.landed", fields: { post: ID, branch: S(300) } },
  "post.skills": { t: "session.skills", fields: { post: ID, skills: ARR(OBJ(8192), 400, 512 * 1024) } },
  // The MCP servers it had (McpServerSeen), as its runtime last listed them.
  "post.mcps": { t: "session.mcps", fields: { post: ID, mcps: ARR(OBJ(2048), 300, 256 * 1024) } },
  "post.model": { t: "session.model", fields: { post: ID, model: { type: "string", max: 80, nullable: true } } },
  "post.mode": { t: "session.mode", fields: { post: ID, "pick?": { type: "string", enum: ["ask", "auto", "plan", "full"], nullable: true }, "mode?": { type: "string", enum: ["ask", "auto", "plan", "full"] }, "admin?": B, "admin_in?": B, "admin_own?": B } },
  "post.effort": { t: "session.effort", fields: { post: ID, "pick?": { type: "string", max: 20, nullable: true }, "effort?": S(20) } },
  // Who took it over when its agent couldn't go on (shared/fallbacks.ts); null once it's switched back.
  "post.fallback": { t: "session.fallback", fields: { post: ID, fallback: { type: "object", bytes: 4096, nullable: true } } },
  // Its goal (shared/goals.ts), as that stands now; null once it has none.
  "post.goal": { t: "session.goal", fields: { post: ID, goal: { type: "object", bytes: 48 * 1024, nullable: true } } },
  // What the work it booked waits for next, as its machine has it from its server (the command of that name): so the server
  // sees when that isn't what it is now.
  "post.booked": { t: "session.booked", fields: { post: ID, next: NEXT } },
  // The pipeline's run it stands for (shared/pipelines.ts's PipelineCourse).
  "post.pipeline": { t: "session.pipeline", fields: { post: ID, pipeline: OBJ(COURSE_BYTES) } },
  // The thread it was started from: a Claude Desktop session another one started (cli/desktop.ts).
  "post.from": { t: "session.from", fields: { post: ID, started_from: ID } },
  // A copy of its conversation Claude Code started on a resume (`copy`, its session id or the start of it): it's this
  // post, and with `follow` the post goes on in it.
  "post.fold": { t: "session.fold", fields: { post: ID, copy: ID, "follow?": B, "session_id?": S(200) } },
  // Its queue held: "stopped" (you stopped it), "ended" (its session ended), "you" (you paused it), or null.
  "post.paused": { t: "session.paused", fields: { post: ID, paused: { type: "string", max: 20, nullable: true } } },
  // Its person stopped following it, or follows it again: nothing of it comes from its machine while it's off.
  "post.off": { t: "session.off", fields: { post: ID, off: B } },
  "post.snapshot": { t: "session.snapshot", fields: { post: ID, "ai_title?": { type: "string", max: 400, nullable: true }, "rename?": B, "model?": { type: "string", max: 120, nullable: true }, "plan?": ANY(128 * 1024), "stats?": ANY(16 * 1024), "context?": ANY(16 * 1024), "skill_uses?": ANY(64 * 1024), "mcp_uses?": ANY(64 * 1024), "started?": S(40), "prs?": OBJ(64 * 1024), "loops?": ARR(OBJ(64 * 1024), 100, 512 * 1024) } },
  "agent.hello": { t: "agent.hello", fields: { agent: ID, "agent_name?": S(80), "kind?": S(40), "host?": { type: "string", max: 200, nullable: true }, "version?": S(40), "config_dir?": S(4096) }, makes: (op) => [["agent", op.agent]] },
  "agent.fallbacks": { t: "agent.fallbacks", fields: { agent: ID, list: ARR(OBJ(1024), 3), auto: B } },
  "agent.remove": { t: "agent.remove", fields: { agent: ID } },
  "agent.gone": { t: "agent.gone", fields: { agent: ID, gone: B } },
  "agent.avatar": { t: "agent.avatar", fields: { agent: ID, avatar: { type: "object", bytes: 4096, nullable: true }, "default?": B } },
  "launch.add": { t: "launch.add", fields: { lid: ID, agent: ID, "root?": { type: "string", max: 2000, nullable: true }, "branch?": { type: "string", max: 300, nullable: true }, "prompt?": S(12000), "files?": ARR(ID, 50), "post?": { type: "string", max: 300, nullable: true }, "resume?": B, "named?": B, "teleport?": { type: "string", max: 200, nullable: true }, "visibility?": { type: "string", max: 20, nullable: true }, "cloning?": { type: "string", max: 300, nullable: true }, "step?": { type: "string", max: 200, nullable: true }, "task?": { type: "string", max: 600, nullable: true }, "page?": { type: "string", max: 120, nullable: true }, "cwd?": { type: "string", max: 2000, nullable: true }, "model?": { type: "string", max: 80, nullable: true }, "effort?": { type: "string", max: 20, nullable: true }, "mode?": { type: "string", max: 10, nullable: true }, "group?": { type: "string", max: 120, nullable: true }, "routine?": ROUTINE_REF, "noted?": B, "own?": S(12000), "user?": { type: "string", max: 80, nullable: true }, "started_from?": ID, "over?": ID, "admin?": B, "admin_in?": B, "goal?": S(GOAL_MAX * 2), "side_of?": ID }, makes: (op) => [["launch", op.lid]] },
  "launch.cloned": { t: "launch.cloned", fields: { lid: ID } },
  // What a start is doing before its session is up ("Making its worktree"), and how far it got: `done` of `total`
  // files. A null step: it's starting its session.
  "launch.step": { t: "launch.step", fields: { lid: ID, step: { type: "string", max: 200, nullable: true }, "done?": N, "total?": N } },
  "launch.started": { t: "launch.started", fields: { lid: ID, session: S(200) } },
  "launch.retry": { t: "launch.retry", fields: { lid: ID, "mode?": { type: "string", enum: ["ask", "auto", "plan", "full"], nullable: true } } },
  "launch.failed": { t: "launch.fail", fields: { lid: ID, error: S(2000) } },
  "question.ask": { t: "question.ask", fields: { post: ID, qid: ID, "kind?": S(20), title: S(600), "detail?": S(2000), "preview?": S(8000), "options?": ARR(OBJ(1024), 8), "default?": { type: "string", max: 400, nullable: true }, "until?": { type: "string", max: 40, nullable: true }, "key?": { type: "string", max: 120, nullable: true }, "request_id?": { type: "string", max: 40, nullable: true }, "tool_name?": { type: "string", max: 120, nullable: true }, "hook?": B, "blocks?": B, "other?": B, "always?": { type: "string", max: 200, nullable: true }, "session?": { type: "string", max: 200, nullable: true }, "mcp?": OBJ(32768), "vault?": OBJ(4096), "sub?": OBJ(512), "lead?": ID, "goal_steps?": ARR(OBJ(1024), 20), "web?": { type: "object", bytes: 4096, nullable: true }, "fields?": ARR(OBJ(16 * 1024), 8), "pins?": PINS }, makes: (op) => [["question", op.qid]] },
  // One its thread's lead was asked first (shared/goals.ts) is its person's to answer now.
  "question.pass": { t: "question.pass", fields: { post: ID, qid: ID } },
  "question.answer": { t: "question.answer", fields: { qid: ID, value: { type: "any", bytes: 96 * 1024 }, "answers?": ARR(ANY(16 * 1024), 8), "files?": ARR(OBJ(4096), 8), "by?": S(20), "user?": { type: "string", max: 80, nullable: true }, "file_id?": { type: "string", max: 300, nullable: true }, "file?": { type: "object", bytes: 4096, nullable: true }, "mode?": { type: "string", enum: ["ask", "auto", "plan", "full"] } } },
  "file.add": { t: "file.add", fields: { fid: ID, "post?": { type: "string", max: 300, nullable: true }, from: S(20), name: S(300), "title?": S(300), "size?": N, "stored?": { type: "string", max: 400, nullable: true }, "blob?": { type: "string", max: 80, nullable: true }, "type?": { type: "string", max: 120, nullable: true }, "draft?": B, "embedded?": B, "pending?": B, "silent?": B, "remote?": ANY(4096), "artifact?": { type: "string", max: 300, nullable: true } }, makes: (op) => [["file", op.fid]] },
  "file.size": { t: "file.size", fields: { fid: ID, size: N } },
  "message.add": { t: "message.add", fields: { post: ID, mid: ID, from: S(20), "via?": S(20), "text?": S(16000), "file_id?": { type: "string", max: 300, nullable: true }, "files?": ARR(ID, 50), "when?": S(40), "ext?": { type: "string", max: 300, nullable: true }, "resume?": { type: "string", max: 300, nullable: true }, "routine?": ROUTINE_REF, "ping?": PING_REF, "hook?": HOOK_WAKE, "wait?": HOOK_WAIT, "poll?": POLL_WAKE, "goal?": B, "queue?": B, "command?": S(100), "user?": { type: "string", max: 80, nullable: true }, "own?": S(16000), "launch?": ID, "pins?": PINS }, makes: (op) => [["message", op.mid]] },
  "message.files": { t: "message.files", fields: { post: ID, ext: S(300), files: ARR(ID, 50) } },
  "message.text": { t: "message.text", fields: { post: ID, ext: S(300), text: S(16000) } },
  "message.drop": { t: "message.drop", fields: { post: ID, mids: ARR(ID, 2000, 128 * 1024) } },
  "message.fail": { t: "message.fail", fields: { post: ID, mids: ARR(ID, 200), error: S(2000) } },
  "message.retry": { t: "message.retry", fields: { post: ID, mid: ID } },
  // A queued message going in: it leaves the queue and moves to now.
  "message.release": { t: "message.release", fields: { post: ID, mid: ID } },
  "file.blob": { t: "file.blob", fields: { fid: ID, blob: S(80), "size?": N } },
  // A post's work (step 2): what the server keeps so a post shows whole while its machine is off. Kept apart
  // from the machine's store (server/work.ts).
  "post.steps": { t: "post.steps", work: true, fields: { post: ID, from: N, steps: ARR(OBJ(256 * 1024), 20000, 32 * 1024 * 1024), total: N, "plan?": { type: "any", bytes: 128 * 1024 }, "turn?": N } },
  "post.images": { t: "post.images", work: true, fields: { post: ID, step: S(200), images: ARR({ type: "object", fields: { sha: S(80), type: S(80), "size?": N } }, 50) } },
  "post.changes": { t: "post.changes", work: true, fields: { post: ID, scope: S(240), data: { type: "any", bytes: 32 * 1024 * 1024 } } },
  // The tokens its agent used, by the hour and the model (tokens.ts): all of them each time.
  "post.spent": { t: "post.spent", work: true, fields: { post: ID, hours: OBJ(1024 * 1024) } },
  // A picture its agent named by its path on the machine (`url`, as written): its bytes (a blob), or why not.
  "post.picture": { t: "post.picture", work: true, fields: { post: ID, url: S(2000), "sha?": S(80), "type?": S(80), "size?": N, "status?": N, "error?": S(600) } },
  // A code block of one of its messages, run (post.run): how its latest run went, as it starts and as it ends, with
  // the end of what it printed. What it prints meanwhile goes up with the post's info (`runs`).
  "post.run": { t: "session.run", fields: { post: ID, mid: ID, block: N, state: { type: "string", enum: RUN_STATES }, "by?": { type: "string", max: 80, nullable: true }, "started?": S(40), "ended?": { type: "string", max: 40, nullable: true }, "exit?": { type: "number", nullable: true }, "signal?": { type: "string", max: 20, nullable: true }, "out?": S(RUN_OUT_MAX + 100), "cut?": B, "error?": { type: "string", max: 600, nullable: true } } },
  // What the machine's gate did with a command (step 3): ran it, refused it and why, asked here first. Its own log
  // is on the machine (cli/audit.jsonl); the server keeps the latest for the machine's page, apart from its store.
  "machine.audit": { t: "machine.audit", audit: true, fields: { "cid?": { type: "string", max: 40, nullable: true }, kind: S(80), "by?": { type: "string", max: 80, nullable: true }, outcome: { type: "string", enum: ["ran", "refused", "asked", "approved"] }, "reason?": S(600), "post?": ID, "root?": S(2000), "path?": S(2000) } },
} satisfies Record<string, OpSpec>;
export const OPS: Record<string, OpSpec> = SPECS;
// Each op a machine sends has only fields its type in ops.ts has: a field added here and not there fails this (and
// what the store applies wouldn't read it), naming the op and the field.
type Named<F> = F extends `${infer N}?` ? N : F;
type Untyped = { [K in keyof typeof SPECS & string]: `${K}: ${Exclude<Named<keyof (typeof SPECS)[K]["fields"]> & string, keyof OpOf<(typeof SPECS)[K]["t"]>>}` }[keyof typeof SPECS & string];
type None<T extends never> = T;
export type FieldsTyped = None<Untyped>;

// The store's op names, back to the protocol's.
export const OP_OF: Record<string, string> = Object.fromEntries(Object.entries(OPS).map(([kind, o]) => [o.t, kind]));

// A machine's op, checked: { kind, seq, at, args } -> the store op it is ({ t, ...args }), or { error }.
export interface TakenOp {
  op: { t: string; [field: string]: unknown };
  seq: number;
  at: string;
  kind: string;
  error?: undefined;
}
export function opFrom(raw: unknown): TakenOp | { error: string; op?: undefined; seq?: undefined; at?: undefined; kind?: undefined } {
  if (!isObject(raw)) return { error: "an op isn't an object" };
  const { kind, seq, at } = raw;
  const fields = isObject(raw.args) ? { ...raw.args } : {};
  // (OPS is looked up by `kind` as a key, which is its text: its own keys only, so "constructor" isn't an op.)
  const name = String(kind);
  const spec = Object.hasOwn(OPS, name) ? OPS[name] : undefined;
  if (!spec) return { error: `${kind} isn't an op agentbook-server takes` };
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 1) return { error: `${kind} has no number` };
  if (typeof at !== "string" || Number.isNaN(Date.parse(at))) return { error: `${kind} doesn't say when` };
  const err = check(spec.fields, fields, { extra: "drop", where: `${kind}: ` });
  if (err) return { error: err };
  return { op: { t: spec.t, ...fields }, seq, at, kind: name };
}

// A store op, as a machine sends it: { kind, seq, at, args }, or null when it's the machine's own business (what it
// delivered to its sessions, which process is which post).
export function opTo(op: { t: string; seq: number; at: string; [field: string]: unknown }): { kind: string; seq: number; at: string; args: Record<string, unknown> } | null {
  const kind = OP_OF[op.t];
  if (!kind) return null;
  const { t, seq, at, ...args } = op;
  return { kind, seq, at, args: fit(OPS[kind].fields, args) };
}

// An op's fields cut to what the server takes, so a long reply or a long command shows cut short rather than not
// at all: text past its length ends in "…", a list past its count loses its tail, and an optional field too big to
// send is left out. What can't be fitted is sent as it is, and refused.
function fit(fields: Fields, args: Record<string, unknown>): Record<string, unknown> {
  const out = { ...args };
  for (const [name, spec0] of Object.entries(fields)) {
    const optional = name.endsWith("?");
    const key = optional ? name.slice(0, -1) : name;
    const spec: Spec = typeof spec0 === "string" ? { type: spec0 } : spec0;
    const v = out[key];
    if (v == null) continue;
    if (spec.type === "string" && typeof v === "string" && v.length > (spec.max ?? 2000)) out[key] = `${v.slice(0, (spec.max ?? 2000) - 1)}…`;
    else if (spec.type === "array" && Array.isArray(v) && v.length > (spec.max ?? 100)) out[key] = v.slice(0, spec.max ?? 100);
    if (optional && spec.bytes && (spec.type === "any" || typeOf(out[key]) === spec.type) && size(out[key]) > spec.bytes) delete out[key];
  }
  return out;
}

/* ---------- state: all a machine has, the first time ---------- */

// The one thing a machine sends that no op covers: everything its store has, once, when this server has nothing of it
// (relay.ts takeState). Every record in it is checked field by field, as the ops that make it are: a field its
// store writes as text is text, a list a list of what goes in it, and what an op hands over as it is (a widget's
// data, a PR's GitHub record, a reply's shape) no more than an object here either. A field it doesn't know isn't
// taken, so what the page reads is only these. And what this server says of a thread (its group, its WIP, the page
// it's on) is its own to say again, not the machine's to send. Text isn't held to an op's length: a thread's
// history holds more than one op carries.
const T: Spec = { type: "string", max: 1e7, nullable: true };
const TB: Spec = { type: "boolean", nullable: true };
const TN: Spec = { type: "number", nullable: true };
const TO: Spec = { type: "object", nullable: true };
const TA: Spec = { type: "any" };
const KEY: Spec = { type: "string", max: 1000 };
const list = (items: Spec): Spec => ({ type: "array", items, max: 1e6 });
const record = (fields: Fields): Spec => ({ type: "object", fields, extra: "drop" });
export const STATE: Record<string, Record<string, Spec>> = {
  sessions: {
    id: KEY,
    updated: KEY,
    ...Object.fromEntries(
      ["agent", "label", "proc", "session_id", "title", "text", "prompt", "ai_title", "doing", "state", "started", "ended", "end_reason", "turn_started", "turn_ended", "slept", "sleep_reason", "cwd", "root", "repo", "branch", "host", "transcript", "launch", "cloud", "app", "started_from", "url", "model", "model_pick", "effort_pick", "mode_pick", "mode", "effort", "archived_at", "hidden_at", "pinned_at", "landed", "queue_paused", "visibility"].map((k) => [`${k}?`, T]),
    ),
    ...Object.fromEntries(["archived", "hidden", "pinned", "asleep", "rests", "busy", "channel", "show_work", "admin", "admin_in", "admin_own"].map((k) => [`${k}?`, TB])),
    "rev?": TN,
    // How its last turn ended, if it stopped on an error: { error, text, at } (post.status, reducers/sessions.ts).
    "failed?": TO,
    "fallback?": TO,
    "goal?": TO,
    "pipeline?": TO,
    // What post.snapshot and post.hello take as they are.
    ...Object.fromEntries(["pid", "context", "plan", "stats", "skill_uses", "mcp_uses"].map((k) => [`${k}?`, TA])),
    "shape?": TO,
    "updates?": list(record({ "at?": T, "text?": T, "link?": T, "changes?": TO, "pr?": TO, "sub?": TO })),
    "prs?": { type: "object", values: record({ "url?": T, "number?": TN, "repo?": T, "at?": T, "how?": T, "off?": TB, "gh?": TO }) },
    "attachments?": { type: "object", values: record({ "key?": T, "type?": T, "title?": T, "data?": TO, "created?": T, "updated?": T }) },
    "runs?": { type: "object", values: record({ "mid?": T, "block?": TN, "state?": T, "by?": T, "started?": T, "ended?": T, "exit?": TN, "signal?": T, "out?": T, "cut?": TB, "error?": T }) },
    "skills?": list({ type: "object" }),
    "mcps?": list({ type: "object" }),
    "loops?": list({ type: "object" }),
    "copies?": list({ type: "string", max: 1000 }),
    "pins?": { type: "object", values: KEY, nullable: true },
  },
  agents: { id: KEY, name: KEY, "glyph?": T, "kind?": T, "host?": T, "version?": T, "created?": T, "hidden?": TB, "gone?": TB, "bio?": S(500), "fallbacks?": TO, "avatar?": TO, "avatar_default?": TO },
  launches: {
    id: KEY,
    ...Object.fromEntries(["agent", "root", "cwd", "branch", "prompt", "at", "post", "teleport", "visibility", "step", "task", "page", "group", "model", "effort", "mode", "error", "session", "archived", "started_from", "over", "goal"].map((k) => [`${k}?`, T])),
    ...Object.fromEntries(["resume", "named", "mirrored", "arrived", "noted", "admin", "admin_in"].map((k) => [`${k}?`, TB])),
    "files?": list({ type: "string", max: 1000 }),
    "routine?": TO,
    "cloning?": TA,
    "progress?": TA,
  },
  questions: {
    id: KEY,
    post: KEY,
    ...Object.fromEntries(["kind", "title", "detail", "preview", "default", "until", "key", "request_id", "tool_name", "always", "session", "asked", "answered", "by", "file_id"].map((k) => [`${k}?`, T])),
    ...Object.fromEntries(["hook", "blocks", "other"].map((k) => [`${k}?`, TB])),
    "options?": list({ type: "object" }),
    "value?": TA,
    "file?": TO,
    "routine?": TO,
    "sub?": TO,
    "web?": TO,
    "lead?": T,
    "goal_steps?": list({ type: "object" }),
  },
  files: {
    id: KEY,
    "post?": T,
    ...Object.fromEntries(["from", "name", "title", "stored", "blob", "type", "at", "ref"].map((k) => [`${k}?`, T])),
    ...Object.fromEntries(["draft", "embedded", "pending"].map((k) => [`${k}?`, TB])),
    "size?": TN,
    "remote?": TA,
  },
  messages: {
    id: KEY,
    post: KEY,
    ...Object.fromEntries(["from", "via", "text", "at", "queuedAt", "ext", "file_id", "command", "resume", "when"].map((k) => [`${k}?`, T])),
    ...Object.fromEntries(["queued", "waited", "held"].map((k) => [`${k}?`, TB])),
    // A message's files, each { id, name, size } (an id alone, from before).
    "files?": list({ type: ["object", "string"] }),
    "shape?": TO,
    "failed?": TO,
    "routine?": TO,
  },
};
const MAPS = ["agents", "sessions", "launches", "procs"];
const LISTS = ["questions", "files", "messages"];

// A machine's state, checked: { state } (a copy, with only what's checked in it), or { error } and none of it.
// A machine's state as it sends it whole: its threads, agents, starts and processes, and their history.
export type MachinePart = "agents" | "sessions" | "launches" | "procs" | "questions" | "files" | "messages";
export type MachineState = Pick<State, "seq"> & Partial<Pick<State, MachinePart>>;
export function stateFrom(raw: unknown): { state: MachineState; error?: undefined } | { error: string; state?: undefined } {
  if (!isObject(raw) || typeof raw.seq !== "number") return { error: "that isn't a machine's state" };
  const state: MachineState = { seq: raw.seq };
  for (const part of [...MAPS, ...LISTS]) {
    const v = raw[part];
    if (v === undefined) continue;
    if (typeOf(v) !== (MAPS.includes(part) ? "object" : "array")) return { error: `that machine's ${part} isn't a machine's state` };
    state[part] = structuredClone(v);
  }
  // A process names its post (a checkpoint can't write one that doesn't).
  for (const x of Object.values(state.procs || {})) if (typeof x !== "string") return { error: "that machine's procs aren't a machine's state" };
  for (const part of Object.keys(STATE)) {
    const records = MAPS.includes(part) ? Object.entries(state[part] || {}) : (state[part] || []).map((x) => [null, x]);
    for (const [key, x] of records) {
      const err = check(STATE[part], x, { extra: "drop", where: `${part}: ` }) || (key !== null && x.id !== key ? `${part}: ${key} has another id` : null);
      if (err) return { error: `that machine's ${part} aren't a machine's state (${err})` };
    }
  }
  return { state };
}

/* ---------- info: what a machine knows right now ---------- */

// Keys of a machine's info, each replaced whole when it changes: the machine itself, its folders, an agent's
// extras ("agent:<id>"), a post's runtime and what it's doing this moment ("post:<id>").
export const INFO: Record<string, Spec> = {
  machine: OBJ(64 * 1024),
  folders: OBJ(2 * 1024 * 1024),
  agent: OBJ(256 * 1024),
  post: OBJ(256 * 1024),
  // A machine in a cloud sandbox: whether stopping it now would cut something off (`busy`), and when its
  // agentbook-cli started (`started`). Its server moves the sandbox's auto-stop by it (cloud.ts, "Sleeping").
  pace: OBJ(1024),
  // The pipelines' schedules its owner turned on there (`schedules`), as each stands.
  pipelines: OBJ(256 * 1024),
};
export const infoKind = (key: string): string | null => (["machine", "folders", "pace", "pipelines"].includes(key) ? key : key.startsWith("agent:") ? "agent" : key.startsWith("post:") ? "post" : null);

/* ---------- commands: what someone did on the page ---------- */

// What a message to a thread, or the first one of a new thread, holds at most.
export const MESSAGE_MAX = 12000;
// `steer`: it acts on the machine's agents or folders, so it must be its owner's doing (the gate checks `by`).
// `expires`: how long it waits for a machine that's off before it's dropped. A message's or a start's `note`: what
// the pages and widgets it names showed when it was written (mentions.ts), handed to its agent with it, not shown.
// `secret`: it carries a secret (a gateway's setup code or token), so the server holds it in memory only, never
// in its database, and doesn't list it as waiting. `now`: it's only of use to someone waiting on it this moment (a
// terminal opening), so it's held the same way.
const FILE_REF: Spec = { type: "object", fields: { id: ID, name: S(300), "size?": N, "sha?": S(80), "type?": S(120) } };
export const COMMANDS: Record<string, CommandSpec> = {
  // `agent`: the current step's (at first, the first one's). `picks`: which agent does each step, by the step's id. "run"
  // starts version `v` of `pipeline`, which is `definition` (saved-pipelines.ts), whole, so what's signed is what runs.
  // "schedule" has the automations `on` of that start it by themselves in `root` from now on, and no other of them; it
  // needs no `definition` with none. `id`: the run's, or one of its own. From a page from before
  // agentbook kept pipelines, "run" has the workflow at `path` in the commit `revision`, `agents` by the worker's id.
  // "ask" has `agent` change `draft` as `input` says, on the thread that had the request `after`, if any. "stop" ends one too.
  // On a run with a thread of its own, "back" sends an approval's step back to the step `to`, and "change" has the step
  // `to` run on `how` from now on, in that run alone.
  "post.pipeline": { steer: true, now: true, expires: 120e3, fields: {
    root: S(2000), workspace: ID, "pipeline?": ID, "v?": N, "definition?": OBJ(PIPELINE_BYTES), "on?": ARR(S(200), 40), "path?": S(1200), "revision?": S(64), agent: ID, "agents?": { type: "object", values: ID, bytes: 8 * 1024 }, "picks?": { type: "object", values: ID, bytes: 16 * 1024 }, id: ID, version: N,
    action: { type: "string", enum: ["run", "retry", "approve", "reject", "back", "change", "stop", "schedule", "ask", "discard"] }, "input?": S(6000), "answer?": S(1600), "edge?": N,
    "answers?": ARR(ANY(4096), 8),
    "trees?": ARR({ type: "object", fields: { id: ID, branch: S(200), snapshot: S(80) } }, 50),
    "resolution?": { type: "object", fields: { base: S(80), digest: S(80) } },
    "to?": S(200), "how?": { type: "object", fields: { agent: ID, "model?": S(80), "effort?": S(20), mode: S(10) } }, "accept?": B,
    "draft?": OBJ(DRAFT_BYTES), "after?": ID, "zone?": S(80), "flows?": B, "own?": S(6000),
    "claim?": { type: "object", fields: { rid: ID, generation: N, machine: ID, cause: { type: "string", enum: ["manual", "schedule", "watch", "stage"] }, "at?": S(50), "head?": S(64), "repo?": S(200) } },
    "ok?": OK,
  } },
  "post.start": { steer: true, expires: 3600e3, fields: { lid: ID, agent: ID, prompt: S(MESSAGE_MAX), "own?": S(MESSAGE_MAX), "root?": S(2000), "branch?": S(200), "base?": S(200), "worktree?": B, "fresh?": B, "clone?": S(1000), "repo?": S(1000), "files?": ARR(FILE_REF, 20), "model?": S(80), "effort?": S(20), "mode?": S(10), "gateway?": B, "task?": S(600), "page?": S(120), "page_root?": S(2000), "for_note?": S(120), "for_talk?": S(120), "visibility?": S(20), "note?": S(16000), "routine?": ROUTINE_REF, "group?": S(120), "bird?": S(40), "again?": B, "started_from?": ID, "admin?": B, "goal?": B, "where?": S(1000), "ok?": OK, "wrote?": B } },
  // `queue`: while its turn runs, it waits for the turn to end.
  "post.deliver": { steer: true, expires: 7 * 86400e3, fields: { post: ID, "text?": S(MESSAGE_MAX), "own?": S(MESSAGE_MAX), "files?": ARR(FILE_REF, 20), "bare?": B, "note?": S(16000), "routine?": ROUTINE_REF, "ping?": PING_REF, "hook?": HOOK_WAKE, "poll?": POLL_WAKE, "queue?": B, "command?": S(100), "ok?": OK, "wrote?": B } },
  "post.answer": { steer: true, expires: 60e3, fields: { post: ID, qid: ID, "value?": { type: "string", max: 2000, nullable: true }, "skip?": B, "archived?": B, "user?": { type: "string", max: 80, nullable: true }, "file?": FILE_REF, "mode?": S(10), "saved?": S(64), "vault?": B, "answers?": ARR(ANY(16 * 1024), 8), "files?": ARR({ type: "object", fields: { at: N, file: FILE_REF } }, 8) } },
  // An agent of its person's answers one of its questions (ab_answer), once they named the thread to it: `who`, that
  // agent's thread by its whole name. A kind of its own, not a field of post.answer: a machine that doesn't know the field
  // would leave it off, and take the answer as its person's.
  "post.agent_answer": { steer: true, expires: 60e3, fields: { post: ID, qid: ID, value: S(2000), who: S(80) } },
  "post.notify": { steer: true, expires: 7 * 86400e3, fields: { post: ID, event: OBJ(16 * 1024), "ok?": OK } },
  // A side thread: what you wrote, to a new session that goes on from the thread's conversation so far, in its folder,
  // on the thread's model, effort and mode, or the ones picked for it.
  "post.side": { steer: true, expires: 3600e3, fields: { post: ID, text: S(MESSAGE_MAX), "own?": S(MESSAGE_MAX), "files?": ARR(FILE_REF, 20), "note?": S(16000), "model?": S(80), "effort?": S(20), "mode?": S(10) } },
  "post.stop": { steer: true, expires: 60e3, fields: { post: ID, "force?": B } },
  // Stop following a thread, or follow it again. Waits a week for a machine that's off.
  "post.off": { steer: true, expires: 7 * 86400e3, fields: { post: ID, off: B } },
  // A command it left running in the background (a dev server, a monitor), stopped: `id` is Claude Code's for it.
  "post.going_stop": { steer: true, expires: 60e3, fields: { post: ID, id: S(80) } },
  // One of what it waits for with ab_when (a hook: hooks.ts), stopped by its person. It hears so with its next message.
  "post.when_stop": { steer: true, expires: 3600e3, fields: { post: ID, id: S(40) } },
  // One of its workers (a subagent), stopped: `id` is the worker's (workers.ts). Its runtime stops it where it can
  // (Claude Code's at its next tool call, by its own hook), and its agent hears who stopped it.
  "post.worker_stop": { steer: true, expires: 600e3, fields: { post: ID, id: S(200) } },
  "post.takeover": { steer: true, expires: 60e3, fields: { post: ID } },
  "post.model": { steer: true, expires: 3600e3, fields: { post: ID, model: { type: "string", max: 80, nullable: true } } },
  "post.effort": { steer: true, expires: 3600e3, fields: { post: ID, effort: { type: "string", max: 20, nullable: true } } },
  // `where`: what Admin is held to (shared/admin.ts), in words, when that isn't the whole feed.
  "post.mode": { steer: true, expires: 3600e3, fields: { post: ID, mode: { type: "string", max: 10, nullable: true }, "where?": S(1000) } },
  // A thread's goal (shared/goals.ts), from its page: a new one ("set", its words in `text`), its words changed while it
  // runs ("words"), held ("pause") and going again ("resume", with a new limit or none if it says one), a limit on what
  // it may use ("limit"), or none any more ("clear").
  "post.goal": { steer: true, expires: 3600e3, fields: { post: ID, do: { type: "string", enum: ["set", "words", "pause", "resume", "limit", "clear"] }, "text?": S(GOAL_MAX * 2), "limit?": { type: "object", fields: { "rounds?": N, "tokens?": N, "ms?": N }, nullable: true } } },
  // Something its server saw happen that a thread with a goal its person set is woken for (a task in its group). Counted
  // by its machine, which puts its own words over it.
  "post.goal_news": { steer: true, expires: 3600e3, fields: { post: ID, text: S(4000) } },
  // What the work a lead booked waits for next (goals.ts's BookedNext), or null for nothing: its goal can sleep until then.
  "post.booked": { steer: true, kept: true, expires: 3600e3, fields: { post: ID, next: NEXT } },
  "post.sleep": { steer: true, expires: 3600e3, fields: { post: ID, reason: S(200) } },
  "post.apply": { steer: true, expires: 60e3, fields: { post: ID, "root?": S(2000) } },
  // A code block in one of a post's messages, run in the post's folder in a shell of its own (`block`: which of the
  // message's, as the page numbers them; `code`: its lines as you saw them, which the machine finds in that message
  // before it runs anything); and one that's running, stopped.
  "post.run": { steer: true, expires: 60e3, fields: { post: ID, mid: ID, block: N, code: S(RUN_CODE_MAX) } },
  "post.run_stop": { steer: true, expires: 60e3, fields: { post: ID, mid: ID, block: N } },
  // No saved command or answer. The step determines the server, resource and original result.
  "post.mcp_app": { steer: true, now: true, unkept: true, expires: 90e3, fields: { post: ID, step: S(300), "call?": OBJ(64 * 1024) } },
  // A message of yours that couldn't be delivered: sent again as it was kept (so unsigned: it can't say anything new),
  // or deleted.
  "post.resend": { steer: true, expires: 3600e3, fields: { post: ID, mid: ID } },
  "post.discard": { steer: true, expires: 3600e3, fields: { post: ID, mid: ID } },
  // A thread its agent can't go on with, taken over now by the first of that agent's fallbacks that can ("go"), or given
  // back to that agent ("back"). Unsigned: who they are was signed as the list was saved (agent.fallbacks).
  // `lid`: with "go", the start to make again, one that couldn't take the thread over.
  "post.fallback": { steer: true, expires: 60e3, fields: { post: ID, do: { type: "string", enum: ["go", "back"] }, "lid?": ID } },
  // A turn an API error cut off, picked up now (Retry): its agent is told to carry on, in words of agentbook's own,
  // so unsigned, like the tries its machine makes by itself.
  "post.pickup": { steer: true, expires: 60e3, fields: { post: ID } },
  // Its queue: one sent now or dropped (`mid`), or all of it paused, resumed (its next one going in if it's done),
  // or cleared. Unsigned: it can only send what you signed as you queued it, or nothing.
  "post.queue": { steer: true, expires: 3600e3, fields: { post: ID, op: { type: "string", enum: ["now", "drop", "pause", "resume", "clear"] }, "mid?": ID } },
  // `visibility`: an older hub's, for nothing now.
  "cloud.pull": { steer: true, expires: 600e3, fields: { ref: S(1000), "root?": S(2000), "visibility?": S(20), "lid?": ID } },
  "routine.do": { steer: true, expires: 600e3, fields: { agent: ID, job: S(500), action: { type: "string", enum: ["run", "pause", "resume", "stop"] } } },
  "page_routine.run": { steer: true, expires: 600e3, fields: { rid: S(100), "page?": { type: "string", max: 120, nullable: true }, code: S(110 * 1024), reach: OBJ(16 * 1024), keeps: ARR(S(60), 60), "memo?": OBJ(70 * 1024), "last?": { type: "object", bytes: 1024, nullable: true }, "timeout?": N, widgets: OBJ(4 * 1024 * 1024), "root?": S(2000), "worktree?": B, "visit?": ID, "input?": S(6000), "filters?": OBJ(4096), "ranges?": OBJ(4096), "params?": OBJ(8192), "live?": B, "event?": OBJ(256 * 1024), "check?": B, "ok?": OK } },
  "wip.clean": { steer: true, expires: 600e3, fields: { root: S(2000), branch: S(300) } },
  "wip.discard": { steer: true, expires: 600e3, fields: { root: S(2000), branch: S(300), "sha?": S(64) } },
  // A workspace its person deleted: no schedule turned on in it starts anything any more.
  "workspace.forget": { steer: true, expires: 30 * 86400e3, fields: { workspace: ID } },
  // The same for one that was deleted.
  "pipeline.forget": { steer: true, expires: 30 * 86400e3, fields: { pipeline: ID } },
  "workspace.clone": { steer: true, expires: 3600e3, fields: { url: S(1000) } },
  // A cloud machine runs its image's script on its own disk (an Update to a newer version): what agentbook-server
  // wrote for that version, which its owner signed. Not kept waiting long: an update is for a machine that's on.
  "cloud.setup": { steer: true, expires: 600e3, fields: { script: S(70000), v: N } },
  // Its owner's Update, from its page: this agentbook-cli goes to a newer version now (cli/update.ts). Only the
  // version comes with it: the machine pulls main from the repo it was cloned from itself.
  // `auto`: and from now on it updates by itself.
  "cli.update": { steer: true, expires: 600e3, fields: { to: S(40), "auto?": B } },
  // Alpha releases on or off, where one of agentbook's apps runs agentbook-cli: main's commits, or the app's versions.
  "cli.alpha": { steer: true, now: true, expires: 60e3, fields: { on: B } },
  // A shared machine's owner adds someone to it, or takes them off: { envelope: { v: 1, kind: "members.change",
  // machine, user, at, remove? }, sig }. The machine's root helper checks an add is signed by its owner's passkey
  // (plugin/cli/seat-helper.ts); taking someone off isn't signed.
  "members.change": { steer: true, expires: 24 * 3600e3, fields: { change: OBJ(64 * 1024) } },
  // A login agentbook-server made for a member's seat there, for the helper to put in their home. It holds what picks
  // their machine's token up, so it's kept in memory only, and not for long.
  // A person's own secret on their seat of a shared machine: set, or with no value, taken away. Its value is kept
  // in their home there and nowhere else, so this is held in memory only on its way.
  "seat.secret": { steer: true, secret: true, expires: 600e3, fields: { name: S(128), "value?": S(20000) } },
  "members.enroll": { steer: true, secret: true, expires: 600e3, fields: { user: S(40), enroll: OBJ(4096) } },
  // Claude Code told to trust a folder, as its trust prompt there would; with `lid`, a start that failed for want
  // of that trust, started again there.
  "folder.trust": { steer: true, expires: 3600e3, fields: { path: S(2000), "lid?": ID } },
  // Claude Code's warning about Full access accepted, as "Yes, I accept" on it there would, for the agent of a start
  // (`lid`) it refused until then, and that start made again.
  "claude.full": { steer: true, expires: 3600e3, fields: { lid: ID } },
  // A thread's folder that's gone, put back one of the ways read.folder says (its branch checked out there again, a
  // copy of it, its repo's default branch, or an empty folder): never over a folder that's there.
  "folder.restore": { steer: true, expires: 600e3, fields: { post: ID, way: { type: "string", enum: ["checkout", "copy", "base", "empty"] } } },
  // A group's files as they stand (each path's latest version: its sha256, or that it was deleted), for the
  // machine's copy of its folder (group-files.ts); and the group a post is in now.
  "group.sync": { steer: true, expires: 7 * 86400e3, fields: { gid: S(80), files: ARR({ type: "object", fields: { path: S(300), v: N, "sha?": { type: "string", max: 64, nullable: true }, "size?": N, "deleted?": B } }, 5000, 2 * 1024 * 1024), "archived?": B } },
  "post.group": { steer: true, kept: true, expires: 7 * 86400e3, fields: { post: ID, gid: { type: "string", max: 80, nullable: true } } },
  // The task a post is on now that ships more than it does (null: none): it hears that task's news with its next
  // message (task-ship.ts). Its name is from when that was a WIP's.
  "post.wip": { steer: true, kept: true, expires: 7 * 86400e3, fields: { post: ID, sid: { type: "string", max: 20, nullable: true } } },
  // The page a post's person put it on by hand (null: took it off one): it hears so with its next message.
  "post.page": { steer: true, kept: true, expires: 7 * 86400e3, fields: { post: ID, pid: { type: "string", max: 120, nullable: true } } },
  // The passkeys a machine that keeps none is to take signed commands from, as its person turns signing on for it;
  // and a change of them, signed by one it keeps.
  "keys.pin": { steer: true, expires: 3600e3, fields: { pin: OBJ(64 * 1024) } },
  "keys.change": { steer: true, expires: 7 * 86400e3, fields: { change: OBJ(64 * 1024) } },
  // Another page of its person's whose signatures it takes (keys.vouch, signed by one it keeps), as they link
  // another machine of theirs; or one it stops taking (`drop`: that page's address, needs no signature). From that
  // other page itself: its passkeys taken off there (`forget`: their ids), which only takes away.
  "keys.vouch": { steer: true, expires: 7 * 86400e3, fields: { "vouch?": OBJ(64 * 1024), "drop?": S(300), "forget?": ARR(S(1400), 50) } },
  // To a machine with no page of its own, from one of its person's pages: take your passkeys on that page from it,
  // as it keeps none of them (plugin/cli/mesh.ts). It asks that page itself, so this carries nothing.
  "keys.fetch": { steer: true, expires: 600e3, fields: {} },
  // Which of your machines are hubs, signed once for all of them (shared/signed.ts, HubList): this machine sends its
  // threads to those from now on, and to no other machine but its own page's. Any page of yours hands it on, as it's
  // the signature that counts, not who sends it (design/hubs-and-spokes.md).
  "mesh.hubs": { steer: false, signed_inside: true, expires: 7 * 86400e3, fields: { list: OBJ(64 * 1024) } },
  // Who else may steer one of its agents: its owner's passkey signs giving it; taking it
  // back needs no signature.
  "openclaw.pair": { steer: true, secret: true, expires: 600e3, fields: { "disconnect?": B, "admin?": B, "setup_code?": S(8000), "url?": S(500), "token?": S(500), "password?": S(500) } },
  // An agent that runs on its vendor's computers (Claude Agent, Devin) or a Rivet endpoint, connected on this machine: its key and what
  // goes with it stay here and never come back out.
  "remote.connect": { steer: true, secret: true, expires: 600e3, fields: { vendor: S(20), "disconnect?": B, "key?": S(500), "org?": S(200), "github_token?": S(500), "budget?": S(20), "url?": S(500), "actor?": S(100), "pool?": S(100) } },
  // A bot of yours (shared/bots.ts): added, with its key in the answer and nowhere else; changed, its webhook's key (from
  // its maker, for the machine to call it with) among what comes; told what you said under a post of its; and the
  // address bots call this machine at, put on the internet or taken off it.
  "bot.add": { steer: true, secret: true, answers_secret: true, now: true, expires: 60e3, fields: { name: S(80), maker: { type: "string", enum: Object.keys(MAKERS) } } },
  "bot.change": { steer: true, secret: true, answers_secret: true, now: true, expires: 60e3, fields: { agent: ID, do: { type: "string", enum: ["pause", "resume", "new_key", "remove", "webhook", "wake"] }, "url?": S(2000), "key?": S(2000), "at?": S(80) } },
  // `on`: in a comment (`comment`, its id) on a page or a doc, whose id is `post`; `quote`: the words, the line or the
  // widget it's on.
  "bot.tell": { steer: true, expires: 7 * 86400e3, fields: { agent: ID, post: S(200), title: S(300), text: S(20000), "own?": S(20000), "on?": { type: "string", enum: ["page", "note"] }, "comment?": S(80), "quote?": S(2000) } },
  "bot.address": { steer: true, now: true, expires: 120e3, fields: { on: B } },
  "agent.create": { steer: true, now: true, expires: 60e3, fields: { kind: { type: "string", enum: ["claude-code", "codex", "hermes", "dsh"] }, name: S(80), "config_dir?": S(4096) } },
  "agent.dismiss": { steer: true, now: true, expires: 60e3, fields: { agent: ID } },
  // Who takes an agent's threads over when it can't go on (shared/fallbacks.ts): its machine starts them by itself
  // from then on, so it's signed as a start is.
  "agent.fallbacks": { steer: true, expires: 3600e3, fields: { agent: ID, list: ARR({ type: "object", fields: { agent: ID, "model?": S(80), "effort?": S(20) } }, 3), auto: B } },
  "runtime.install": { steer: true, now: true, expires: 60e3, fields: { kind: { type: "string", enum: INSTALLABLE } } },
  // A runtime's app updated by its own update command (plugin/cli/runtime-update.ts): only its name crosses.
  "runtime.update": { steer: true, now: true, expires: 60e3, fields: { kind: { type: "string", enum: UPDATABLE } } },
  // agentbook put in a runtime's app as a chat channel, or taken out (caps.channel, Hermes's).
  "runtime.channel": { steer: true, now: true, expires: 60e3, fields: { kind: { type: "string", enum: CHANNELED }, on: B } },
  "runtime.configure": { steer: true, secret: true, now: true, expires: 60e3, fields: { kind: { type: "string", enum: Object.keys(PROVIDERS) }, provider: S(40), "model?": S(300), "endpoint?": S(2000), "key?": S(8000) } },
  // A sign-in to a runtime's account: started, then a code pasted back ("code", Google's) or a check that the code it
  // showed was confirmed on the provider's page ("check", Grok's), or cancelled.
  "runtime.login": { steer: true, secret: true, now: true, expires: 60e3, fields: { kind: { type: "string", enum: SIGN_IN }, step: { type: "string", enum: ["start", "code", "check", "cancel"] }, "code?": S(4000) } },
  // Generic ACP harnesses (registry install, env/remove configure, registry update): commands stay local to the machine.
  "acp.install": { steer: true, secret: true, now: true, expires: 60e3, fields: { registry_id: S(80), "name?": S(80), "env?": OBJ(64 * 1024) } },
  "acp.configure": { steer: true, secret: true, now: true, expires: 60e3, fields: { agent: ID, "name?": S(80), "env?": OBJ(64 * 1024), "unset?": ARR(S(120), 100), "remove?": B } },
  "acp.update": { steer: true, now: true, expires: 60e3, fields: { agent: ID } },
  // A terminal for its owner: a shell in the post's folder, as the machine has it (never one the server names), at
  // `cols` by `rows`. What's typed in it and what it shows go on the terminal's own line (`tid`), not as commands
  // (server/terminals.ts, cli/terminals.ts). It doesn't wait for a machine that's off.
  "term.open": { steer: true, now: true, expires: 30e3, fields: { tid: S(60), post: ID, cols: N, rows: N } },
  // Claude Code signed in again on the machine, from a thread its expired login cut off (cli/claude-signin.ts):
  // `claude auth login` started there, its link to sign in to claude.ai with as the answer ("start"); then the code
  // claude.ai showed (`code`), for it to finish with. The code is held in memory only, and neither waits for a
  // machine that's off.
  "claude.login": { steer: true, secret: true, now: true, expires: 60e3, fields: { step: { type: "string", enum: ["start", "code"] }, "code?": S(2000), "agent?": S(200) } },
  // More time to type in an open terminal, signed as opening one is (plugin/cli/terminals.ts).
  "term.lease": { steer: true, now: true, expires: 30e3, fields: { tid: S(60) } },
  // How much of its agents' past comes in, as its person picks on the welcome card (shared/history.ts): the last
  // `days` days (0: nothing, null: all of it), less the agents and folders left out; and, for the agents left on,
  // agentbook's plugin in Claude Code and its tools in Codex. It runs on the machine, which counts days in its own time.
  "history.pick": { steer: true, now: true, expires: 600e3, fields: { days: { type: "number", nullable: true }, "out_agents?": ARR(S(40), 20), "out_folders?": ARR(S(4096), 500, 512 * 1024), "codex_tools?": B, "claude_plugin?": B } },
  // What its person keeps in ChatGPT, for Import (plugin/cli/chatgpt.ts): the pages and sites there are, one page as docs,
  // and one site that's only files. It only reads, but as whoever is signed in to ChatGPT there, so it's signed as what
  // can run something is. `now`: it's answered to whoever asked, or nobody.
  "chatgpt.list": { steer: true, now: true, unkept: true, expires: 90e3, fields: {} },
  "chatgpt.page": { steer: true, now: true, unkept: true, expires: 300e3, fields: { page: S(300) } },
  "chatgpt.site": { steer: true, now: true, unkept: true, expires: 300e3, fields: { site: S(200) } },
  // Its person dismissed the card's last word (that its past came in), on any of their pages: the machine stops
  // saying it, on all of them. It waits for a machine that's off as long as the card would say it.
  "history.seen": { steer: true, expires: 86400e3, fields: {} },
};

/* ---------- reads: what only the machine knows ---------- */

// `keep`: what the server keeps of an answer. "last": the latest, shown with when it was read while the machine is
// off (it's asked again whenever it's on). "forever": it never changes (a commit, a picture), so it's asked once.
// Nothing: not kept. `owner`: only the machine's owner may ask (the rest the server decides who sees).
export const READS: Record<string, CommandSpec> = {
  "read.folders": { keep: "last", owner: true, fields: { "path?": S(2000) } },
  "read.pipelines": { owner: true, fields: { root: S(2000), workspace: ID,
    view: { type: "string", enum: ["catalog", "definition", "runs", "run", "ask", "trees", "history", "tools"] }, "path?": S(1200), "revision?": S(64), "id?": ID, "before?": S(110),
    "preview?": B,
    "history?": B,
    "storage?": B,
    "filter?": { type: "string", enum: ["running", "waiting", "succeeded", "failed", "rejected", "stopped", "replaced", "skipped"] },
  } },
  "read.branches": { keep: "last", owner: true, fields: { root: S(2000) } },
  "read.runtimes": { keep: "last", owner: true, fields: {} },
  "read.acp.registry": { keep: "last", owner: true, fields: { "refresh?": B } },
  "read.acp.agents": { keep: "last", owner: true, fields: {} },
  // Its agents' past sessions, a day and folder each, and how much of them its person picked (shared/history.ts).
  "read.history": { keep: "last", owner: true, fields: {} },
  "read.openclaw": { keep: "last", owner: true, fields: {} },
  "read.remote": { keep: "last", owner: true, fields: {} },
  // The address bots call the machine at, and whether it's on the internet.
  "read.bots": { keep: "last", owner: true, fields: {} },
  "read.wip": { keep: "last", owner: true, fields: { root: S(2000), branch: S(300) } },
  "read.wip_diff": { keep: "last", owner: true, fields: { root: S(2000), branch: S(300), "path?": S(2000), "scope?": S(20) } },
  "read.agent_routines": { keep: "last", owner: true, fields: { agent: ID } },
  "read.agent_limits": { keep: "last", owner: true, fields: { agent: ID } },
  "read.agent_routine": { keep: "last", owner: true, fields: { agent: ID, job: S(500), "offset?": N, "occurrence?": S(500), "history?": S(128), "before?": S(1500) } },
  "read.agent_routine_run": { keep: "last", owner: true, fields: { agent: ID, job: S(500), session: S(500) } },
  "read.agent_files": { keep: "last", owner: true, fields: { agent: ID, "dir?": S(2000) } },
  "read.agent_file": { keep: "last", owner: true, fields: { agent: ID, path: S(2000) } },
  "read.file": { keep: "last", owner: true, fields: { post: ID, path: S(2000) } },
  "read.peek": { owner: false, fields: { root: S(2000), path: S(2000), "via?": S(300), "range?": S(100), "stream?": B } },
  "read.skill": { keep: "last", owner: false, fields: { agent: ID, name: S(300), "roots?": ARR(S(2000), 50) } },
  "read.commands": { keep: "last", owner: true, fields: { post: ID } },
  // Whether a thread's folder is gone, and what can put it back. Not kept: it's only of use as it is now.
  "read.folder": { owner: true, fields: { post: ID } },
  "read.steps": { keep: "last", owner: false, fields: { post: ID } },
  "read.worker": { keep: "last", owner: false, fields: { post: ID, worker: S(300) } },
  // The end of what a command it left running has printed. Not kept: it's only of use as it is now.
  "read.going": { owner: true, fields: { post: ID, id: S(80) } },
  // The servers it has running on its machine (ports listening from its folder), for the Workbench's Preview. Not
  // kept: it's only of use as it is now.
  "read.ports": { owner: true, fields: { post: ID } },
  "read.changes": { keep: "last", owner: false, fields: { post: ID, "scope?": S(40) } },
  "read.change_file": { keep: "last", owner: false, fields: { post: ID, path: S(2000), "scope?": S(40) } },
  "read.step_diff": { keep: "last", owner: false, fields: { post: ID, step: S(200) } },
  "read.commit": { keep: "forever", owner: false, fields: { post: ID, sha: S(64) } },
  "read.image": { keep: "forever", owner: false, fields: { post: ID, step: S(200), i: N } },
  // A picture its agent named by its path (a card's, `![](/tmp/shot.png)`), for a page its machine doesn't send that
  // work to (another machine of yours: plugin/cli/uplink.ts). Not kept here: the page keeps a copy (web-pictures.ts).
  "read.picture": { owner: false, fields: { post: ID, url: S(2000) } },
  // The picture on an artifact's card, light and dark, which headless Chrome on the machine takes of its link
  // (server/api/app-pictures.ts). Not kept here: the page keeps the pictures.
  "read.app_picture": { owner: true, fields: { path: S(200), url: S(2000), "preview?": B } },
  "read.media": { owner: false, fields: { post: ID, file: ID, "range?": S(100), "stream?": B } },
  "read.cloud_diff": { keep: "last", owner: false, fields: { post: ID } },
  // Whether a newer agentbook is out, which the machine asks the repo it was installed from (plugin/cli/update.ts),
  // within: how old an answer it may give rather than asking again. Not kept: its info says it too.
  "read.update": { owner: true, fields: { "within?": N } },
  // How many of its changes each page it sends to (its hubs') hasn't taken yet; with `wait`, once they've all taken
  // everything, or a minute on: before it's deleted, so nothing it had is lost (design/hubs-and-spokes.md). Not kept.
  "read.sent": { owner: true, fields: { "wait?": B } },
};

// A command or a read, checked as the CLI receives it: null when it's fine, else why not.
// What this side takes of each command, by field: a machine says it at hello, so its server can fit what it sends
// to what it knows, before anyone signs it (signed args can't be trimmed later).
export const takenFields = (): Record<string, string[]> => Object.fromEntries(Object.entries({ ...COMMANDS, ...READS }).map(([k, s]) => [k, Object.keys(s.fields).map((f) => f.replace(/\?$/, ""))]));

export function checkCommand(c: unknown): string | null {
  if (!isObject(c)) return "a command isn't an object";
  const kind = String(c.kind);
  const spec = Object.hasOwn(COMMANDS, kind) ? COMMANDS[kind] : Object.hasOwn(READS, kind) ? READS[kind] : undefined;
  if (!spec) return `${c.kind} isn't a command agentbook-cli takes`;
  return check(spec.fields, c.args ?? {}, { extra: "refuse", where: `${c.kind}: ` });
}
