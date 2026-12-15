#!/usr/bin/env node
// One doc on several of your machines, changed on each while they can't reach each other (plugin/shared/notes-hubs.ts):
// whichever order they hear from each other in, each comes out with the same doc, with every change in it, and then
// they're quiet. Written cases first: the same words, a comment resolved on one, settings on two, a machine with older
// code. Then random ones: SEED and RUNS say which and how many. Run: node test/notes-hubs.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createStore } from "../plugin/shared/store.ts";
import { dropTypedOn, putNote } from "../plugin/shared/notes-hubs.ts";
import { headRow } from "../plugin/shared/notes.ts";
import { canonical } from "../plugin/shared/signed.ts";
import type { Note, NoteVersion } from "../plugin/shared/types.ts";

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more, null, 1)}` : ""}`);
  if (!cond) failures++;
};
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-notes-hubs-"));
const rand = ((s) => () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff))(Number(process.env.SEED) || 7);
const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];

// The clock every machine reads, which the test moves.
let now = Date.parse("2026-12-01T09:00:00.000Z");
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a: ConstructorParameters<typeof Date> | []) {
    super(...((a.length ? a : [now]) as [number]));
  }
  static now = () => now;
} as DateConstructor;

type Op = Parameters<ReturnType<typeof createStore>["commit"]>[0];
let made = 0;
// A machine: a store of its own, and what it has yet to send each of the others. `old`: with agentbook from before, which
// takes the later copy whole and says nothing of clocks.
class Hub {
  store = createStore({ file: path.join(HOME, `${made++}.db`) });
  due = new Set<Hub>();
  name: string;
  old: boolean;
  constructor(name: string, old = false) {
    this.name = name;
    this.old = old;
  }
  get note(): Note {
    return this.store.state.notes.doc;
  }
  get rows(): NoteVersion[] {
    return this.store.state.note_versions;
  }
  do(op: object) {
    now += 1000;
    const was = structuredClone({ text: this.note?.text, head: this.note?.head, met: this.note?.met });
    this.store.commit({ ...(this.old ? {} : { hub: this.name }), ...op } as Op);
    if (this.old && this.note.text !== was.text) {
      // As older code leaves it: the head it had, and a version that says nothing of clocks, by its number alone.
      const row = this.rows.at(-1)!;
      for (const k of ["clock", "hub", "emoji"] as const) delete row[k];
      row.id = `doc@${row.v}`;
      if (was.head) this.note.head = was.head;
      else delete this.note.head;
      delete this.note.set;
    }
    for (const h of all) if (h !== this) this.due.add(h);
  }
  write(change: (s: string) => string, by: object = { user: "olga" }, more: object = {}) {
    this.do({ t: "note.write", nid: "doc", by, hand: "user" in by, text: change(this.note.text), ...more });
  }
  send(to: Hub): boolean {
    if (!this.due.delete(to) || !this.note) return false;
    const got = structuredClone(this.note);
    const rows = structuredClone(this.rows.slice(-20));
    if (!to.note || to.old) {
      if (to.note && String(got.changed) <= String(to.note.changed)) {
        to.store.commit({ t: "record.put", kind: "notes", id: "doc", record: null, rows: { note_versions: rows.filter((r) => !to.rows.some((x) => x.id === r.id)) as never }, from: this.name } as Op);
        return true;
      }
      to.store.commit({ t: "record.put", kind: "notes", id: "doc", record: got as never, rows: { note_versions: rows.filter((r) => !to.rows.some((x) => x.id === r.id && x.at === r.at)) as never }, from: this.name } as Op);
      for (const h of all) if (h !== to && h !== this) to.due.add(h);
      return true;
    }
    const put = putNote(to.note, got, to.rows, rows);
    if (!put) return false;
    to.store.commit({ t: "record.put", kind: "notes", id: "doc", record: put.note as never, rows: { note_versions: put.rows as never }, from: put.own ? null : this.name } as Op);
    for (const h of all) if (h !== to && (put.own || h !== this)) to.due.add(h);
    return true;
  }
}
let all: Hub[] = [];
const say = (n: Note) => canonical(JSON.parse(JSON.stringify({ ...n, rev: 0 })));
// They hear from each other, in any order, until none has anything to send. -> how many times one took something.
function meet(hubs = all): number {
  let n = 0;
  for (let i = 0; i < 400; i++) {
    const going = hubs.flatMap((a) => [...a.due].filter((b) => hubs.includes(b)).map((b) => [a, b] as const));
    if (!going.length) return n;
    const [a, b] = pick(going);
    if (a.send(b)) n++;
  }
  return Number.POSITIVE_INFINITY;
}
const agree = () => all.every((h) => say(h.note) === say(all[0].note));
const TEXT = "We open on Tuesday.\n\nTwo hundred people are on the list.\n\n- Write to them\n- Open the doors\n\n| What | Cost |\n| --- | --- |\n| Hosting | 10 |\n\nThen we wait.\n";
function fresh(names = ["a", "b"], text = TEXT, old: string[] = []): Hub[] {
  for (const h of all) h.store.close?.();
  all = names.map((x) => new Hub(x, old.includes(x)));
  now += 3600e3;
  all[0].do({ t: "note.create", nid: "doc", owner: "olga", by: { user: "olga" }, hand: true, title: "Launch", text });
  meet();
  now += 3600e3;
  return all;
}
const open = (n: Note) => n.suggestions.filter((s) => s.state === "open");

/* ---------- each changed it apart ---------- */

let [a, b, c] = fresh();
a.write((s) => s.replace("Tuesday", "Friday"));
b.write((s) => s.replace("Then we wait.", "Then we write to them."));
let took = meet();
check(agree() && a.note.text === TEXT.replace("Tuesday", "Friday").replace("Then we wait.", "Then we write to them."), "a paragraph changed on each: both have both", [a.note.text, b.note.text]);
check(a.note.last.merged && !open(a.note).length && !a.note.met && took <= 4, "in a version of their own, and then they're quiet", took);
check(headRow(a.note, a.rows)?.text === a.note.text && a.rows.filter((r) => r.v >= 2).length === 3 && canonical(a.rows.map((r) => r.id).sort()) === canonical(b.rows.map((r) => r.id).sort()), "with what each wrote kept as versions on both", a.rows.map((r) => r.id));

a.write((s) => s.replace("Friday", "Saturday"));
took = meet();
check(agree() && b.note.text.includes("Saturday") && took === 1 && !b.note.last.merged, "one changed after the other heard it is only taken", took);

[a, b] = fresh();
for (const day of ["Friday", "Saturday", "Sunday"]) {
  a.write((s) => s.replace(/on \w+day/, `on ${day}`));
  meet();
}
b.write((s) => s.replace("wait", "rest"));
a.write((s) => s.replace("Sunday", "Monday"));
meet();
check(agree() && /on Monday/.test(a.note.text) && /we rest/.test(a.note.text) && a.rows.length === b.rows.length && a.rows.length <= 5, "typing that's heard as it goes on is one version on both", [a.rows.map((r) => [r.id, r.at]), b.rows.map((r) => [r.id, r.at])]);

/* ---------- the same words ---------- */

[a, b] = fresh();
a.write((s) => s.replace("Tuesday", "Friday"));
b.write((s) => s.replace("Tuesday", "Monday"));
took = meet();
let s = open(a.note);
check(agree() && a.note.text.includes("on Monday.") && s.length === 1 && s[0].find === "Monday" && s[0].replace === "Friday" && s[0].met && a.note.comments.some((x) => x.id === s[0].comment && x.quote === "Monday" && x.msgs[0].sugg === s[0].id), "the same word on each: the later stays, and the other is a suggestion beside it, once", [a.note.text, s]);
a.do({ t: "note.settle", nid: "doc", sid: s[0].id, keep: true, by: { user: "olga" } });
b.write((x) => x.replace("Two hundred", "Three hundred"));
meet();
check(agree() && a.note.text.includes("on Friday.") && a.note.text.includes("Three hundred") && !open(a.note).length && !a.note.met, "accepted on one as the other goes on: both, settled on both", [a.note.text, a.note.suggestions]);

[a, b] = fresh();
a.write((x) => x.replace("Tuesday", "Friday"));
b.write((x) => x.replace("Tuesday", "Monday"), { agent: "claude", post: "p1" });
meet();
s = open(a.note);
check(agree() && a.note.text.includes("on Friday.") && s.length === 1 && s[0].replace === "Monday" && s[0].by.agent === "claude" && a.note.met?.length === 1, "a person's words stay over an agent's, though the agent's were later", [a.note.text, s]);

[a, b] = fresh();
a.write((x) => x.replace("| 10 |", "| 20 |"));
b.write((x) => x.replace("| 10 |", "| 30 |"));
meet();
const left = a.note.met?.[0]?.left;
check(agree() && a.note.text.includes("| 30 |") && left && [a, b].every((h) => h.rows.find((r) => r.id === left)?.text.includes("| 20 |")), "a table's cell: the other is in a version the doc points to, on both", [a.note.met, a.rows.map((r) => r.id)]);

/* ---------- what isn't its text ---------- */

[a, b, c] = fresh(["a", "b", "c"]);
a.do({ t: "note.comment", nid: "doc", cid: "c1", mid: "m1", quote: "Tuesday", text: "Sure?", by: { user: "olga" } });
a.do({ t: "note.comment", nid: "doc", cid: "c2", mid: "m2", quote: "wait", text: "How long?", by: { user: "olga" } });
meet();
a.do({ t: "note.resolve", nid: "doc", cid: "c1", resolved: true, by: { user: "olga" } });
b.do({ t: "note.reply", nid: "doc", cid: "c2", mid: "m3", text: "A week", by: { user: "ben" } });
b.do({ t: "note.comment", nid: "doc", cid: "c3", mid: "m4", quote: "", text: "Nice", by: { user: "ben" } });
c.do({ t: "note.reply", nid: "doc", cid: "c2", mid: "m5", text: "Two", by: { user: "cara" } });
c.write((x) => x.replace("list", "long list"));
meet();
const by = (id: string) => a.note.comments.find((x) => x.id === id)!;
check(agree() && by("c1").resolved && by("c3") && by("c2").msgs.map((m) => m.id).join() === "m2,m3,m5" && a.note.text.includes("long list"), "a comment resolved on one machine, a reply on two, and a change of the text on a third: all of it", a.note.comments);
b.do({ t: "note.resolve", nid: "doc", cid: "c1", resolved: false, by: { user: "olga" } });
c.write((x) => x.replace("long list", "longer list"));
meet();
check(agree() && !by("c1").resolved, "and opened again on one, it's open");

[a, b] = fresh();
a.do({ t: "note.visibility", nid: "doc", visibility: "public" });
a.do({ t: "note.person", nid: "doc", user: "ben", role: "comment", by: "olga" });
b.do({ t: "note.write", nid: "doc", by: { user: "olga" }, look: { font: "serif" }, guide: "Keep it short" });
b.do({ t: "note.write", nid: "doc", by: { user: "olga" }, hand: true, title: "Launch plan" });
a.do({ t: "note.write", nid: "doc", by: { user: "olga" }, hand: true, emoji: "🚀" });
meet();
check(agree() && a.note.visibility === "public" && a.note.people?.[0]?.role === "comment" && a.note.look?.font === "serif" && a.note.guide === "Keep it short" && a.note.title === "Launch plan" && a.note.emoji === "🚀", "who sees it and who's on it, set on one, its look, instructions and title on the other, an icon on the first: all of them", a.note);
a.do({ t: "note.person", nid: "doc", user: "ben", remove: true, by: "olga" });
b.write((x) => x.replace("wait", "rest"));
meet();
check(agree() && !a.note.people?.length, "someone taken off it on one isn't put back by a change of its text on the other", a.note.people);

[a, b] = fresh();
a.do({ t: "note.archive", nid: "doc" });
b.write((x) => x.replace("wait", "rest"));
meet();
check(agree() && a.note.archived && a.note.text.includes("rest"), "archived on one and changed on the other: both", a.note.archived);

/* ---------- a machine with older code ---------- */

// It says what it wrote before it hears of this one's: it takes a later copy whole, and then only its versions have its own.
[a, b] = fresh(["a", "b"], TEXT, ["b"]);
b.write((x) => x.replace("Tuesday", "Friday"));
a.write((x) => x.replace("wait", "rest"));
b.send(a);
took = meet();
check(agree() && a.note.text.includes("Friday") && a.note.text.includes("we rest") && took < 8, "a machine with agentbook from before: what it wrote is put together with this one's, and it takes that", [took, a.note.text, b.note.text]);
b.write((x) => x.replace("Friday", "Saturday"));
took = meet();
check(agree() && a.note.text.includes("Saturday") && a.note.text.includes("we rest") && took < 5, "and goes on from it", [took, a.note.text]);
b.write((x) => x.replace("Two hundred", "Three hundred"));
a.write((x) => x.replace("Open the doors", "Open the gates"));
b.send(a);
meet();
check(agree() && a.note.text.includes("Three hundred") && a.note.text.includes("gates") && a.note.text.includes("Saturday"), "apart again: both again", a.note.text);

[a, b, c] = fresh(["a", "b", "c"], TEXT, ["a", "b", "c"]);
a.write((x) => x.replace("Tuesday", "Friday"));
meet();
for (const h of all) h.old = false;
a.write((x) => x.replace("Two hundred", "Three hundred"));
b.write((x) => x.replace("wait", "rest"));
took = meet();
check(agree() && /Friday[^]*Three hundred[^]*we rest/.test(a.note.text) && took < 14, "a doc from before versions had clocks, changed apart once they all have this", [took, a.note.text]);

// Two machines made the same number of changes apart with older code, and one heard of the other's: its versions are
// there, its text isn't.
[a, b] = fresh(["a", "b"], TEXT, ["a", "b"]);
a.write((x) => x.replace("Tuesday", "Friday"));
b.write((x) => x.replace("wait", "rest"));
for (const h of all) h.old = false;
meet();
check(agree() && a.note.text.includes("Friday") && a.note.text.includes("rest"), "and what they wrote apart before that", a.note.text);

/* ---------- any changes, in any order ---------- */

const WORDS = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima".split(" ");
const RUNS = Number(process.env.RUNS) || 60;
let lost = 0;
let twiceOld = 0;
let twiceNew = 0;
let firstTwice = "";
let apart = 0;
let loud = 0;
let most = 0;
let first = "";
for (let run = 0; run < RUNS; run++) {
  const hubs = fresh(["a", "b", "c"], TEXT, rand() < 0.25 ? ["c"] : []);
  let k = 0;
  const marks: string[] = [];
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 4; i++) {
      const h = pick(hubs);
      const who = rand() < 0.3 ? { agent: "claude", post: `p-${h.name}` } : { user: "olga" };
      const what = rand();
      if (what < 0.65) {
        // A word of its own put somewhere, which has to be there in the end: in the text, or in what's beside it.
        const mark = `${pick(WORDS)}${run}x${k++}z`;
        marks.push(mark);
        h.write((s) => {
          const lines = s.split("\n");
          const at = pick(lines.map((l, j) => (/^\w|^- /.test(l) ? j : -1)).filter((j) => j >= 0));
          const words = lines[at].split(" ");
          if (rand() < 0.2) lines.splice(at, 0, `${mark} is a line.`, "");
          else words.splice(1 + Math.floor(rand() * words.length), 0, mark), (lines[at] = words.join(" "));
          return lines.join("\n");
        }, who);
      } else if (what < 0.75) {
        const mark = `${pick(WORDS)}${run}y${k++}z`;
        h.do({ t: "note.comment", nid: "doc", cid: `c${mark}`, mid: `m${mark}`, quote: "", text: mark, by: who });
      } else if (what < 0.85 && open(h.note).length && !h.old) h.do({ t: "note.settle", nid: "doc", sid: pick(open(h.note)).id, keep: rand() < 0.5, by: { user: "olga" } });
      else h.do({ t: "note.write", nid: "doc", by: who, look: { font: pick(["serif", "mono"]) } });
      // Some hear of it at once, some not until later.
      if (rand() < 0.3) {
        const x = pick(hubs);
        const y = pick(hubs);
        if (x !== y && x.send(y)) now += 10;
      }
      if (rand() < 0.2) now += 600e3;
    }
    const n = meet();
    most = Math.max(most, n);
    if (n > 60) loud++;
    if (!agree()) {
      apart++;
      const keys = [...new Set(hubs.flatMap((h) => Object.keys(h.note)))] as (keyof Note)[];
      first ||= `run ${run} (${hubs.map((h) => (h.old ? "old" : "new"))}): ${keys.filter((x) => x !== "rev" && hubs.some((h) => canonical(JSON.parse(JSON.stringify(h.note[x] ?? null))) !== canonical(JSON.parse(JSON.stringify(hubs[0].note[x] ?? null))))).map((x) => `${x}: ${hubs.map((h) => JSON.stringify(h.note[x])).join("\n   ")}`)}`;
    }
  }
  const n = hubs[0].note;
  const kept = [n.text, ...n.suggestions.map((x) => `${x.find} ${x.replace}`), ...hubs[0].rows.map((r) => r.text)].join("\n");
  const gone = marks.filter((m) => !kept.includes(m));
  const twice = marks.filter((m) => n.text.split(m).length > 2);
  if (twice.length) (hubs.some((h) => h.old) ? twiceOld++ : twiceNew++), (firstTwice ||= `run ${run} ${twice} ${hubs.map((h) => h.old)}\n${n.text}`);
  if (gone.length) {
    lost++;
    first ||= `run ${run}: lost ${gone}\n${n.text}`;
  }
}
check(!apart, `${RUNS} times, three machines that changed it apart in any order have the same doc (one of them on older code, in some)`, `${apart} didn't: ${first}`);
check(!lost, "with every word any of them wrote in it, beside it, or in its versions", `${lost} lost some: ${first}`);
check(!twiceNew, "and none of them in its text twice", `${twiceNew} had (and ${twiceOld} with older code): ${firstTwice}`);
check(!loud, `and are quiet after (at most ${most} taken)`);
check(dropTypedOn(all[0].rows, all[0].note).length === all[0].rows.length, "with no version left that typing went on from");

for (const h of all) h.store.close?.();
fs.rmSync(HOME, { recursive: true, force: true });
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
