// What a thread that leads by a goal its person set (plugin/shared/goals.ts) does without asking, and what it asks first.
// On Admin it asks nothing. Below, its person OKs its plan once: the threads it starts, and those there it messages. What
// isn't in the plan and reaches something it didn't make itself, they're asked on Needs you: this once (Allow), every time
// until the goal is over (Allow for this goal), or not (Deny). What its own agent may do anyway needs none of this.
//
// Asked and answered as in thread-yes.ts: its machine puts the question, as it does every other, but a yes counts only as
// this server hears the person give it, on the question asked here, word for word (an agent can write a question too).
// Each is for one goal: the next one asks again.

import { createHash } from "node:crypto";
import { LEAD_ASKS, LEAD_YES } from "../../plugin/shared/goals.ts";
import type { GoalStep } from "../../plugin/shared/goals.ts";
import { uuidv7 } from "../../plugin/shared/ids.ts";
import { atLeast } from "../../plugin/shared/roles.ts";
import type { May } from "../../plugin/shared/roles.ts";
import type { Question } from "../../plugin/shared/types.ts";
import type { User } from "../accounts.ts";
import { ownerOf, postRef } from "../core/refs.ts";
import { goalsOwn, heldTo, isLead, leadsThing, onAdmin } from "../core/reach.ts";
import type { Thing } from "../core/reach.ts";
import { storage } from "../core/state.ts";
import type { PostRef } from "../core/types.ts";
import { LeadAskTables } from "../storage/lead-asks.ts";
import type { LeadAskRow } from "../storage/lead-asks.ts";

const rows = storage.use(LeadAskTables);

// What it asks about: starting a thread the plan hasn't got; messaging, stopping or archiving one it didn't start;
// ticking a task off, or putting it back; booking work that changes a task it didn't make, or one someone else has or gets
// by that (./task-booking.ts); changing an artifact or a doc, and archiving one.
export type LeadAct = "start" | "ping" | "stop" | "archive" | "tick" | "book" | "change" | "shelve";
// The ones a plain Allow is for once. The others' lasts for that thread, task, artifact or doc.
const ONCE = new Set<LeadAct>(["start", "stop", "archive", "book", "shelve"]);
const { once: ALLOW, always: FOR_GOAL, plan: PLAN_OK } = LEAD_YES;
const ASKS = [ALLOW, FOR_GOAL, "Deny"];
const PLANS = [PLAN_OK, "Not yet"];
// How long a no stands, so an agent can't ask again and again; and that very thing, whatever else they allow for the goal.
const NO_MS = 3600e3;
const KEPT_MS = 180 * 86400e3;

// The question, as the thread's machine puts it.
export interface LeadAsk {
  key: string;
  title: string;
  detail: string;
  preview: string;
  options: string[];
  goal_steps?: GoalStep[];
}
type Words = Pick<LeadAsk, "title"> & Partial<Pick<LeadAsk, "detail" | "preview">>;
// What its agent hears instead: the question its person is asked first, or that they said no.
export type LeadSays = { ask: LeadAsk; error?: undefined; status?: undefined } | { ask?: undefined; error: string; status: number };

export const asksFirst = (p: PostRef | null | undefined): boolean => isLead(p) && !onAdmin(p);
const nameOf = (p: PostRef): string => ownerOf(p.D)?.display_name || ownerOf(p.D)?.username || "your person";
const goalOf = (p: PostRef) => ({ user_id: ownerOf(p.D)?.id || "", lead: goalsOwn(p).id, goal: p.s.goal?.at || "", post: p.id });
export const digest = (s: string): string => createHash("sha256").update(s).digest("base64url").slice(0, 22);

/* ---------- what they were shown ---------- */

const saidOf = (x: Words, options: string[], steps: GoalStep[] = []): string =>
  JSON.stringify([x.title, x.detail || "", x.preview || "", options.join("\n"), ...steps.map((s) => `${s.n} ${s.agent} ${s.post || ""} ${s.title}`)]);
// Whether a question is the one asked here. A secret in what was asked comes back from its machine as [redacted].
const REDACTED = "[redacted]";
function isAsked(q: Question, said: string): boolean {
  const shown = saidOf(q, q.options.map((o) => o.label), q.goal_steps);
  if (!shown.includes(REDACTED)) return shown === said;
  return new RegExp(`^${shown.split(REDACTED).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^]*?")}$`).test(said);
}

/* ---------- asking ---------- */

const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
// What Allow for this goal covers, on the card: every thread, task or artifact where it leads, or thread it starts.
export function covers(p: PostRef, what: "thread" | "task" | "artifact and doc" | "start"): string {
  if (what === "start") return `“${FOR_GOAL}” covers every thread started for the goal.`;
  const at = heldTo(p).slice(0, 3).map((x) => `${x.kind === "group" ? "in" : "on"} “${cut(x.name, 60)}”`);
  return `“${FOR_GOAL}” covers every ${what}${at.length ? ` ${at.join(" and ")}` : ""}.`;
}

// What they last said of that very thing, for this goal; and whether that's a no that stands.
const rowOf = (p: PostRef, act: LeadAct, target: string): LeadAskRow | null => rows.of(goalOf(p).lead, goalOf(p).goal, act, target);
const isNo = (row: LeadAskRow | null): boolean => row?.answer === "no" && Date.parse(row.at) > Date.now() - NO_MS;
const saidNo = (p: PostRef, what: string): LeadSays => ({ error: `${nameOf(p)} said no to that (${what}). Leave it, don't get it done another way, and don't ask again unless they bring it up.`, status: 403 });
// Whether a lead does that now without asking.
export function mayNow(p: PostRef, act: LeadAct, target: string): boolean {
  if (!isLead(p)) return false;
  if (onAdmin(p)) return true;
  const { user_id, lead, goal } = goalOf(p);
  const row = rowOf(p, act, target);
  if (isNo(row)) return false;
  return (row?.user_id === user_id && row.answer === "yes" && !row.used) || rows.every(user_id, lead, goal, act);
}
// Null when a lead does that now.
export function leadMay(p: PostRef, act: LeadAct, target: string, words: Words): LeadSays | null {
  if (mayNow(p, act, target)) return null;
  const who = goalOf(p);
  const was = rowOf(p, act, target);
  if (isNo(was)) return saidNo(p, `"${words.title}"`);
  // Asked again while it's open, it's the same question.
  const id = was && !was.answer ? was.id : uuidv7();
  const ask = askOf(id, words, ASKS);
  rows.tidy(new Date(Date.now() - KEPT_MS).toISOString());
  rows.put({ ...who, id, act, target, said: saidOf(ask, ASKS), answer: null, used: 0, at: new Date().toISOString() });
  return { ask };
}
const askOf = (id: string, words: Words, options: string[]): LeadAsk => ({ key: LEAD_ASKS + id, title: cut(words.title, 300), detail: cut(words.detail || "", 1000), preview: cut(words.preview || "", 4000), options });
// It did it: a yes that was for once is used. -> gives that back, for one it only was about to do.
export function leadDid(p: PostRef, act: LeadAct, target: string): () => void {
  const row = ONCE.has(act) && asksFirst(p) ? rowOf(p, act, target) : null;
  if (row?.answer !== "yes") return () => {};
  rows.use(row.id);
  return () => rows.use(row.id, false);
}
// What the card says of a thread besides its name: what that's about, and what Allow for this goal covers.
export const aboutThread = (p: PostRef, title: string, more = ""): string => `“${cut(title.replace(/\s+/g, " ").trim(), 120)}”. ${more}${covers(p, "thread")}`;

/* ---------- the plan ---------- */

export interface PlanStep extends GoalStep {
  launch?: string;
}
const stepsIn = (json: string): PlanStep[] => JSON.parse(json);
// The steps its person OK'd, in order.
export function planned(p: PostRef): PlanStep[] {
  const { user_id, lead, goal } = goalOf(p);
  return rows.plans(lead, goal).filter((x) => x.user_id === user_id && x.answer === "yes").flatMap((x) => stepsIn(x.steps));
}
// Whether one waits for their OK: its question may have closed without one, with the goal or the thread.
export function planWaits(p: PostRef): boolean {
  const { lead, goal } = goalOf(p);
  const open = new Set(p.D.store.state.questions.filter((q) => q.post === p.local && !q.answered).map((q) => q.key));
  return rows.plans(lead, goal).some((x) => !x.answer && open.has(LEAD_ASKS + x.id));
}
// Its steps, numbered on from those OK'd before, for its person to OK. One nobody answered yet is replaced.
export function askPlan(p: PostRef, steps: Omit<GoalStep, "n">[], words: (steps: GoalStep[]) => Words): LeadSays {
  const who = goalOf(p);
  const before = planned(p).at(-1)?.n || 0;
  const all = steps.map((s, i): GoalStep => ({ n: before + i + 1, ...s }));
  const plans = rows.plans(who.lead, who.goal);
  const id = plans.find((x) => !x.answer)?.id || uuidv7();
  const ask: LeadAsk = { ...askOf(id, words(all), PLANS), goal_steps: all };
  const said = saidOf(ask, PLANS, all);
  if (plans.at(-1)?.answer === "no" && plans.at(-1)!.said === said) return { error: `${nameOf(p)} said not yet to this very plan. Change it by what they wrote, or end your turn and wait for what they say.`, status: 409 };
  rows.putPlan({ ...who, id, steps: JSON.stringify(all), said, answer: null, at: new Date().toISOString() });
  return { ask };
}
// Step `n` was started, with launch `lid` (its machine's id).
export function tookStep(p: PostRef, n: number, lid: string): void {
  const { lead, goal } = goalOf(p);
  const row = rows.plans(lead, goal).find((x) => x.answer === "yes" && stepsIn(x.steps).some((s) => s.n === n));
  if (row) rows.setSteps(row.id, JSON.stringify(stepsIn(row.steps).map((s) => (s.n === n ? { ...s, launch: lid } : s))));
}

/* ---------- artifacts, docs and tasks ---------- */

export const targetOf = (kind: Thing, id: string): string => (kind === "task" ? id : `${kind} ${id}`);
// The lead that asks, where it leads: its person as its agent asks (core/acting.ts).
const leadAsking = (o: User, kind: Thing, id: string): PostRef | null => {
  const p = o.as?.post ? postRef(o.as.post) : null;
  return p && isLead(p) && leadsThing(p, kind, id) ? p : null;
};
// A change to an artifact or a doc its agent may not make itself, where it leads: what it hears, or null when it doesn't
// lead there. (One it may make now is its to make: core/reach.ts, roleByGoal.)
export function leadChanges(o: User, kind: "page" | "note", id: string, name: string): LeadSays | null {
  const p = leadAsking(o, kind, id);
  return p && leadMay(p, "change", targetOf(kind, id), { title: `Change “${name}”?`, detail: `Allow covers later changes too. ${covers(p, "artifact and doc")}` });
}
// Whether it archives one there, which only an Owner's agent does else: true, what it hears, or null when that isn't its
// to do, or its person's.
export function leadShelves(o: User, kind: "page" | "note", id: string, name: string, may: May | null): true | LeadSays | null {
  const p = atLeast(may, "own") ? leadAsking(o, kind, id) : null;
  if (!p) return null;
  const no = leadMay(p, "shelve", targetOf(kind, id), { title: `Archive “${name}”?`, detail: covers(p, "artifact and doc") });
  if (!no) leadDid(p, "shelve", targetOf(kind, id));
  return no || true;
}
// Tasks it wants ticked off, or put back, which aren't its agent's to tick: one question for all of them, or that its
// person said no; and which tasks that's about.
export function leadTicks(o: User, tasks: { id: string; text: string }[], done: boolean): { ids: string[]; says: LeadSays } | null {
  const all = tasks.map((t) => ({ t, p: leadAsking(o, "task", t.id) })).filter((x): x is { t: { id: string; text: string }; p: PostRef } => !!x.p);
  if (!all.length) return null;
  const [{ t, p }] = all;
  const verb = done ? "Tick off" : "Reopen";
  // With one they said no to, the others aren't asked about either: they'd be told of all of them again.
  const no = all.filter((x) => isNo(rowOf(p, "tick", x.t.id)));
  if (no.length) return { ids: all.map((x) => x.t.id), says: saidNo(p, no.map((x) => `"${verb} “${x.t.text}”?"`).join(", ") + (no.length < all.length ? ", and the others weren't asked about: send those without it" : "")) };
  const says = leadMay(p, "tick", all.map((x) => x.t.id).join(" "), {
    title: all.length > 1 ? `${verb} ${all.length} tasks?` : `${verb} “${t.text}”?`,
    detail: covers(p, "task"),
    preview: all.length > 1 ? all.map((x) => x.t.text).join("\n") : "",
  });
  return says && { ids: all.map((x) => x.t.id), says };
}

/* ---------- their answer ---------- */

// The person answered a question, or skipped it (null), which is a no too: its agent would only ask again.
export function leadAnswered(user: string, post: string, q: Question, value: string | null): void {
  if (!q.key?.startsWith(LEAD_ASKS) || q.kind !== "approve") return;
  const id = q.key.slice(LEAD_ASKS.length);
  const at = new Date().toISOString();
  const its = (r: { answer: string | null; user_id: string; post: string; said: string } | null) => !!r && !r.answer && r.user_id === user && r.post === post && isAsked(q, r.said);
  const row = rows.byId(id);
  if (its(row)) {
    const says = value === ALLOW ? "yes" : value === FOR_GOAL ? "goal" : "no";
    // Several tasks asked about at once are each one's own from here.
    if (row!.act === "tick") for (const target of row!.target.split(" ")) if (target !== row!.target) rows.put({ ...row!, id: uuidv7(), target, answer: says, at });
    return rows.answer(id, says, at);
  }
  const plan = rows.plan(id);
  if (its(plan)) rows.answerPlan(id, value === PLAN_OK ? "yes" : "no", at);
}
export const forgetLeads = (user: string) => rows.forget(user);
