// A hook's wake (ab_when, hooks.ts), read back for the page to draw: what it waited for, how each came out, and the
// thread's note to itself. The message says it in words for its agent (hookHeader, wakeText); `wait`, which the
// thread's machine keeps beside them, says which threads, pull requests or tasks they are. One from before `wait`, or
// from a machine that hasn't updated, is read from its words alone, and one whose words don't read is null: the page
// then shows them as they are.

import { HOOK_HEADER, HOOK_MISSED, phrase, saysMissed, UNTIL } from "./hooks.ts";
import type { Hook, HookOn, HookSubject, HookWait, HookWake, HookWhat, Iso } from "./types.ts";

// One thing it waited for, or heard of.
export interface WakeItem {
  on: HookOn;
  // A thread's id, a pull request's URL or a task's id; null when only its name is known.
  key: string | null;
  // "Claude rook 2", "#12", "acme/shop#12", a task's words.
  name: string;
  // A pull request's.
  title: string;
  // What happened to it, or null: nothing did by the deadline.
  what: HookWhat | null;
  // Who did it ("@maria"), and what was said: a verdict's line, a question, an error, the checks that failed.
  who: string;
  line: string;
}
export interface Wake {
  // It got what it waited for, something else settled it, or its deadline passed.
  end: "met" | "missed" | "expired";
  until: HookWhat | null;
  // Its deadline, when that's what woke it.
  by: Iso | null;
  say: string;
  items: WakeItem[];
  // The last wake its thread takes until its person writes in it (PING_MAX_HOPS).
  last: boolean;
}

// What a machine keeps on a wake's message, of the hook it took.
export const waitOf = (h: Hook): HookWait => ({ on: h.on, until: h.until, all: h.all, subjects: h.subjects.map((s) => ({ key: s.key, label: s.label })), by: h.by, say: h.say });
// The two as a message keeps them: which hook woke it, as its server has always taken it, and the wait beside it, a
// field of its own, which a server that hasn't updated drops. (One it doesn't know in `hook` would be refused, and the
// message with it.)
export const wakeFields = (hook: (HookWake & { wait?: HookWait }) | null | undefined): { hook?: HookWake; wait?: HookWait } => {
  if (!hook) return {};
  const { wait, ...h } = hook;
  return { hook: h, ...(wait ? { wait } : {}) };
};

/* ---------- its words ---------- */

const SAID = "You said, when you made it: ";
const REF = String.raw`(?:[\w.-]+\/[\w.-]+)?#\d+`;
// "#12 (Record the zoom)": a pull request's label. A long one is cut, and loses its last bracket.
const PR_LABEL = new RegExp(`^(${REF})(?: \\((.*?)\\)?)?$`, "s");
const prLabel = (label: string): { name: string; title: string } => {
  const m = PR_LABEL.exec(label);
  return m ? { name: m[1], title: m[2] || "" } : { name: label, title: "" };
};
const WHATS = [...new Set([...UNTIL.pr, ...UNTIL.thread, ...UNTIL.task])];

type Read = { on: HookOn; what: HookWhat; name: string; who?: string; line?: string };
// A line of a wake's: what an op said (eventsOf), or how things stood when it was made (NOW_TEXT, server/api/hooks.ts).
const THREAD: [RegExp, HookWhat][] = [
  [/^(.+?)'s turn ended with an error: (.*)$/s, "failed"],
  [/^(.+?) finished its turn(?:: "(.*)")?$/s, "idle"],
  [/^(.+?) isn't working: its turn ended$/s, "idle"],
  [/^(.+?) says its work is done(?:: "(.*)")?$/s, "done"],
  [/^(.+?) asks its person: "(.*)"$/s, "needs_you"],
  [/^(.+?) is waiting on a question to its person$/s, "needs_you"],
  [/^(.+?) (?:was|is) archived$/s, "archived"],
  [/^(.+?) (?:has )?ended(?: \((.*)\))?$/s, "gone"],
];
const TASK: [RegExp, HookWhat][] = [
  [/^The task "(.*)" was ticked off(?: by its person)?$/s, "done"],
  [/^The task "(.*)" was sent to an agent(?: \((?:.*)\))?$/s, "sent"],
  [/^The task "(.*)" was removed$/s, "removed"],
  [/^(.+) says its work is done$/s, "done"],
  [/^(.+) was sent to an agent$/s, "sent"],
  [/^(.+) is gone$/s, "removed"],
];
const names = (s: string): string => s.replace(/`/g, "").trim();
// [what it says, what happened, where in it the pull request, who did it and the rest are]
const PR: [RegExp, HookWhat, (m: RegExpExecArray) => { name: string; who?: string; line?: string }][] = [
  [/^(?:(@\S+) merged|Merged) (#\d+) into `/, "merged", (m) => ({ name: m[2], who: m[1] })],
  [/^(#\d+) was closed without merging$/, "closed", (m) => ({ name: m[1] })],
  [/^(?:A check|\S+ checks) failed on (#\d+)(?:: (.*))?$/s, "checks_failed", (m) => ({ name: m[1], line: names(m[2] || "") })],
  [/^Checks pass on (#\d+) again$/, "checks_pass", (m) => ({ name: m[1] })],
  [/^(?:(@\S+)|A reviewer) asked for changes on (#\d+)(?:: (.*))?$/s, "changes_requested", (m) => ({ name: m[2], who: m[1], line: m[3] })],
  [/^(@\S+) approved (#\d+)$/, "approved", (m) => ({ name: m[2], who: m[1] })],
  [/^(#\d+) was approved$/, "approved", (m) => ({ name: m[1] })],
  [/^(#\d+) conflicts with `/, "conflicts", (m) => ({ name: m[1] })],
  [/^(@.+) commented on (#\d+)$/s, "commented", (m) => ({ name: m[2], who: m[1] })],
];
const PR_NOW: [RegExp, HookWhat][] = [
  [/^(.+) is merged$/s, "merged"],
  [/^(.+) is closed$/s, "closed"],
  [/^(.+) has failing checks$/s, "checks_failed"],
  [/^(.+) has its checks passing$/s, "checks_pass"],
  [/^(.+) is approved$/s, "approved"],
  [/^(.+) has changes asked for$/s, "changes_requested"],
  [/^(.+) conflicts with its base$/s, "conflicts"],
];
function readLine(text: string, on: HookOn | null): Read | null {
  const plain = (kind: HookOn, list: [RegExp, HookWhat][]): Read | null => {
    for (const [re, what] of list) {
      const m = re.exec(text);
      if (m) return { on: kind, what, name: m[1], line: kind === "thread" ? m[2] || "" : "" };
    }
    return null;
  };
  if (!on || on === "pr") {
    for (const [re, what, of] of PR) {
      const m = re.exec(text);
      if (m) return { on: "pr", what, ...of(m) };
    }
    const now = plain("pr", PR_NOW);
    if (now && (on || PR_LABEL.test(now.name))) return now;
  }
  if (on === "task" || (!on && /^The task "/.test(text))) return plain("task", TASK);
  return !on || on === "thread" ? plain("thread", THREAD) : null;
}

// What it waited until, as its header says: "#12 (Record the zoom) is merged", "each of A and B finishes its turn".
function untilOf(said: string): { names: string; until: HookWhat; all: boolean } | null {
  for (const what of WHATS) {
    const end = ` ${phrase(what)}`;
    if (said.endsWith(end)) return { names: said.slice(0, -end.length).replace(/^each of /, ""), until: what, all: /^each of /.test(said) };
  }
  return null;
}
// The names in it, one by one, where that's sure: a pull request starts with its number, and a thread's name has no
// comma. A task's words may hold anything, so they stay together.
function split(all: string, on: HookOn): string[] {
  if (on === "pr") return all.split(new RegExp(`(?:, | and | or )(?=${REF}(?: \\(|,|$| and | or ))`));
  return on === "thread" ? all.split(/, | and | or /) : [all];
}
const onOf = (until: HookWhat): HookOn => (UNTIL.pr.includes(until) ? "pr" : until === "sent" ? "task" : "thread");

// A message a hook woke its thread with, read.
export function wakeOf(m: { text?: string | null; hook?: HookWake | null; wait?: HookWait | null }): Wake | null {
  const text = String(m.text || "");
  const head = HOOK_HEADER.exec(text)?.[0];
  if (!head) return null;
  const wait = m.wait?.subjects?.length ? m.wait : null;
  let body = text.slice(head.length).trim();
  let say = "";
  if (body.startsWith(SAID)) {
    // The note may have blank lines of its own: as the machine kept it, or up to where what happened starts.
    const given = wait?.say || "";
    const at = given && body.startsWith(given, SAID.length) ? SAID.length + given.length : lastPart(body);
    say = body.slice(SAID.length, at).trim();
    body = body.slice(at).trim();
  }
  const hops = /\. Wake (\d+)\/(\d+) without your person\./.exec(head);
  const last = !!hops && Number(hops[1]) >= Number(hops[2]);
  const expired = !!m.hook?.expired || /^It didn't happen by /.test(body);
  const missed = !expired && (HOOK_MISSED.test(head) || saysMissed(body));
  const said = /(?:happened:|You waited until) (.*?)(?:\. Wake \d+\/\d+ without your person)?\. The lines below are what agentbook saw/s.exec(head)?.[1] || "";
  const waited = untilOf(said);
  const until = wait?.until || waited?.until || null;

  // What happened, a line each.
  const lines = body
    .replace(/^It didn't happen by [^\n]*(?:\n\nWhat did happen:)?/, "")
    .replace(/^Not (?:all of )?what you waited for:\s*/, "")
    .split("\n")
    .map((l) => l.replace(/^- /, "").trim())
    .filter(Boolean);
  // (A task done and a thread done read the same in the header, but not here.)
  const on: HookOn | null = wait?.on || (until && until !== "done" ? onOf(until) : null);
  const read = lines.map((l) => readLine(l, on));
  if (read.some((x) => !x)) return null;
  const kind: HookOn = on || read[0]?.on || "thread";
  const subjects: HookSubject[] = wait?.subjects || (waited ? split(waited.names, kind).map((label) => ({ key: "", label })) : []);

  const left = [...subjects];
  const items = read.map((x, i): WakeItem => {
    // One waiting for all of them says each in the order it named them.
    const whole = !!(wait ? wait.all : waited?.all) && read.length === subjects.length;
    const s = whole ? subjects[i] : theirs(x, subjects);
    if (s) left.splice(left.indexOf(s), left.includes(s) ? 1 : 0);
    return item(x.on, s, x);
  });
  // At its deadline: those nothing happened to.
  if (expired) for (const s of left) items.push(item(kind, s, null));
  if (!items.length) return null;
  const by = expired ? wait?.by || /^It didn't happen by (\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC/.exec(body)?.slice(1).join("T").concat(":00Z") || null : null;
  return { end: expired ? "expired" : missed ? "missed" : "met", until, by, say, items, last };
}
// Where the words after a note start: its last part, or the one that says what happened under a line of its own.
function lastPart(body: string): number {
  const at = Math.max(body.lastIndexOf("\n\nNot what you waited for: "), body.lastIndexOf("\n\nNot all of what you waited for:\n"), body.lastIndexOf("\n\nNot what you waited for:\n"), body.lastIndexOf("\n\nIt didn't happen by "));
  if (at > 0) return at;
  const last = body.lastIndexOf("\n\n");
  return last > 0 ? last : body.length;
}
// Which of what it waited for a line is about.
function theirs(x: Read, subjects: HookSubject[]): HookSubject | null {
  if (subjects.length === 1) return subjects[0];
  const n = /#(\d+)/.exec(x.name)?.[1];
  const hit = subjects.filter((s) => (x.on === "pr" ? new RegExp(`#${n}$`).test(prLabel(s.label).name) : s.label === x.name || (s.label.endsWith("…") && x.name.startsWith(s.label.slice(0, -1)))));
  return hit.length === 1 ? hit[0] : null;
}
function item(on: HookOn, s: HookSubject | null, x: Read | null): WakeItem {
  const label = s?.label || x?.name || "";
  const { name, title } = on === "pr" ? prLabel(label) : { name: label, title: "" };
  return { on, key: s?.key || null, name, title, what: x?.what || null, who: x?.who || "", line: (x?.line || "").trim() };
}
