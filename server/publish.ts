// What you publish to someone on another agentbook. Which things: what
// policy.ts lets them see, as viewForReq works it out for their row here at their level, as if they were signed in
// to your page. Which fields: the lists below, one per type of record, field by field. A field not on a list never
// leaves, so one added to a thread later stays yours until it's listed here.
//
// The same lists are how a page takes what someone else published (clean()): a record keeps only its type's fields,
// each of the right kind and size, whatever came.
//
// A thread's work goes too, as its page shows it: its plan, and each turn's steps
// and what it changed, diffs and all, as records of their own (workRecords). The machine's home folder reads as ~, and
// a path in the thread's folder reads from there.
//
// Never: anything of a machine but its name; a thread's folder, branch and terminal; files; questions and permission
// prompts; routines, settings, connectors or a grid's queries.
//
// Code goes, to run there in a frame with no site and no network, as here (design/artifacts.md, "Other agentbooks"):
// a page's html widgets, their code by its sha256 (widgetCode), and an artifact, its files by theirs. Neither is in
// the record: their page asks for each file when it's opened (want_file), and your contacts connection sends it in
// pieces (./api/people-things.ts). Large saved widget data takes the same route.

import type { User } from "./accounts.ts";
import type { RECORD_TYPES } from "../plugin/shared/contacts-connection/wire.ts";
import { versionOf } from "../plugin/shared/contacts-connection/sign.ts";
import { accounts, relay, state, work } from "./core/state.ts";
import { postRef, threadNameOf } from "./core/refs.ts";
import { ARTIFACT_FILES } from "../plugin/shared/artifacts.ts";
import { AVATAR_BIRDS } from "../plugin/shared/avatar-birds.ts";
import { PAGE_WIDGETS, pageRole } from "../plugin/shared/pages.ts";
import { WIDGET_MAX } from "../plugin/shared/widgets.ts";
import { ALL, isPanel } from "../plugin/shared/dashboards.ts";
import { fitAnswer } from "./dashboards.ts";
import { dashboards } from "./core/services.ts";
import type { Role } from "../plugin/shared/roles.ts";
import type { Note, Page, PageDash, Task } from "../plugin/shared/types.ts";
import { noteMay, taskMay, taskRole } from "./core/may.ts";
import { presence } from "./api/presence.ts";
import { threadOwnerId } from "./api/tasks.ts";
import { contactOf, threadMay } from "./core/follows.ts";
import { isTalkId } from "../plugin/shared/talks.ts";
import { pictureTravels } from "./avatars.ts";
import { TASKS_DONE_MS, threadSeen, viewForReq } from "./api/views.ts";
import { widgetCode } from "./live-block.ts";
import { sha256 } from "../plugin/shared/hash.ts";
import { isItsRows } from "../plugin/shared/artifact-type.ts";
import { SHEET_KEPT } from "../plugin/shared/sheet.ts";

export type RecordType = (typeof RECORD_TYPES)[number];
export interface Rec {
  type: RecordType;
  id: string;
  v: string;
  body: Record<string, unknown>;
  space?: string;
  // The people it names, by their accounts.
  mentions?: string[];
  // Someone else's, passed on as it came (a comment on your thread, a thread in your group): their connection's
  // signature.
  author?: { certificate: string; handle: string; sig: string };
}

// How much of a thread a record carries: its latest messages, each cut to so many characters, within a size.
export const THREAD_MESSAGES = 60;
const MESSAGE_CHARS = 4000;
const THREAD_BYTES = 150e3;
// How much of a thread's work goes: its latest turns, each within a size (under what one message carries).
export const WORK_TURNS = 10;
const WORK_STEPS = 300;
const WORK_FILES = 60;
const WORK_BYTES = 120e3;

// ---------- each field's kind ----------
type Field = (v: unknown) => unknown;
const text =
  (max: number): Field =>
  (v) =>
    typeof v === "string" ? v.slice(0, max) : typeof v === "number" ? String(v).slice(0, max) : undefined;
const when: Field = (v) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : undefined);
const yes: Field = (v) => (typeof v === "boolean" ? v : undefined);
const num: Field = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const count: Field = (v) => (Number.isSafeInteger(v) && (v as number) >= 0 ? v : undefined);
const oneOf =
  (...vals: string[]): Field =>
  (v) =>
    vals.includes(v as string) ? v : undefined;
const list =
  (f: Field, max: number): Field =>
  (v) =>
    Array.isArray(v) ? v.slice(0, max).map(f).filter((x) => x !== undefined) : undefined;
const shape =
  (fields: Record<string, Field>): Field =>
  (v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
    const out: Record<string, unknown> = {};
    for (const [k, f] of Object.entries(fields)) {
      const x = f((v as Record<string, unknown>)[k]);
      if (x !== undefined && x !== null) out[k] = x;
    }
    return out;
  };
// Older senders counted UTF-16 code units. Continue to accept their inline data within the wire's byte limit.
const json =
  (max: number): Field =>
  (v) => {
    if (v === undefined) return undefined;
    const s = JSON.stringify(v);
    return s && s.length <= max ? JSON.parse(s) : undefined;
  };

// ---------- the lists ----------
const MESSAGE = shape({ id: text(100), from: oneOf("human", "agent"), text: text(MESSAGE_CHARS), at: when, user: text(30) });
const PR = shape({ url: text(500), title: text(300), state: text(20), number: count, repo: text(200) });
const SHA = (v: unknown) => (typeof v === "string" && /^[0-9a-f]{64}$/.test(v) ? v : undefined);
// An html widget's data is what it shows (agentbook.data) and its height; its code is `code`, by its sha256 and size.
// `panel`: its numbers are a connector's, which only its owner's agentbook asks: the last ones for the range the
// dashboard opens on, `at` when they came (`cut`: fewer points or rows than there are), and its thresholds. Its query,
// its connector and what went wrong with it are never in it.
const WIDGET_BYTES = 40e3;
const WIDGET_FILE = shape({ sha: SHA, size: count });
// Widget validation counts UTF-16 code units. Each takes at most three bytes in UTF-8.
const dataFile: Field = (v) => {
  const f = WIDGET_FILE(v) as { sha?: string; size?: number } | undefined;
  return f?.sha && f.size && f.size <= WIDGET_MAX * 3 ? f : undefined;
};
const WIDGET = shape({ id: text(100), type: text(30), title: text(200), width: text(20), stack: text(40), data: json(WIDGET_BYTES), dataFile, code: WIDGET_FILE, panel: yes, at: when, cut: yes, thresholds: shape({ warn: num, bad: num }) });
// An artifact's file: its path in it, its sha256, size and type.
const ART_FILE = shape({ path: text(300), sha: SHA, size: count, type: text(100) });
const PLAN_ITEM = shape({ text: text(500), status: oneOf("pending", "in_progress", "completed") });
// A thread's work, as its page shows it: a step (something its agent said, or a tool it used: what it ran, how it
// ended, the files it changed), and a file a turn changed with its diff.
const STEP = shape({ id: text(100), kind: oneOf("say", "tool"), tool: text(60), title: text(400), text: text(2000), at: when, done: when, error: text(500), files: list(shape({ path: text(400), kind: text(20), add: count, del: count }), 30) });
const HUNK = shape({ oldStart: count, oldLines: count, newStart: count, newLines: count, lines: list(text(400), 2000) });
const FILE = shape({ path: text(400), kind: text(20), add: count, del: count, by: oneOf("command", "both", "edit"), nodiff: yes, hunks: list(HUNK, 200), more: count });
const COMMIT = shape({ short: text(12), subject: text(300), at: when, add: count, del: count });
// Someone, as the people in a shared thing read it: their account (who they are: handles aren't unique) and the
// handle they go by (what to call them).
// Their role in it, and whether they made it.
const WHO = shape({ acct: text(64), handle: text(30), role: text(20), made: yes });
export const FIELDS: Record<RecordType, Record<string, Field>> = {
  // You: your @handle, name, bio, and your avatar: the emoji you picked, or which picture you show (its id: the
  // picture comes in your contacts connection's card, server/contacts-connection.ts, which their page asks for when the
  // id is new to it). `presence`, for your contacts alone: what they ask agentbook-relay with whether you're online
  // (./presence.ts).
  person: { handle: text(30), name: text(80), bio: text(500), emoji: text(16), picture: text(20), presence: text(43) },
  // An agent: its name, its runtime, its glyph, emoji or named bird, a line about it, the name of its machine, and
  // whether it's working now.
  agent: { name: text(80), kind: text(40), glyph: text(8), emoji: text(16), bird: oneOf(...AVATAR_BIRDS), bio: text(500), machine: text(80), working: yes },
  // A thread: its title and headline, its agent (an agent record's id), how it stands, when, its pull requests, the
  // results it said (ab_update), and its latest messages (`earlier`: how many before them aren't in it). `talk`: a
  // thread of your own rather than an agent's.
  // `heard`: the comments on it its owner sent on to its agent (by their ids), and when (./api/people-comments.ts).
  // `role`: what whoever gets it may do there, when they were put on it (roles.ts); to an Owner, who else is on it and who
  // sees it. A page's, a task's, a group's and a doc's are the same. `view_only`: they write nothing on it, as a Viewer of
  // it or of every group and task they see it through.
  thread: { role: text(20), view_only: yes, visibility: text(20), people: list(WHO, 50), title: text(300), headline: text(500), agent: text(200), state: text(20), busy: yes, talk: yes, started: when, updated: when, prs: list(PR, 20), updates: list(shape({ text: text(500), at: when }), 50), messages: list(MESSAGE, THREAD_MESSAGES), earlier: count, plan: list(PLAN_ITEM, 50), heard: list(shape({ id: text(100), at: when }), 200) },
  // A turn of a thread's (`thread`: its record's id): its steps, the files it changed with their diffs, their totals
  // and its commits. `cut`: what was left out to fit (steps, files, diff lines).
  work: { thread: text(200), turn: count, steps: list(STEP, WORK_STEPS), files: list(FILE, WORK_FILES), totals: shape({ files: count, add: count, del: count }), commits: list(COMMIT, 20), cut: shape({ steps: count, files: count, lines: count }), updated: when },
  // A page: its current version. An artifact (`kind`) has files in place of widgets. `role`: what whoever gets it may do
  // with it, as one of its people (roles.ts), said whatever it is, so that one with none is an older agentbook's.
  // `asked`: to an Owner, who's asked onto it and hasn't answered; a task's, a group's and a doc's are the same.
  // `view`: what its connector panels' numbers are for, the range it opens on and what its variables pick.
  // `copy`: an artifact's sealed copy on the public site, by its id there and the key that opens it, for while your
  // agentbook is off (./api/public-site.ts): only to someone the copy is for.
  page: { copy: shape({ id: text(22), key: text(43) }), view: shape({ range: text(10), vars: list(shape({ label: text(60), value: text(200) }), 8) }), title: text(200), role: text(20), visibility: text(20), people: list(WHO, 50), asked: list(WHO, 50), emoji: text(16), about: text(2000), version: count, updated: when, widgets: list(WIDGET, PAGE_WIDGETS), kind: oneOf("artifact"), files: list(ART_FILE, ARTIFACT_FILES) },
  // A task: its title, whether it's done, and the threads on it (their records' ids); for the people on it (`people`)
  // its note and pull requests too.
  task: { title: text(500), done: yes, done_at: when, updated: when, threads: list(text(200), 50), note: text(4000), role: text(20), visibility: text(20), people: list(WHO, 50), asked: list(WHO, 50), prs: list(PR, 20) },
  // Taking part (./api/people-spaces.ts): a group as the people in it see it (its threads by id, each with whose it
  // is: `acct`, and the handle they go by, `by`), a note with its comments, and a comment on a thread (signed by
  // whoever wrote it; `to`: the one it answers). A note's or comment's `by` is a line to show ("@bob's Claude").
  group: { name: text(120), role: text(20), visibility: text(20), emoji: text(16), brief: text(20000), members: list(WHO, 100), asked: list(WHO, 100), threads: list(shape({ id: text(200), acct: text(64), by: text(30), title: text(200) }), 200), notes: list(shape({ id: text(100), by: text(80), text: text(4000), at: when }), 200), updated: when },
  note: { title: text(200), role: text(20), visibility: text(20), text: text(100e3), by: text(80), updated: when, people: list(WHO, 50), asked: list(WHO, 50), comments: list(shape({ id: text(100), by: text(80), text: text(4000), at: when }), 200) },
  comment: { thread: text(200), text: text(4000), at: when, to: text(100) },
};
// A record's body as its type has it: only its fields, each of its kind; null for a type there's no list for.
export function clean(type: string, body: unknown): Record<string, unknown> | null {
  const fields = FIELDS[type as RecordType];
  if (!fields || !body || typeof body !== "object") return null;
  return shape(fields)(body) as Record<string, unknown>;
}

// ---------- @handles in what you publish ----------
const HANDLE_IN = /(^|[^\w@/.-])@([a-z0-9][a-z0-9_-]{1,29})\b(?![./@-]\w)/gi;
// The @handles a text names, lowercase, as written: whom each names, if anyone, is the caller's to say (`Named`).
// A name on your page: the account of whoever has it there, or null.
export type Named = (h: string) => string | null;
const mentioned = (named: Named, ...texts: unknown[]) => handlesIn(...texts).flatMap((h) => named(h) ?? []);
export function handlesIn(...texts: unknown[]): string[] {
  const out = new Set<string>();
  for (const t of texts) if (typeof t === "string") for (const m of t.matchAll(HANDLE_IN)) out.add(m[2].toLowerCase());
  return [...out];
}

// A record, its body cleaned by its own list, its version the hash of what it says.
export function rec(type: RecordType, id: string, body: Record<string, unknown>, mentions: string[] = []): Rec {
  const b = clean(type, body)!;
  const m = [...new Set(mentions)].sort().slice(0, 50);
  return { type, id, v: versionOf({ body: b, mentions: m }), body: b, ...(m.length ? { mentions: m } : {}) };
}

// ---------- what each type of record says ----------
export function personRecord(u: User, handle: string, presence: string | null = null): Rec {
  const avatar = u.avatar?.emoji ? { emoji: u.avatar.emoji } : u.avatar?.image && pictureTravels(u.avatar) ? { picture: u.avatar.image } : {};
  return rec("person", "me", { handle, name: u.display_name || u.username, bio: u.bio || "", ...avatar, ...(presence ? { presence } : {}) });
}
type Row = Record<string, any>;
export function agentRecord(a: Row): Rec {
  const avatar = a.avatar || a.avatar_default;
  return rec("agent", a.id, { name: a.name, kind: a.runtime || a.kind, glyph: a.glyph, emoji: avatar?.emoji, bird: avatar?.bird, bio: a.bio, machine: a.machine, working: (a.working || 0) > 0 });
}
// ---------- paths as they go out ----------
// What a thread says, with the machine's home folder as ~ and the thread's own folder left out, so a path in it reads
// from there: `deep` goes through a record's body, strings and all.
type Tidy = <T>(v: T) => T;
const asIs: Tidy = (v) => v;
const reOf = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function tidier(home: string | null | undefined, folder: string | null | undefined): Tidy {
  const swaps: [RegExp, string | ((m: string, t: string) => string)][] = [];
  // Only where a path starts: not inside a word or a web address (https://example.com/home/…).
  const at = "(?<![\\w.-])";
  if (folder && folder.length > 1) swaps.push([new RegExp(`${at}${reOf(folder)}/`, "g"), ""], [new RegExp(`${at}${reOf(folder)}(?![\\w.-])`, "g"), "."]);
  if (home && home.length > 1) swaps.push([new RegExp(`${at}${reOf(home)}(?![\\w.-])`, "g"), "~"]);
  // A path cut short (a step's title is cut at 70 characters) partway through the home folder's: what's left of it
  // is the home folder all the same, once it's long enough to say more than /Users/.
  if (home && home.length > 1) swaps.push([/(?<![\w.:/-])(\/[^\s"'`)\]…]{7,})…/g, (m, t) => (home.startsWith(t) ? "~…" : m)]);
  // Anyone's home folder, whatever the machine says its own is.
  swaps.push([/(?<![\w.:/-])\/(?:Users|home)\/[^/\s"'`)\]]+/g, "~"]);
  const swap = (t: string, [re, to]: (typeof swaps)[number]) => (typeof to === "string" ? t.replace(re, to) : t.replace(re, to));
  const deep = (v: unknown): unknown => (typeof v === "string" ? swaps.reduce(swap, v) : Array.isArray(v) ? v.map(deep) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v);
  return deep as Tidy;
}
// A thread's, by its machine's home and its folder; a thread of your own (a talk) has neither.
function tidyFor(id: string): Tidy {
  const p = isTalkId(id) ? null : postRef(id);
  return p ? tidier(relay.infoOf(p.D)?.machine?.home, p.s.cwd) : asIs;
}

// Which of a thread's comments its owner sent on to its agent: ./api/people-comments.ts says.
export const threadHeard: { of: (thread: string) => { id: string; at: string }[] } = { of: () => [] };

// A thread's record, with its latest messages within THREAD_BYTES; `named`: whom each @handle names.
export function threadRecord(row: Row, messages: Row[], named: Named, tidy: Tidy = tidyFor(String(row.id))): Rec {
  const shown: Row[] = [];
  let bytes = 0;
  for (let i = messages.length - 1; i >= 0 && shown.length < THREAD_MESSAGES; i--) {
    const m = messages[i];
    if (m.draft || m.pending || m.poll || m.goal || typeof m.text !== "string" || !m.text.trim()) continue;
    const t = m.text.slice(0, MESSAGE_CHARS);
    bytes += t.length + 120;
    if (bytes > THREAD_BYTES) break;
    shown.unshift({ id: m.id, from: m.from === "human" ? "human" : "agent", text: t, at: m.at, user: m.user });
  }
  const earlier = Math.max(0, messages.filter((m) => !m.draft && !m.pending && !m.poll && !m.goal && typeof m.text === "string" && m.text.trim()).length - shown.length);
  const prs = Object.values((row.prs || {}) as Record<string, Row>).map((p) => ({ url: p.url, title: p.title, state: p.state, number: p.number, repo: p.repo }));
  const updates = (row.updates || []).map((u: Row) => ({ text: u.text, at: u.at }));
  const title = row.title || row.ai_title || threadNameOf(isTalkId(String(row.id)) ? null : postRef(String(row.id)), row.label || "A thread");
  const plan = Array.isArray(row.plan) ? row.plan.map((x: Row) => ({ text: x.text, status: x.status })) : undefined;
  const heard = threadHeard.of(String(row.id));
  // To someone put on it: their role, and to an Owner who else is (core/follows.ts's rolesOn).
  const owns = row.role === "own";
  const people = owns ? threadWho(String(row.id), (row.people || []) as Row[]) : null;
  const body = tidy({ ...(row.role ? { role: row.role } : {}), ...(row.view_only ? { view_only: true } : {}), ...(owns ? { people } : {}), title, headline: row.text, agent: row.agent, state: row.state || row.effective, ...(row.finished ? { finished: true } : {}), busy: !!row.busy, talk: !!row.talk, started: row.started, updated: row.updated || row.last_at, prs, updates, messages: shown, earlier, plan, ...(heard.length ? { heard } : {}) });
  return rec("thread", row.id, body, mentioned(named, title, row.text, ...shown.map((m) => m.text)));
}

// ---------- a thread's work ----------
// One record a turn (`<thread>/w<turn>`), its latest WORK_TURNS turns, from what its machine sent the page
// (./work.ts): the steps it took, and the files it changed with their diffs, cut to fit WORK_BYTES, saying what was
// cut. A finished turn's record stays the same, so it goes once. Made again only once its work changed.
const workMade = new Map<string, { v: number; recs: Rec[] }>();
const WORK_KEPT = 200;
export function workRecords(id: string): Rec[] {
  const p = isTalkId(id) ? null : postRef(id);
  if (!p) return [];
  const v = work.version(p.D, p.local);
  const was = workMade.get(id);
  if (was && was.v === v) return was.recs;
  const tidy = tidier(relay.infoOf(p.D)?.machine?.home, p.s.cwd);
  const byTurn = new Map<number, Row[]>();
  for (const st of (work.steps(p.D, p.local)?.steps || []) as Row[]) {
    if (st.aside) continue;
    const t = Number(st.turn) || 0;
    byTurn.set(t, [...(byTurn.get(t) || []), st]);
  }
  const turns = [...byTurn.keys()].sort((a, b) => a - b).slice(-WORK_TURNS);
  const recs = turns.map((t) => workRecord(id, t, byTurn.get(t)!, work.changes(p.D, p.local, String(t)) as Row | null, tidy));
  workMade.delete(id);
  workMade.set(id, { v, recs });
  if (workMade.size > WORK_KEPT) workMade.delete(workMade.keys().next().value!);
  return recs;
}
function workRecord(thread: string, turn: number, steps: Row[], changes: Row | null, tidy: Tidy): Rec {
  const cut = { steps: Math.max(0, steps.length - WORK_STEPS), files: 0, lines: 0 };
  const shownSteps = steps.slice(-WORK_STEPS).map((s) => ({ id: s.id, kind: s.kind, tool: s.tool, title: s.title, text: s.text, at: s.at, done: s.done, error: s.error, files: s.files }));
  const files = ((changes?.files || []) as Row[]).slice(0, WORK_FILES);
  cut.files = Math.max(0, (changes?.files || []).length - WORK_FILES);
  const commits = ((changes?.commits || []) as Row[]).map((c) => ({ short: c.short, subject: c.subject, at: c.at, add: c.add, del: c.del }));
  const last = steps.at(-1);
  // Its diffs' lines within a budget, halved until the record fits; then its earliest steps go.
  let body: Row = {};
  for (let budget = 4000; ; budget = Math.floor(budget / 2)) {
    let left = budget;
    let lines = 0;
    const shown = files.map((f) => {
      let more = Number(f.more) || 0;
      const hunks = ((f.hunks || []) as Row[]).flatMap((h) => {
        const all = (h.lines || []) as string[];
        const take = all.slice(0, Math.max(0, left));
        left -= take.length;
        more += all.length - take.length;
        lines += all.length - take.length;
        return take.length ? [{ oldStart: h.oldStart, oldLines: h.oldLines, newStart: h.newStart, newLines: h.newLines, lines: take }] : [];
      });
      return { path: f.path, kind: f.kind, add: f.add, del: f.del, by: f.by, nodiff: f.nodiff, hunks, more };
    });
    body = clean("work", tidy({ thread, turn, steps: shownSteps, files: shown, totals: changes?.totals, commits, cut: { ...cut, lines }, updated: last?.done || last?.at }))!;
    if (JSON.stringify(body).length <= WORK_BYTES || budget < 20) break;
  }
  while (JSON.stringify(body).length > WORK_BYTES && body.steps?.length) {
    body.steps.shift();
    body.cut.steps++;
  }
  return rec("work", `${thread}/w${turn}`, body);
}
// The complete grid record, under what one message carries (./api/people-things.ts's BATCH_BYTES).
const PAGE_BYTES = 150e3;
const jsonBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
// The exact same data inline and by digest. HTML, CSS and JS only travel as code.
const savedData = (w: Row) => (w.type === "html" ? { data: w.data?.data ?? null, height: w.data?.height } : w.data ?? {});
// Each file request rechecks access against the current record. A write replaces the widget, so we
// can reuse its size and digest without keeping another copy of the data or caching permissions.
const savedFiles = new WeakMap<Row, { sha: string; size: number }>();
function savedFile(w: Row) {
  let file = savedFiles.get(w);
  if (!file) {
    const json = JSON.stringify(savedData(w));
    file = { sha: sha256(json), size: Buffer.byteLength(json) };
    savedFiles.set(w, file);
  }
  return file;
}
// An html widget's code: its own, or for a connector's panel what its shape draws its rows with.
const codeOfWidget = (w: Row) => widgetCode(w.query ? { data: w.shape } : w);
// What a dashboard's own view is of, in words: its range, and each variable that picks something.
const viewSaid = (d: PageDash | undefined) => ({ range: d?.range, vars: (d?.vars || []).filter((v) => v.default && v.default !== ALL).map((v) => ({ label: v.label, value: ([] as string[]).concat(v.default!).join(", ") })) });
// Who's on a thread, for an Owner of it on another agentbook: whoever started it, then each with their role.
const threadWho = (id: string, rows: Row[]): Someone[] => [
  ...(whoOf(threadOwnerId(id) || "") ? [{ ...whoOf(threadOwnerId(id)!)!, role: "own", made: true }] : []),
  ...rows.flatMap((x) => {
    const w = whoOf(accounts.byUsername(x.user)?.id || "");
    return w ? [{ ...w, role: x.role as string }] : [];
  }),
];
export function pageRecord(p: Row, named: Named, role: Role | null = null, people: Someone[] = [], asked: Someone[] = [], copy: { id: string; key: string } | null = null): Rec {
  // What someone on it may do, who else is, and who's asked.
  const on = role ? { role, people, ...(asked.length ? { asked } : {}), ...(copy ? { copy } : {}) } : {};
  if (p.kind === "artifact") {
    const files = Object.entries((p.files || {}) as Record<string, Row>).map(([path, f]) => ({ path, sha: f.sha, size: f.size, type: f.type }));
    // A Sheet's cells and a whiteboard's elements are its rows, so they go with it, as they were last kept (api/its-rows.ts).
    if (p.rows && isItsRows(p)) files.push({ path: SHEET_KEPT, sha: p.rows.sha, size: p.rows.size, type: "application/gzip" });
    return rec("page", p.id, { kind: "artifact", title: p.title, ...on, emoji: p.emoji, about: p.about, version: p.version, updated: p.updated, widgets: [], files }, mentioned(named, p.title, p.about));
  }
  const widgets = (p.widgets || []).slice(0, PAGE_WIDGETS) as Row[];
  const codeOf = (w: Row) => {
    const code = codeOfWidget(w);
    return { sha: sha256(code), size: code.length };
  };
  const panels = widgets.some(isPanel);
  const answers = panels ? dashboards.shared(p as Page) : {};
  const rows: Row[] = widgets.map((w) => ({
    id: w.id, type: w.type, title: w.title, width: w.width, stack: w.stack,
    ...(w.type === "html" ? { code: codeOf(w) } : {}),
    ...(isPanel(w) ? { panel: true, thresholds: w.thresholds, at: answers[w.id]?.at } : {}),
  }));
  const body = { title: p.title, ...on, emoji: p.emoji, about: p.about, version: p.version, updated: p.updated, ...(panels ? { view: viewSaid(p.dash) } : {}), widgets: rows };
  const mentions = mentioned(named, p.title, p.about, ...widgets.map((w) => w.title));
  // Reserve the actual header and every card before allocating data. Small values go first,
  // leaving the rest of the budget for larger cards without changing their display order.
  let room = PAGE_BYTES - jsonBytes(rec("page", p.id, body, mentions));
  const parts = widgets.map((w, i) => {
    const row = rows[i];
    const answer = row.panel ? answers[w.id] : null;
    return { w, row, answer, size: row.panel ? jsonBytes(answer?.data ?? null) : savedFile(w).size };
  }).sort((a, b) => b.size - a.size);
  while (parts.length) {
    const limit = Math.min(WIDGET_BYTES, Math.floor(room / parts.length) - jsonBytes({ data: {} }));
    const { w, row, answer, size } = parts.pop()!;
    if (row.panel) {
      if (!answer) continue;
      const overhead = jsonBytes({ cut: true, ...(w.type === "html" ? { data: null, height: w.shape?.height } : {}) });
      const fit = fitAnswer(answer.data, limit - overhead);
      row.data = w.type === "html" ? { data: fit?.data ?? null, height: w.shape?.height } : fit?.data ?? {};
      if (!fit || fit.cut) row.cut = true;
    } else if (size > limit) {
      row.dataFile = savedFile(w);
    } else {
      row.data = savedData(w);
    }
    room -= jsonBytes({ data: row.data, dataFile: row.dataFile, cut: row.cut });
  }
  return rec("page", p.id, body, mentions);
}
// Serve only files named in the current record for the recipient, including saved data too large to inline.
export function fileOfPage(p: Row, sha: string, record: Rec): Buffer | null | "blob" {
  if (p.kind === "artifact") return Object.values((p.files || {}) as Record<string, Row>).some((f) => f.sha === sha) || (p.rows?.sha === sha && isItsRows(p)) ? "blob" : null;
  const dataId = (record.body.widgets as Row[]).find((w) => w.dataFile?.sha === sha)?.id;
  for (const w of (p.widgets || []) as Row[]) {
    if (w.id === dataId && !w.query) {
      const bytes = Buffer.from(JSON.stringify(savedData(w)));
      if (sha256(bytes) === sha) return bytes;
    }
    if (w.type !== "html") continue;
    const code = codeOfWidget(w);
    if (sha256(code) === sha) return code;
  }
  return null;
}
// `on`: for someone on it, its note, who's on it, who's asked, what they may do there, and its pull requests.
export function taskRecord(t: Row, threads: string[], on: { people: Someone[]; asked: Someone[]; prs: Row[]; role: Role | null } | null = null): Rec {
  return rec("task", t.id, { title: t.text, done: !!t.done, done_at: t.done_at, updated: t.updated || t.done_at || t.created, threads, ...(on ? { note: t.note, people: on.people, ...(on.asked.length ? { asked: on.asked } : {}), prs: on.prs, role: on.role } : {}) });
}
// A record's key for someone it goes to: its id, or for one in something of yours with people elsewhere in it (a
// thread of someone else's in a group of yours), that and the space, as the same thread may be in two.
export const keyOf = (r: Pick<Rec, "id" | "space">) => (r.space ? `${r.space}/${r.id}` : r.id);

// More of what someone may see, from the parts that keep their own (./api/people-comments.ts, ./api/people-spaces.ts):
// comments on the threads they get, groups and tasks they're in with what's in them.
type Source = (viewer: User, me: User, threads: Set<string>, named: Named) => Rec[];
export const recordSources: Source[] = [];

// Your tasks and your docs someone gets, which is also what your list of what they see says (./api/sees.ts): the ones
// they're on, a doc's with the docs inside it; and those in a group they're in, which they view, a done task for as long as
// your own lists have it.
export const tasksFor = (viewer: User, me: User): Task[] =>
  Object.values(state.tasks || {}).filter((t) => t.owner === me.id && !t.removed && !t.scope && !!taskMay(viewer, t) && (!!taskRole(viewer.id, t) || !t.done || Date.now() - Date.parse(t.done_at) < TASKS_DONE_MS));
export const docsFor = (viewer: User, me: User): Note[] => Object.values(state.notes || {}).filter((n) => n.owner === me.id && !n.archived && !!noteMay(viewer, n));

// Everything `viewer` (someone elsewhere, their row here) may see of `me`'s, as records: your card; your agents and
// threads shared with them; your own threads (talks), pages and tasks they're on, or in a group with. `named`: whom each @handle names (people your page knows: nobody else can be named).
// `work`: false leaves out the threads' work, for what only counts them (./api/sees.ts).
export function recordsFor(viewer: User, me: User, handle: string, named: Named, { work = true } = {}): Rec[] {
  const req = { user: viewer };
  const v = viewForReq(req);
  const out: Rec[] = [personRecord(me, handle, contactOf(viewer.id, me.id) ? presence.id() : null)];
  const agents = new Set<string>();
  for (const a of v.agents) {
    if (a.owner !== me.username) continue;
    agents.add(a.id);
    out.push(agentRecord(a));
  }
  const threads = new Set<string>();
  for (const s of [...v.sessions, ...(v.talks || [])] as Row[]) {
    if (s.owner && s.owner !== me.username) continue;
    const t = threadSeen(req, s.id);
    if (!t) continue;
    threads.add(s.id);
    out.push(threadRecord({ ...s, ...t.record, id: s.id, agent: s.agent ?? null, view_only: threadMay(req, s.id) === "view" }, t.messages as Row[], named));
    if (work) out.push(...workRecords(s.id));
  }
  for (const p of v.pages as Row[]) if (!p.archived && (p.owner == null || p.owner === me.username)) {
    const role = pageRole(state.pages[p.id] || (p as Page), viewer.username);
    out.push(pageRecord(state.pages[p.id] || p, named, role, role ? whoIn(`page:${p.id}`) : [], askedFor(`page:${p.id}`, role), p.kind === "artifact" && role ? copyOf(`page:${p.id}`, viewer.id) : null));
  }
  // Your tasks: one they're on (people-spaces.ts put them on it), with every thread on it; one in a group they're in, with
  // the threads on it they see.
  for (const t of tasksFor(viewer, me)) {
    const role = taskRole(viewer.id, t);
    const on = t.posts.map((e) => e.post);
    out.push(taskRecord(t, role ? on : on.filter((id) => threads.has(id)), { ...taskOn(t), asked: askedFor(`task:${t.id}`, role), role }));
  }
  for (const fn of recordSources) out.push(...fn(viewer, me, threads, named));
  // One record a key: yours first, then what others' parts pass on (whose ids they picked).
  const seen = new Set<string>();
  return out.filter((r) => !seen.has(keyOf(r)) && !!seen.add(keyOf(r)));
}
// The sealed copy of one of yours for someone it's for (./api/public-site.ts says).
let copyOf: (item: string, uid: string) => { id: string; key: string } | null = () => null;
export const copiesFor = (f: typeof copyOf) => void (copyOf = f);
// Who's on a task (you, people elsewhere), and its pull requests, for the people on it.
export type Someone = { acct: string; handle: string; role?: string; made?: boolean };
let whoOf: (uid: string) => Someone | null = () => null;
// Everyone in one of yours (`space`), each with their role.
let whoIn: (space: string) => Someone[] = () => [];
// Who's asked into it and hasn't answered, for whoever says who's on it: its Owners.
let whoAsked: (space: string) => Someone[] = () => [];
export const askedFor = (space: string, role: Role | null): Someone[] => (role === "own" ? whoAsked(space) : []);
export const setWhoOf = (fn: typeof whoOf, all: typeof whoIn, asked: typeof whoAsked) => ((whoOf = fn), (whoIn = all), (whoAsked = asked));
function taskOn(t: Task) {
  const people = whoIn(`task:${t.id}`);
  const prs = ((t.ship?.items || []) as Row[]).filter((x) => x.kind === "pr").map((x) => ({ url: x.url, title: x.title, state: x.gh?.state || (x.landed ? "merged" : null), number: x.number, repo: x.repo }));
  return { people, prs };
}
