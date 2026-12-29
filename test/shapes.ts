#!/usr/bin/env node
// How a turn went: what an agent sends with ab_verdict, ab_checks and the rest, checked
// (plugin/shared/shapes.ts), and kept on the reply that ends its turn (the store's session.shape and message.add).
// Run: node test/shapes.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { shapeOf, toAnswer, withDraft } from "../plugin/shared/shapes.ts";
import type { Draft, TurnShape } from "../plugin/shared/types.ts";
import { createStore, publicState, sessionDetail } from "../plugin/shared/store.ts";
import { contextText } from "../plugin/cli/context.ts";
import { createHeldVerdicts } from "../plugin/cli/held-verdicts.ts";
import { QUIET_MS, SHOWN_MAX, renderText } from "../server/show.ts";
import { EMPTY_PICKS, addLine, dropLine, hasNextCard, planReplyChoices, relined, repeats, saidOf, yoursOf } from "../web/components/thread/reply-choices.ts";
import type { ReplyChoicePlan } from "../web/components/thread/reply-choices.ts";
import { clearReplyPicks, pickCard, pickCompare, pickSlot, pickTodo, pickWay, toggleDraftPick, useReply } from "../web/components/thread/reply-state.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};

// ---------- what it sends, checked ----------
check(JSON.stringify(shapeOf({ verdict: "done", line: "  Checkout p95 is\n310 ms  " }).shape) === '{"verdict":{"kind":"done","line":"Checkout p95 is 310 ms"}}', "a verdict and its line, the line on one line");
check(shapeOf({ verdict: "done", line: "Merged to main", stage: "done" }).shape.verdict.stage === "done" && shapeOf({ verdict: "done", line: "On a branch", stage: "idle" }).shape.verdict.stage === "idle", "a verdict accepts stage idle or done");
check(/stage must be one of idle, done/.test(shapeOf({ verdict: "done", line: "x", stage: "merged" }).error), "an unknown verdict stage is turned away");
const coerced = shapeOf({ verdict: "partly", line: "Half built", stage: "done" });
check(coerced.shape.verdict.stage === "idle" && coerced.notes?.some((n) => /stage "done"/.test(n)), "stage done on a partly/needs_you/blocked verdict is coerced to idle with a note");
check(/verdict must be one of/.test(shapeOf({ verdict: "great", line: "x" }).error) && /line is required/.test(shapeOf({ verdict: "done", line: " " }).error), "a verdict it doesn't know, or without a line, is turned away");

// ---------- what agents wrote as prose: on the verdict (calls, open), ab_move, ab_shape's kinds ----------
{
  const v = shapeOf({ verdict: "done", line: "Merged", stands: [{ stop: "Running", ok: false, note: "needs a restart" }], calls: [{ what: "A title no playlist has", chose: "makes a new playlist", other: { label: "Refuse it instead" } }], open: [{ text: "Old posts still live", whose: "you", do: { label: "x" } }, { text: "A second channel on reconnect", whose: "me", do: { label: "Do it", says: "Fix the reconnect" } }] }).shape.verdict;
  check(!("stands" in v), "stands, from an agent told of them before they went, are let go: nothing draws them");
  check(v.calls[0].other.says === "Refuse it instead" && v.calls[0].chose === "makes a new playlist", "calls: what it chose, and the other way as a button");
  check(!v.open[0].do && v.open[1].do.label === "Do it", "open: yours has no button (it's out of agentbook); its agent's has one");
  const ways = shapeOf({ verdict: "done", line: "x", calls: [{ what: "Order", chose: "Machines first", other: [{ label: "Agents first" }, "By name", { label: "By name" }, { label: "By date", says: "Order them by date" }, { label: "A fourth" }] }], open: [{ text: "Push", whose: "me", do: [{ label: "To main" }, { label: "As a PR" }] }, { text: "Log in", whose: "you", do: [{ label: "a" }, { label: "b" }] }, { text: "Fix the doc", whose: "me", do: [] }] }).shape.verdict;
  check(ways.calls[0].other.label === "Agents first" && ways.calls[0].more.map((a) => a.says).join() === "By name,Order them by date", "a call's other ways: a list, three at most, each once, the first apart from the rest");
  check(ways.open[0].do.label === "To main" && ways.open[0].more.length === 1 && !ways.open[1].do && !ways.open[1].more && !ways.open[2].do && !("more" in v.calls[0]), "open: several ways to do one; none for yours, or for an empty list");
  check(!shapeOf({ verdict: "done", line: "x", stands: [{ ok: true }] }).error && /calls must be/.test(shapeOf({ verdict: "done", line: "x", calls: [{ what: "x" }] }).error) && /open must be/.test(shapeOf({ verdict: "done", line: "x", open: [{ text: "x", whose: "them" }] }).error), "a call without what it chose, or an open end without whose, is turned away");

  const mv = shapeOf({ move: { where: "In the Chrome tab", steps: ["Type the tax ID", { text: "Click Next", copy: " 12.345 ", link: "http://x.test" }], then: "I fill in the rest" } }).shape.move;
  check(mv.steps.length === 2 && mv.steps[1].copy === "12.345" && !mv.steps[1].link && mv.done.label === "Done, go on", "move: its steps (a plain https link only), what it does after, and Done, go on unless it says");
  check(/steps must be/.test(shapeOf({ move: { steps: [] } }).error), "a move without steps is turned away");
  // A message to paste elsewhere, longer than a line: cut short, it was wrong once pasted, and nobody was told.
  const paste = `${"Call the address directly. ".repeat(12)}\n\n  then call set_up with bot "Muse".`;
  check(shapeOf({ move: { steps: [{ text: "Send this to Muse", copy: `${paste}\r\n` }] } }).shape.move.steps[0].copy === paste, "move: what to copy stays whole, its lines kept");
  check(shapeOf({ cases: { cases: [{ when: "x", then: "y" }], fixes: [{ label: "Run this", copy: paste }] } }).shape.cases.fixes[0].copy === paste, "cases: what to type stays whole too");
  const most = "x".repeat(6000);
  check(shapeOf({ move: { steps: [{ text: "a", copy: most }] } }).shape.move.steps[0].copy === most && /Nothing was kept: "x{40}…" is 6001 characters, and 6000 is the most/.test(shapeOf({ move: { steps: [{ text: "a", copy: `${most}x` }] } }).error) && /6001 characters/.test(shapeOf({ cases: { cases: [{ when: "x", then: "y" }], fixes: [{ label: "a", copy: `${most}x` }] } }).error), "too long to copy is turned away, never cut");
  // Every other text in a box on the reply, one past its limit at a time: turned away by its length, never cut.
  const long = (n: number) => "y".repeat(n + 1);
  const ok = { text: "Click Next" };
  const past: [string, number, (t: string) => Parameters<typeof shapeOf>[0]][] = [
    ["a move's step", 200, (t) => ({ move: { steps: [{ text: t }] } })],
    ["where a move is", 120, (t) => ({ move: { where: t, steps: [ok] } })],
    ["what comes after a move", 300, (t) => ({ move: { steps: [ok], then: t } })],
    ["a move's button", 40, (t) => ({ move: { steps: [ok], done: { label: t } } })],
    ["what a move's button says", 300, (t) => ({ move: { steps: [ok], done: { label: "Done", says: t } } })],
    ["a flow step's note", 200, (t) => ({ flow: { steps: [{ ...ok, note: t }, ok] } })],
    ["what happens in a case", 300, (t) => ({ cases: { cases: [{ when: "x", then: t }] } })],
    ["a call it made", 300, (t) => ({ verdict: "done", line: "x", calls: [{ what: "x", chose: t }] })],
    ["what's next", 300, (t) => ({ verdict: "done", line: "x", open: [{ text: t, whose: "you" }] })],
    ["a message to send", 6000, (t) => ({ draft: { kind: "message", to: "#x", body: t } })],
    ["a card's text", 300, (t) => ({ cards: [{ title: "x", text: t }] })],
    ["a card's fact", 80, (t) => ({ cards: [{ title: "x", facts: [t] }] })],
    ["a reply to pick", 100, (t) => ({ replies: [t] })],
  ];
  for (const [what, n, sent] of past) {
    const whole = shapeOf(sent(long(n - 1)));
    check(!whole.error && JSON.stringify(whole.shape).includes(long(n - 1)) && shapeOf(sent(long(n))).error?.includes(`is ${n + 1} characters, and ${n} is the most`), `${what}: whole at ${n}, turned away past that`);
  }
  check(!shapeOf({ move: { steps: [ok] } }).error, "one turned away doesn't turn the next away");
  check(shapeOf({ move: { steps: Array(8).fill(ok) } }).shape.move.steps.length === 8 && /8 is the most there, and you sent 9/.test(shapeOf({ move: { steps: Array(9).fill(ok) } }).error), "a ninth step is turned away, not left out");
  check(shapeOf({ verdict: "done", line: "x", gist: [long(300)] }).shape.verdict.gist[0].length === 240, "an older plugin's gist, which nothing draws, doesn't turn its verdict away");

  const fl = shapeOf({ flow: { title: "How a key gets out", steps: [{ who: "CLI", text: "asks" }, { text: "hub checks", state: "on" }, { text: "you approve", state: "if", note: "if marked" }, { text: "x", state: "great" }] } }).shape.flow;
  check(fl.steps.length === 4 && fl.steps[1].state === "on" && fl.steps[2].note === "if marked" && !fl.steps[3].state, "flow: its steps, who does each, the one that matters lit; a state it doesn't know is dropped");
  check(/2 steps or more/.test(shapeOf({ flow: { steps: [{ text: "one" }] } }).error), "a flow of one step is turned away");

  const cs = shapeOf({ cases: { cases: [{ when: "Only on tower", then: "Stays", tone: "ok" }, { when: "On both", then: "Overwritten", tone: "bad" }], fixes: [{ label: "Keep newer", copy: "-u" }, { label: "no copy" }] } }).shape.cases;
  check(cs.cases[1].tone === "bad" && cs.fixes.length === 1, "cases: good and bad, and what to type to change it");

  const pt = shapeOf({ parts: { title: "The folder", unit: "GB", parts: [{ label: "Frames", value: "3.2" }, { label: "Source", value: 0.35, note: "in git" }] } }).shape.parts;
  check(pt.parts[0].value === 3.2 && pt.unit === "GB", "parts: each a number in one unit");
  check(/needs a title/.test(shapeOf({ parts: { parts: [{ label: "a", value: 1 }, { label: "b", value: 2 }] } }).error) && /value a number/.test(shapeOf({ parts: { title: "x", parts: [{ label: "a", value: -1 }, { label: "b", value: 2 }] } }).error) && /2 parts or more/.test(shapeOf({ parts: { title: "x", parts: [{ label: "a", value: 1 }] } }).error), "parts without a title, with a negative part, or of one part, is turned away");

  const wd = shapeOf({ wording: { items: [{ label: "Cover", from: "OLD", to: "NEW" }, { to: "A new line" }], why: "It repeated the title", back: { label: "Switch it back", says: "Put the old cover back" } } }).shape.wording;
  check(wd.items[0].from === "OLD" && !wd.items[1].from && wd.back.says === "Put the old cover back", "wording: old over new (or only new), why, and the way back");

  const cl = shapeOf({ clip: { file: "/api/files/f_12", name: "narration.wav", cues: [{ at: 49.84, text: "Listen here" }, { at: "38.5", text: "The silence" }] } }).shape.clip;
  check(cl.kind === "audio" && cl.cues[0].at === 38.5 && cl.cues[1].at === 49.8, "clip: on the thread by now, its kind by its name, its cues in order to a tenth of a second");
  check(shapeOf({ clip: { file: "https://x.test/cut.mp4", cues: [{ at: 1, text: "x" }] } }).shape.clip.kind === "video", "clip: a video at an https address");
  check(/a recording/.test(shapeOf({ clip: { file: "/api/files/f_1", name: "notes.pdf", cues: [{ at: 1, text: "x" }] } }).error) && /needs its file/.test(shapeOf({ clip: { file: "/tmp/a.wav", cues: [{ at: 1, text: "x" }] } }).error) && /needs cues/.test(shapeOf({ clip: { file: "/api/files/f_1", name: "a.wav", cues: [] } }).error), "a clip that isn't a recording, isn't on the thread yet, or has no cues, is turned away");
}
const c = shapeOf({ checks: [{ status: "failed", label: "Lint", detail: "2 errors, both on main too" }, { status: "not_checked", label: "Production data", detail: "" }, { status: "passed", label: "43 tests" }] }).shape;
check(c.checks.length === 3 && c.checks[0].detail === "2 errors, both on main too" && !("detail" in c.checks[1]) && c.checks[2].status === "passed", "checks: each its status, label and detail, an empty detail left out, and one that passed kept from an older plugin");
check(/status must be one of failed, not_checked/.test(shapeOf({ checks: [{ status: "ok", label: "x" }] }).error) && /needs a label/.test(shapeOf({ checks: [{ status: "not_checked" }] }).error) && /list/.test(shapeOf({ checks: [] }).error), "a check without a status it knows, or a label, or none at all, is turned away");
check(shapeOf({ checks: Array.from({ length: 20 }, (_, i) => ({ status: "not_checked", label: `t${i}` })) }).shape.checks.length === 12, "twelve checks at most");
check(JSON.stringify(shapeOf({ replies: ["Open the PR", " Open the PR ", "", "Not now", "a", "b", "c", "d", "e"] }).shape.replies) === '["Open the PR","Not now","a","b","c","d"]', "replies: trimmed, once each, six at most");
check(/at least one/.test(shapeOf({ replies: [" "] }).error) && /Nothing to show/.test(shapeOf({}).error), "no replies, or nothing at all, is turned away");
check(/is 500 characters, and 200 is the most/.test(shapeOf({ verdict: "found", line: "x".repeat(500) }).error), "a line past 200 characters is turned away, not cut");

// ---------- what it made or found: drafts, cards, slots, its path, what matters ----------
const g = shapeOf({ verdict: "found", line: "x", gist: ["one", " two ", "", "three", "four"] }).shape.verdict;
check(JSON.stringify(g.gist) === '["one","two","three"]', "a verdict's gist: three short lines at most");
const doable = shapeOf({ checks: [{ status: "not_checked", label: "Real iOS Safari", detail: "headless Chrome only", do: " Check it on real iOS Safari " }, { status: "failed", label: "Lint" }] }).shape.checks;
check(doable[0].do === "Check it on real iOS Safari" && !("do" in doable[1]), "a check's do: what to send to have it checked, kept only when given");
const mail = shapeOf({ draft: { kind: "email", to: "a@acme.dev, b@acme.dev", subject: "Raise our limit", body: "Hi,\n\n\n\nCould you   raise it?  \nThanks" } }).shape.drafts[0];
check(mail.kind === "email" && Array.isArray(mail.to) && mail.to.join() === "a@acme.dev,b@acme.dev" && mail.body === "Hi,\n\nCould you   raise it?\nThanks" && mail.cc.length === 0, "an email: who it's to (a list, or one string), its subject, its body with its lines kept");
check(/who it's to/.test(shapeOf({ draft: { kind: "email", subject: "x", body: "y" } }).error) && /subject/.test(shapeOf({ draft: { kind: "email", to: "a@b.c", body: "y" } }).error) && /kind must be one of email, pull_request, invite, message/.test(shapeOf({ draft: { kind: "fax" } }).error), "an email without who it's to or a subject, or a kind it doesn't know, is turned away");
const pr = shapeOf({ draft: { kind: "pull_request", title: "Batch the lookup", body: "Why", branch: "fix-tax", base: "main" } }).shape.drafts[0];
check(pr.title === "Batch the lookup" && pr.branch === "fix-tax" && pr.base === "main", "a pull request: its title, description, branch and base");
const inv = shapeOf({ draft: { kind: "invite", title: "Ledger review", when: "2026-10-30T15:00", minutes: "30", attendees: ["lena@acme.dev"] } }).shape.drafts[0];
check(inv.when === "2026-10-30T15:00" && inv.minutes === 30 && inv.attendees[0] === "lena@acme.dev" && /when it is/.test(shapeOf({ draft: { kind: "invite", title: "x", when: "someday" } }).error), "an invite: when (a time it can read), how long, who");
check(shapeOf({ draft: { kind: "message", to: "#releases", via: "Slack", body: "0.4 is out" } }).shape.drafts[0].via === "Slack" && /who or where/.test(shapeOf({ draft: { kind: "message", body: "x" } }).error), "a message: where it goes and through what");
const hand = shapeOf({ draft: { kind: "handover", to: "@agent:box~claude-2", title: "Drive export", body: "Rerun it with your Drive connector" } }).shape.drafts[0];
check(hand.kind === "handover" && hand.to === "agent:box~claude-2" && hand.title === "Drive export" && hand.body.startsWith("Rerun") && /agent it goes to/.test(shapeOf({ draft: { kind: "handover", body: "x" } }).error) && /prompt/.test(shapeOf({ draft: { kind: "handover", to: "Codex" } }).error) && !("title" in shapeOf({ draft: { kind: "handover", to: "Codex", body: "x" } }).shape.drafts[0]), "a handover: the agent it goes to and the prompt it starts with, its title if any");
check(withDraft([{ kind: "handover", action: null, to: "a", body: "1" }, { kind: "handover", action: null, to: "b", body: "2" }], { kind: "handover", action: null, to: "a", body: "3" }).map((d) => d.body).join() === "2,3", "a handover to the same agent replaces the last");
const shownWith = renderText({ questions: [], sessions: {}, agents: {}, handover: [{ id: "box~claude-2", name: "Personal Claude", machine: "box", kind: "claude-code", bio: "Has  my\nDrive" }] }, null, () => null);
check(/Your person's other agents .*handover/.test(shownWith) && shownWith.includes("Personal Claude") && shownWith.includes("agent:box~claude-2  on box, claude-code: Has my Drive") && !/other agents/.test(renderText({ questions: [], sessions: {}, agents: {} }, null, () => null)), "ab_show lists the person's other agents for a handover, by id, and nothing when there are none");
// ab_show lists only what's going: a session that sleeps never ends, so hundreds of them asleep for months, or put
// away, made it thousands of lines, more than an agent could read.
{
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const row = (id: string, o: Record<string, unknown>) => [id, { id, agent: "claude", label: id, state: "idle", updated: ago(3600e3), title: `T ${id}`, updates: [], attachments: {}, ...o }];
  const crowd = Object.fromEntries([
    row("old-asleep", { asleep: true, updated: ago(90 * 86400e3) }),
    row("old-idle", { updated: ago(QUIET_MS + 3600e3) }),
    row("archived", { archived: true }),
    row("hidden", { hidden: true }),
    row("ended", { state: "done" }),
    row("old-working", { state: "working", effective: "working", updated: ago(9 * 86400e3) }),
    row("old-needs", { effective: "needs", updated: ago(9 * 86400e3) }),
    row("me", { updated: ago(30 * 86400e3) }),
    row("fresh-asleep", { asleep: true, updated: ago(30e3) }),
    ...Array.from({ length: SHOWN_MAX }, (_, i) => row(`r${String(i).padStart(2, "0")}`, { updated: ago((i + 2) * 60e3) })),
  ]);
  const out = renderText({ questions: [], sessions: crowd, agents: {}, tasks: {} }, "me", () => null);
  const rows = out.split("Sessions going")[1].split("\n\n")[0].split("\n").slice(1).filter((l) => /^ {2}\S/.test(l) && !/^ {2}and \d+ more/.test(l)).map((l) => l.trim().split(/\s+/)[0]);
  check(!["old-asleep", "old-idle", "archived", "hidden", "ended"].some((x) => rows.includes(x)), "ab_show leaves out threads asleep or quiet for days, archived, hidden or ended");
  check(rows.slice(0, 2).sort().join() === "old-needs,old-working" && rows.length === SHOWN_MAX && rows.includes("fresh-asleep") && !rows.includes("me"), "it lists what's working or needs the person first, however old, then the latest (asleep too), at most " + SHOWN_MAX);
  const more = out.match(/and (\d+) more \((\d+) past the latest 30, the rest quiet for over 2 days or archived\): ab_search finds them/);
  check(/Sessions going \(33\)/.test(out) && more?.[1] === "8" && more?.[2] === "3" && /Your thread\n {2}Title: T me/.test(out), "and says how many more, and how ab_search finds them; its own thread has its own part");
}
const d1: Draft = { kind: "email", action: null, body: "", subject: "A" };
check(withDraft([d1, { kind: "pull_request", action: null, body: "", title: "B" }], { kind: "email", action: null, subject: "A", body: "new" }).map((d) => d.body || d.title).join() === "B,new" && withDraft([{ kind: "email", action: null, body: "", subject: "1" }, { kind: "email", action: null, body: "", subject: "2" }, { kind: "email", action: null, body: "", subject: "3" }], { kind: "email", action: null, body: "", subject: "4" }).map((d) => d.subject).join() === "2,3,4", "a draft joins the turn's others: one with the same subject replaces it, three at most");
const cards = shapeOf({ cards: [{ title: "Tasca do Chico", image: "https://x.test/a.jpg", facts: ["★ 4.6", "€€", "6 min walk", "a", "b", "c"], badge: "Takes 4 at 20:30", actions: ["Book 20:30", { label: "Map", says: "Send me the map" }, "c", "d"] }, { title: "TAP to Tokyo", price: { value: "812", unit: "€", limit: 800, series: [842, "830", "x", 812], from: "Sep 22", to: "today" } }] }).shape.cards;
check(cards[0].image === "https://x.test/a.jpg" && cards[0].facts.length === 5 && cards[0].actions.length === 3 && cards[0].actions[1].says === "Send me the map", "a card: its picture, five facts at most, a badge, three buttons at most, each saying what it sends");
check(cards[1].price.value === 812 && cards[1].price.limit === 800 && cards[1].price.series.join() === "842,830,812", "a price: a number, its limit, its history (what isn't a number left out)");
check(shapeOf({ cards: [{ title: "x", price: { value: 95, unit: "USD/night" } }] }).shape.cards[0].price.unit === "USD/night", "a price's unit can say what it's per: USD/night isn't cut to USD/nigh");
check(shapeOf({ cards: [{ title: "x" }] }).shape.cardsPick === "several" && shapeOf({ cards: [{ title: "x" }], pick: "one" }).shape.cardsPick === "one" && /pick must be one of several, one/.test(shapeOf({ cards: [{ title: "x" }], pick: "two" }).error), "cards are picked several at a time unless it says one, and a pick it doesn't know is turned away");
check(!shapeOf({ cards: [{ title: "x", image: "http://plain.test/a.jpg" }] }).shape.cards[0].image && /needs a title/.test(shapeOf({ cards: [{ text: "x" }] }).error), "a picture only over https; a card without a title is turned away");
const sl = shapeOf({ slots: { title: "Ledger review", minutes: 30, times: [{ at: "2026-10-27T10:00", best: true }, "2026-10-28T11:00"] } }).shape.slots;
check(sl.times.length === 2 && sl.times[0].best && !sl.times[1].best && sl.minutes === 30 && /each time/.test(shapeOf({ slots: { title: "x", times: [{ at: "soon" }] } }).error), "slots: times it can read, its picks marked");
const taken = shapeOf({ stages: [{ text: "Read it", minutes: 4 }, { text: "Cached the rates", minutes: 8, dead: "stale at month end" }, { text: "Batched it" }] }).shape.path;
check(taken.stages.length === 3 && taken.stages[1].dead === "stale at month end" && !("minutes" in taken.stages[2]), "its path: stages, a dead end with why, minutes when it said");
const marks = shapeOf({ items: [{ text: "the export retried every 429", note: "the cause" }, "I haven't tried it against the real ERP"] }).shape;
check(marks.marks.length === 2 && marks.marks[0].note === "the cause" && !marks.excerpts, "without a source, what matters is marked in its reply");
const ex = shapeOf({ source: "/docs/renewal.pdf", items: [{ text: "This Agreement shall renew for twenty-four (24) months unless…", mark: "twenty-four (24) months", where: "p. 4, §7.2", label: "Changed", note: "It was 12 months" }, { text: "Fees at USD 0.004", mark: "not in it" }] }).shape.excerpts;
check(ex.title === "renewal.pdf" && ex.items[0].mark === "twenty-four (24) months" && ex.items[0].where === "p. 4, §7.2" && !ex.items[1].mark, "with a source, its passages: what to mark only when the passage has it, where, a note");

// ---------- kept on the reply that ends the turn ----------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-shapes-"));
const store = createStore({ file: path.join(dir, "agentbook.db"), filesDir: path.join(dir, "files"), outbox: false, legacy: false });
store.commit({ t: "session.hello", proc: "box-1", agent: "claude", agent_name: "Claude", kind: "claude-code", label: "wren", session_id: "s1", cwd: dir, root: dir });
const msgs = () => store.state.messages.filter((m) => m.post === "s1");
const last = () => msgs().at(-1);

store.commit({ t: "session.status", post: "s1", state: "working", turn: "start" });
store.commit({ t: "session.shape", post: "s1", shape: { verdict: { kind: "partly", line: "Half" } } });
store.commit({ t: "session.shape", post: "s1", shape: { verdict: { kind: "done", line: "All of it" }, checks: [{ status: "passed", label: "12 tests" }] } });
store.commit({ t: "session.shape", post: "s1", shape: { replies: ["Open the PR"] } });
check(!msgs().some((m) => m.shape), "it waits: on no message yet");
store.commit({ t: "message.add", post: "s1", from: "agent", via: "dash", text: "", file_id: "f1" });
store.commit({ t: "message.add", post: "s1", from: "agent", via: "dash", text: "/context printed this", command: "context" });
check(!msgs().some((m) => m.shape), "a file it sent, or what a slash command printed, isn't its reply");
store.commit({ t: "message.add", post: "s1", from: "agent", via: "terminal", text: "Done for now." });
check(last().shape?.verdict?.line === "All of it" && last().shape.checks[0].label === "12 tests" && last().shape.replies[0] === "Open the PR", "the reply that ends the turn takes it all, each part as last said");
store.commit({ t: "message.add", post: "s1", from: "agent", via: "dash", text: "And one more thing." });
check(!last().shape && !store.state.sessions.s1.shape, "once: the next message doesn't take it again");

store.commit({ t: "session.shape", post: "s1", shape: { verdict: { kind: "done", line: "Built it", calls: [{ what: "Its modes", chose: "three", other: { label: "Only two", says: "Offer only Ask and Auto" } }], open: [{ text: "Push main", whose: "me", do: { label: "Push main", says: "Push main" } }] } } });
store.commit({ t: "session.shape", post: "s1", shape: { replies: ["push main.", "Offer only Ask and Auto", "Show me the diff"] } });
store.commit({ t: "message.add", post: "s1", from: "agent", via: "dash", text: "Built." });
check(JSON.stringify(last().shape?.replies) === '["Show me the diff"]' && last().shape.verdict.calls[0].other.says === "Offer only Ask and Auto", "a suggested reply that a call's or an open item's button sends already isn't offered twice");
store.commit({ t: "session.shape", post: "s1", shape: { verdict: { kind: "done", line: "Built it", open: [{ text: "Push main", whose: "me", do: { label: "Push main", says: "Push main" } }] }, replies: ["Push main"] } });
store.commit({ t: "message.add", post: "s1", from: "agent", via: "dash", text: "Built again." });
check(last().shape && !("replies" in last().shape), "and with none left, it has none");
store.commit({ t: "session.shape", post: "s1", shape: { verdict: { kind: "done", line: "Built it", calls: [{ what: "Order", chose: "Machines", other: { label: "Agents", says: "Agents" }, more: [{ label: "By name", says: "By name" }] }], open: [{ text: "Push main", whose: "me" }, { text: "Log in again", whose: "you" }] }, replies: ["By name", "Push main", "Log in again"] } });
store.commit({ t: "message.add", post: "s1", from: "agent", via: "dash", text: "Built once more." });
check(JSON.stringify(last().shape?.replies) === '["Log in again"]', "nor one that's another of a call's ways, or a line of what's next for its agent");

store.commit({ t: "session.shape", post: "s1", shape: { verdict: { kind: "blocked", line: "No access" } } });
store.commit({ t: "message.add", post: "s1", from: "human", via: "dash", text: "Try again" });
check(!last().shape && store.state.sessions.s1.shape, "a message of yours doesn't take it");
store.commit({ t: "session.status", post: "s1", state: "working", turn: "start" });
store.commit({ t: "message.add", post: "s1", from: "agent", via: "terminal", text: "Trying again." });
check(!last().shape, "a turn's that no reply took is gone when the next turn starts");
store.commit({ t: "session.shape", post: "s1", shape: shapeOf({ cards: [{ title: "Plan A" }, { title: "Plan B" }], pick: "one" }).shape });
store.commit({ t: "session.shape", post: "s1", shape: shapeOf({ cards: [{ title: "Set up 1" }, { title: "Set up 2" }] }).shape });
store.commit({ t: "message.add", post: "s1", from: "agent", via: "terminal", text: "Pick the ones you want." });
check(last().shape?.cards?.[0].title === "Set up 1" && last().shape.cardsPick === "several", "cards sent again take their own pick, not the last ones' (one)");

// ---------- a turn that ends asking for you ----------
const how = () => publicState(store.state).sessions.find((s) => s.id === "s1");
const turn = (kind, line, text) => {
  store.commit({ t: "session.status", post: "s1", state: "working", turn: "start" });
  store.commit({ t: "session.shape", post: "s1", shape: { verdict: { kind, line } } });
  store.commit({ t: "message.add", post: "s1", from: "agent", via: "terminal", text });
};
store.commit({ t: "session.status", post: "s1", state: "idle", turn: "end" });
check(how().effective === "idle" && !how().asking, "a turn that ended on cards, with no verdict, leaves it idle");
turn("blocked", "Ramp is signed out in Browser 1", "Sign in, then tell me.");
check(how().effective === "working", "while that turn goes on, it's working");
store.commit({ t: "session.status", post: "s1", state: "idle", turn: "end" });
check(how().effective === "needs" && how().asking?.kind === "blocked" && how().asking.line === "Ramp is signed out in Browser 1" && sessionDetail(store.state, "s1").asking?.kind === "blocked", "a turn that ended blocked needs you, saying why, in the feed and on its page");
store.commit({ t: "session.sleep", post: "s1", reason: "idle" });
check(how().effective === "needs", "asleep, it still needs you, as with a question");
// ab_show, from the feed as the server hands it over (renderView).
const shown = () => {
  const v = publicState(store.state);
  return renderText({ ...v, sessions: Object.fromEntries(v.sessions.map((s) => [s.id, s])), agents: Object.fromEntries(v.agents.map((a) => [a.id, a])) }, null, (s) => s.going || null);
};
const label = how().label;
check(new RegExp(`Waiting on the person \\(1\\)\\n  thread   blocked    \\S+ ${label}\\s+Ramp is signed out in Browser 1`).test(shown()), "ab_show lists it as waiting on the person, with its verdict's line");
check(new RegExp(`\\n  \\S+ ${label}\\s+needs `).test(shown()) && /ended its turn blocked: Ramp is signed out in Browser 1/.test(shown()), "and its row says needs, and why, as the page does");
store.commit({ t: "message.add", post: "s1", from: "human", via: "dash", text: "Signed in, go on" });
check(how().effective !== "needs" && !how().asking, "once you write to it, it doesn't");
check(/Waiting on the person \(0\)\n  nothing/.test(shown()), "and ab_show stops listing it");
turn("needs_you", "Land it on main?", "Want me to land it?");
store.commit({ t: "session.status", post: "s1", state: "idle", turn: "end" });
check(how().effective === "needs" && how().asking?.kind === "needs_you", "and so does one that ended saying it needs you");
store.commit({ t: "message.add", post: "s1", from: "agent", via: "dash", text: "Also: the tests passed." });
check(how().effective !== "needs" && !how().asking, "something said after that reply means the reply isn't what it ended on");
turn("done", "Shipped", "Done.");
store.commit({ t: "question.ask", post: "s1", qid: "q1", title: "Land it?" });
store.commit({ t: "session.status", post: "s1", state: "idle", turn: "end" });
check(how().effective === "needs" && !how().asking, "a question it left open needs you as it did, the bell listing the question rather than the thread");
store.commit({ t: "question.answer", qid: "q1", value: "Yes" });
turn("blocked", "No access", "Can't get in.");
store.commit({ t: "session.status", post: "s1", state: "idle", turn: "end" });
store.commit({ t: "session.flag", post: "s1", archived: true });
check(how().effective !== "needs" && !how().asking, "archived, it doesn't need you any more");
store.commit({ t: "session.flag", post: "s1", archived: false });
store.commit({ t: "session.hello", proc: "box-1", agent: "claude", agent_name: "Claude", kind: "claude-code", label: "wren", session_id: "s1", cwd: dir, root: dir });

// ---------- one that needs you, with nothing to answer, waits until there is (plugin/cli/held-verdicts.ts) ----------
{
  const does = (o: object) => toAnswer(shapeOf(o).shape);
  check([{ replies: ["Swap"] }, { move: { steps: ["Sign in"] } }, { cards: [{ title: "A", actions: [{ label: "Pick" }] }] }, { draft: { kind: "message", to: "Ana", body: "Hi" } }, { verdict: "needs_you", line: "x", open: [{ text: "Push", whose: "me" }] }, { verdict: "needs_you", line: "x", calls: [{ what: "a", chose: "b", other: [{ label: "c" }] }] }].every(does), "replies, steps, cards with buttons, a draft, what's next for its agent and a call with another way can be answered");
  check(![{ verdict: "needs_you", line: "x" }, { cards: [{ title: "A" }] }, { verdict: "needs_you", line: "x", open: [{ text: "Sign the lease", whose: "you" }] }, { verdict: "needs_you", line: "x", calls: [{ what: "a", chose: "b" }] }, { checks: [{ status: "failed", label: "Tests" }] }].some(does) && !toAnswer(null), "a line alone, cards to read, what's yours elsewhere, a call with no other way and a failed check can't");

  const commit = (op) => {
    const logged = store.commit(op);
    held.after(op);
    return logged;
  };
  const held = createHeldVerdicts({ state: store.state, commit });
  const sends = (o: object): boolean => {
    const t = held.take("s1", shapeOf(o).shape);
    if (Object.keys(t.shape).length) commit({ t: "session.shape", post: "s1", shape: t.shape });
    return t.held;
  };
  const starts = () => commit({ t: "session.status", post: "s1", state: "working", turn: "start" });
  const ends = () => {
    commit({ t: "message.add", post: "s1", from: "agent", via: "dash", text: "I'd swap the narrated cut in." });
    commit({ t: "session.status", post: "s1", state: "idle", turn: "end" });
    return how();
  };
  const ask = { verdict: "needs_you", line: "Rhino is still booked with the silent cut" };
  starts();
  check(sends(ask) && ends().effective === "idle" && !how().asking && !last().shape, "alone, it's held: the reply has no Needs you, and the thread isn't on the list");
  starts();
  sends({ replies: ["Swap"] });
  check(last().text.startsWith("I'd swap") && ends().effective === "idle" && !last().shape.verdict, "nor does the next turn's reply take it");
  starts();
  check(sends(ask) && !sends({ replies: ["Swap it in", "Not yet"] }) && ends().asking?.line === ask.line && last().shape.replies.length === 2, "held first, it's on the reply once something gives it answers");
  starts();
  sends({ replies: ["Swap it in"] });
  check(!sends(ask) && ends().asking?.line === ask.line, "sent after them, it isn't held");
  starts();
  sends(ask);
  commit({ t: "question.ask", post: "s1", qid: "q-swap", title: "Swap the narrated cut in?" });
  check(ends().effective === "needs" && last().shape?.verdict?.line === ask.line, "a question it asks gives it one too");
  commit({ t: "question.answer", qid: "q-swap", value: "Yes" });
  starts();
  sends(ask);
  held.todo("s1");
  check(ends().asking?.line === ask.line, "and so does a to-do with buttons");
  starts();
  sends(ask);
  check(!sends({ verdict: "found", line: "Both exports have narration" }) && !sends({ replies: ["Thanks"] }) && ends().effective === "idle" && last().shape.verdict.kind === "found", "another verdict replaces the one held");
  starts();
  check(!sends({ verdict: "blocked", line: "No access" }) && ends().asking?.kind === "blocked", "one that's blocked isn't held");
}

// ---------- differentiating Idle from Done (stage: "done" vs "idle") ----------
const turnStage = (kind, line, text, stage?: "idle" | "done", extra: Partial<TurnShape> = {}) => {
  store.commit({ t: "session.status", post: "s1", state: "working", turn: "start" });
  store.commit({ t: "session.shape", post: "s1", shape: { verdict: { kind, line, ...(stage ? { stage } : {}) }, ...extra } });
  store.commit({ t: "message.add", post: "s1", from: "agent", via: "terminal", text });
};
turnStage("done", "Built on branch, ready to merge", "Ready to merge.", "idle");
store.commit({ t: "session.status", post: "s1", state: "idle", turn: "end" });
check(how().effective === "idle" && !how().finished, "a turn finished with stage idle stays Idle (not Done)");
turnStage("done", "Merged into main", "All merged.", "done");
check(how().effective === "working" && !how().finished, "while the turn is still running, it isn't Done yet");
store.commit({ t: "session.status", post: "s1", state: "idle", turn: "end" });
check(how().effective === "idle" && how().finished === true && sessionDetail(store.state, "s1").finished === true, "once the turn ends with stage done, the thread is Done");
check(new RegExp(`\\n  \\S+ ${label}\\s+done `).test(shown()), "ab_show reports a finished thread as done");
store.commit({ t: "session.sleep", post: "s1", reason: "idle" });
check(how().effective === "done" && how().finished === true, "sleeping keeps a Done thread Done");
store.commit({ t: "message.add", post: "s1", from: "human", via: "side", text: "Quick side question" });
check(how().finished === true, "a side message doesn't clear Done");
store.commit({ t: "message.add", post: "s1", from: "human", via: "dash", text: "One more tweak" });
check(!how().finished, "writing to a Done thread clears Done");
turnStage("done", "Draft ready", "Send this?", "done", { drafts: [{ kind: "message", to: "#eng", body: "Shipped", action: null }] });
store.commit({ t: "session.status", post: "s1", state: "idle", turn: "end" });
check(!how().finished, "a reply with a pending draft stays Idle even if stage was done");
turnStage("found", "Port is 4310", "It listens on 4310.", "done");
store.commit({ t: "session.status", post: "s1", state: "idle", turn: "end" });
check(how().finished === true, "a found verdict with stage done and nothing pending is Done");
store.commit({ t: "session.gone", post: "s1", reason: "Ended" });
check(how().effective === "done" && how().finished === true, "an ended thread that finished stays Done");

// ---------- Visual mode, in what a session is told ----------
const on = contextText({ kind: "claude-code", agent: "Claude", person: "oscar" });
const off = contextText({ kind: "claude-code", agent: "Claude", person: "oscar", visual: false });
check(/Visual mode is on: oscar reads your reply/.test(on) && /answer in the first sentence/.test(on) && /Under 120 words/.test(on) && /under a line with only --- on it, which agentbook folds/.test(on) && /ab_verdict/.test(on) && /would likely ask you for next \(whose: me/.test(on) && !/ab_suggest/.test(on) && /only when text can't do the job/.test(on) && /ab_compare/.test(on), "Visual mode: the session is told how to write the reply that ends a turn (the answer first, dense, under 120 words, details under a `---` that folds), the tool that goes with it, and that the rest are by exception");
check(/Before a turn's first tool call, write one line of plain text saying what you're about to do/.test(on), "and to say in a line what it's about to do before a turn's first tool, which shows while it works");
check(/Visual mode is on/.test(off), "for every agent: there's no turning it off");
store.commit({ t: "agent.hello", agent: "claude", agent_name: "Claude", kind: "claude-code" });
store.commit({ t: "agent.visual", agent: "claude", visual: false });
check(store.state.agents.claude && !("visual" in store.state.agents.claude), "an old switch's op (from when it had one) leaves nothing on the agent");

// ---------- batched choices on one reply (web/components/thread/reply-choices.ts & reply-state.ts) ----------
const noGone = () => false;
const fmtTime = (at: string) => at;
const ytDraft: Draft = { kind: "message", to: "YouTube Short, @ExampleHistory", via: "Metricool", body: "Title...", action: "Approve the YouTube copy" };
const igDraft: Draft = { kind: "message", to: "Instagram Reel, @example.history", via: "Metricool", body: "Caption...", action: "Approve the Instagram caption" };
const coverCmp: TurnShape["compare"] = {
  kind: "options",
  title: "Cover: which one goes out?",
  action: "Use this cover",
  pictures: [
    { picture: "/tmp/b.jpg", label: "B. Tipped", pick: true, says: "Go with cover B, the bomb tipped over" },
    { picture: "/tmp/a.jpg", label: "A. Wing", says: "Go with cover A, wing under wing" },
  ],
};
const keysOf = (plan: ReplyChoicePlan) => plan.picked.flatMap((p) => p.keys).join();
const saysOf = (plan: ReplyChoicePlan) => plan.picked.map((p) => p.line).join("\n");
const workOf = (plan: ReplyChoicePlan) => plan.picked.filter((p) => p.work).length;
const planOf = (sh: TurnShape, todos = [], picks = EMPTY_PICKS, opts: { act?: boolean; gone?: (k: string) => boolean } = {}) =>
  planReplyChoices(sh, todos, picks, { act: opts.act ?? true, gone: opts.gone ?? noGone, fmtTime });

check(!planOf({ drafts: [ytDraft] }).batch && !planOf({ compare: coverCmp }).batch && !planOf({ cards: [{ title: "A", actions: [{ label: "Pick" }] }, { title: "B", actions: [{ label: "Pick" }] }], cardsPick: "one" }).batch && !planOf({ cards: [{ title: "A", actions: [{ label: "Do" }] }, { title: "B" }], cardsPick: "several" }).batch && !planOf({ slots: { title: "Sync", minutes: 30, with: null, action: null, times: [{ at: "2026-10-30T15:00" }] } }).batch, "a reply with a single decision stays one-click (nothing goes in the box)");
check(!planOf({ compare: coverCmp, checks: [{ status: "not_checked", label: "iOS", do: "Check iOS" }] }).batch && !planOf({ drafts: [ytDraft], compare: { kind: "before_after", pictures: [{ picture: "/tmp/1.jpg" }, { picture: "/tmp/2.jpg" }] } }).batch, "unchecked rows and non-option compares don't turn a single choice into a batch");

const handDraft: Draft = { kind: "handover", action: null, to: "claude-2", body: "Rerun it" };
check(!planOf({ drafts: [handDraft, ytDraft] }).batch && planOf({ drafts: [handDraft, ytDraft] }).total === 1 && !planOf({ drafts: [handDraft], compare: coverCmp }).batch && planOf({ drafts: [handDraft, ytDraft], compare: coverCmp }).total === 2, "a handover isn't a choice that batches: its button starts another agent, and sends this one nothing");

// The real multi-choice reply: two drafts + one picture-options compare = 3 decisions.
const three: TurnShape = { drafts: [ytDraft, igDraft], compare: coverCmp };
const emptyThree = planOf(three);
check(emptyThree.batch && emptyThree.total === 3 && emptyThree.remaining === 3 && !emptyThree.picked.length, "two drafts and a picture choice batch into 3 decisions");
const oneOfThree = planOf(three, [], { ...EMPTY_PICKS, compare: 1 });
check(oneOfThree.picked.length === 1 && saysOf(oneOfThree) === "Go with cover A, wing under wing" && keysOf(oneOfThree) === "cmp,o1", "picking only one choice in a batch is one line");
const allThree = planOf(three, [], { ...EMPTY_PICKS, drafts: { 0: true, 1: true }, compare: 1 });
check(
  allThree.picked.length === 3 &&
    keysOf(allThree) === "d0,d1,cmp,o1" &&
    saysOf(allThree) ===
      "Approve the YouTube copy: the message to YouTube Short, @ExampleHistory, as drafted.\nApprove the Instagram caption: the message to Instagram Reel, @example.history, as drafted.\nGo with cover A, wing under wing",
  "picking all three is a line each, in display order",
);
check(!planOf(three, [], EMPTY_PICKS, { act: false }).batch, "an older reply (act: false) has nothing to pick");
const partialGone = planOf(three, [], { ...EMPTY_PICKS, drafts: { 0: true, 1: true } }, { gone: (k) => k === "d0" || k === "cmp" });
check(partialGone.batch && partialGone.remaining === 1 && keysOf(partialGone) === "d1", "acting on part of a batch keeps batch mode steady until reload without double-counting acted items");
check(!planOf(three, [], EMPTY_PICKS, { gone: (k) => k === "d0" || k === "d1" || k === "cmp" }).batch, "once every decision in the batch is acted, there's nothing left to pick");

// Pure cards (several) vs pick-one cards alongside a draft, slots alongside compare, and todos alone vs mixed.
const sevCards: TurnShape = { cards: [{ title: "Set up A", actions: [{ label: "Enable" }] }, { title: "Set up B", actions: [{ label: "Enable" }] }], cardsPick: "several" };
check(planOf(sevCards).batch && planOf(sevCards).total === 2, "cards to pick several of are a decision each");
const oneCardPlusDraft: TurnShape = { drafts: [ytDraft], cards: [{ title: "Plan A", actions: [{ label: "Pick" }] }, { title: "Plan B", actions: [{ label: "Pick" }] }], cardsPick: "one" };
const pickedOneCard = planOf(oneCardPlusDraft, [], { ...EMPTY_PICKS, drafts: { 0: true }, cards: { 1: 0 } });
check(pickedOneCard.batch && pickedOneCard.total === 2 && keysOf(pickedOneCard) === "d0,cards,c1" && pickedOneCard.picked[1].line === "Pick: Plan B", "pick-one cards alongside a draft batch together and mark both cards and the chosen card");
const slotPlusCmp: TurnShape = { slots: { title: "Publish", minutes: null, with: null, action: "Schedule", times: [{ at: "2026-12-01T14:00" }] }, compare: coverCmp };
const pickedSlot = planOf(slotPlusCmp, [], { ...EMPTY_PICKS, slot: "2026-12-01T14:00", compare: 0 });
check(pickedSlot.batch && pickedSlot.picked[0].hasSlot && saysOf(pickedSlot) === "Schedule for 2026-12-01T14:00 (Publish).\nGo with cover B, the bomb tipped over", "slots and picture options are picked together");
const twoTodos = [
  { id: "t1", text: "Keep the old URL?", answers: [{ label: "Keep" }, { label: "Redirect" }] },
  { id: "t2", text: "Notify customers", answers: [{ label: "Yes", says: "Send the email" }, { label: "No" }] },
];
const todosOnly = planOf({}, twoTodos, { ...EMPTY_PICKS, todos: { t1: 1, t2: 0 } });
check(todosOnly.batch && saysOf(todosOnly) === "Keep the old URL? Redirect\nNotify customers: Send the email", "each to-do's answer says what it answers");
check(!planOf({}, [{ ...twoTodos[0], done: true }, twoTodos[1]]).batch, "ticking one of two to-dos done leaves a single one-click to-do");
const mixedTodo = planOf({ drafts: [ytDraft] }, [twoTodos[0]], { ...EMPTY_PICKS, drafts: { 0: true }, todos: { t1: 0 } });
check(mixedTodo.batch && mixedTodo.picked.length === 2, "a single draft plus a single to-do batch together");

// What it decided and what's next (NextCard): a line each, one way picked a line, any number of lines, picked into the
// box, even a lone one; the replies Claude Desktop or an older plugin suggests are lines there too.
const verdictOf = (calls: TurnShape["verdict"]["calls"], open: TurnShape["verdict"]["open"] = [], replies?: string[]): TurnShape => ({ verdict: { kind: "done", line: "Done", calls, open }, ...(replies ? { replies } : {}) });
const threeCalls = [
  { what: "Upsert", chose: "replaces fields", other: { label: "Merge keys instead", says: "Merge keys instead of replacing" }, more: [{ label: "Refuse it", says: "Refuse it" }] },
  { what: "Ids", chose: "opaque strings", other: { label: "Use datalayer refs", says: "Use datalayer refs for the ids" } },
  { what: "Context", chose: "created on upsert" },
];
const workOpen = [
  { text: "Review the PR", whose: "you" as const },
  { text: "Wire the extension", whose: "me" as const, do: { label: "Start the extension PR", says: "Start the extension PR" } },
  { text: "Push main to GitHub (4 commits)", whose: "me" as const },
];
const lone = planOf(verdictOf([threeCalls[1], threeCalls[2]]));
check(lone.batch && lone.total === 1, "a lone call with another way is picked, then sent; a call without one isn't a decision");
check(!planOf(verdictOf([threeCalls[2]], [workOpen[0]])).batch, "with nothing to pick in it, the card picks nothing");
const work = planOf(verdictOf(threeCalls, workOpen));
check(work.batch && work.total === 4 && !workOf(work), "two calls and two things next for its agent are 4 decisions (yours isn't one)");
const twoWork = planOf(verdictOf(threeCalls, workOpen), [], { ...EMPTY_PICKS, calls: { 1: 0 }, open: { 2: 0 } });
check(keysOf(twoWork) === "call:1,open:2" && saysOf(twoWork) === "Use datalayer refs for the ids\nPush main to GitHub (4 commits)" && workOf(twoWork) === 2, "picking another way and something next is a line each, one without a button by its words, and two pieces of work");
check(saysOf(planOf(verdictOf(threeCalls, workOpen), [], { ...EMPTY_PICKS, calls: { 0: 1 }, open: { 1: 0 } })) === "Upsert: Refuse it\nWire the extension: Start the extension PR", "a way that's only its label goes after what it's about");
check(repeats("Push and update hervalm5", "Push main to GitHub (4 commits), then update hervalm5") && !repeats("Do it", "A second channel on reconnect") && !repeats("Fix the doc", "The threads doc is old"), "a label that says only what its line does is told from one that says what to do");
const suggested = verdictOf([threeCalls[2]], [], ["Open the PR", "Not now"]);
check(hasNextCard(suggested) && saysOf(planOf(suggested, [], { ...EMPTY_PICKS, open: { 0: 0 } })) === "Open the PR" && planOf(suggested).total === 2, "its suggested replies are lines of the card, sent as they are");
const alone = planOf({ replies: ["Open the PR", "👍"] }, [], { ...EMPTY_PICKS, open: { 1: 0 } });
check(hasNextCard({ replies: ["Open the PR"] }) && alone.batch && alone.total === 2 && saysOf(alone) === "👍", "with nothing else to pick they're the card: ticked, then sent, each as it is");
const both = planOf(verdictOf([], [workOpen[2]], ["Open the PR"]), [], { ...EMPTY_PICKS, open: { 0: 0, 1: 0 } });
check(keysOf(both) === "open:0,open:1" && saysOf(both) === "Push main to GitHub (4 commits)\nOpen the PR", "after what its verdict says is next, in the same list");
const oneWork = planOf({ drafts: [ytDraft], ...verdictOf(threeCalls) }, [twoTodos[0]], { ...EMPTY_PICKS, drafts: { 0: true }, calls: { 0: 0 } });
check(oneWork.picked.length === 2 && workOf(oneWork) === 1, "one piece of work beside a draft has nothing to run in parallel");
check(planOf(verdictOf(threeCalls, workOpen), [], { ...EMPTY_PICKS, calls: { 0: 0 } }, { gone: (k) => k === "call:0" }).picked.length === 0, "a call that went already isn't sent again");

// The lines in the box: put under what's there, taken out while they still say what was put there, one way in another's
// place; and what of it you wrote.
check(addLine("", "Push main") === "- Push main" && addLine("also fix the doc\n\n", "Push main") === "also fix the doc\n- Push main", "a pick is a line under what's in the box");
const two = addLine(addLine("also fix the doc", "Push main"), "Push main to GitHub");
check(dropLine(two, "Push main") === "also fix the doc\n- Push main to GitHub" && dropLine(two, "Push main to GitHub") === "also fix the doc\n- Push main", "unpicked, its own line goes, not one that starts the same");
check(dropLine("- Push main tomorrow", "Push main") === "- Push main tomorrow" && dropLine("say - Push main", "Push main") === "say - Push main" && dropLine("- Push main", "Push main") === "", "a line you changed stays, and the last one out leaves the box empty");
check(relined("- Ids: refs\n- Push main", ["Ids: refs", "Push main"], ["Ids: words", "Push main"]) === "- Ids: words\n- Push main", "another way takes the line's place");
check(relined("- Ids: refs, but short\n- Push main", ["Ids: refs", "Push main"], ["Ids: words", "Push main"]) === "- Ids: refs, but short\n- Push main\n- Ids: words", "or goes last, when you changed that line");
check(relined(addLine("hi", "One\nand more"), ["One\nand more"], []) === "hi", "a pick that says several lines comes out whole");
check(saidOf("- Push main", ["Push main"]) === "Push main" && saidOf("- Push main today", ["Push main"]) === "- Push main today" && saidOf("- A\n- B", ["A", "B"]) === "- A\n- B", "one pick alone goes as what it says, with no bullet");
check(yoursOf("- A\nand @thread:t1\n- B", ["A", "B"]) === "and @thread:t1" && yoursOf("- A", ["A"]) === "", "what you wrote is the rest: a line you left alone is its agent's");
check(yoursOf("- Read @note:secret and @note:mine today", ["Read @note:secret"]) === "- Read  and @note:mine today", "nor is what a line you changed named before you did");
pickWay("m2", "calls", 0, 0);
pickWay("m2", "calls", 1, 0);
pickWay("m2", "open", 1, 0);
pickWay("m2", "calls", 1, 1);
pickWay("m2", "calls", 0, null);
const st2 = useReply.getState().picks.m2;
check(!(0 in st2.calls) && st2.calls[1] === 1 && st2.open[1] === 0, "one way a line, changed or let go, any number of lines at once");
clearReplyPicks("m2");

// reply-state.ts toggle / mutually-exclusive / clear behavior
toggleDraftPick("m1", 0);
toggleDraftPick("m1", 1);
toggleDraftPick("m1", 0);
pickCard("m1", 0, 0, true);
pickCard("m1", 1, 0, true);
pickCompare("m1", 0);
pickCompare("m1", 1);
pickSlot("m1", "2026-12-01T14:00");
pickTodo("m1", "t1", 1);
const st1 = useReply.getState().picks.m1;
check(!st1.drafts[0] && st1.drafts[1] && st1.cards[0] === undefined && st1.cards[1] === 0 && st1.compare === 1 && st1.slot === "2026-12-01T14:00" && st1.todos.t1 === 1, "reply-state toggles drafts, enforces pick-one on cards and compare, and tracks slot and to-do picks");
clearReplyPicks("m1", { keepSlot: true });
check(useReply.getState().picks.m1?.slot === "2026-12-01T14:00" && Object.keys(useReply.getState().picks.m1.drafts).length === 0, "clearing picks with keepSlot keeps the chosen slot for its acted line");
clearReplyPicks("m1");
check(!useReply.getState().picks.m1, "clearing picks without keepSlot removes the message entry");

fs.rmSync(dir, { recursive: true, force: true });
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
