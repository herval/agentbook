// agentbook as text: what a session reads with ab_show. Other sessions' work, so it doesn't duplicate it,
// and its own post as the person sees it.

import { effective } from "../plugin/shared/store.ts";
import type { Agent, Iso, Question, Session, Task } from "../plugin/shared/types.ts";
import type { GoingItem } from "./relay.ts";
import { wholeName } from "../plugin/shared/ids.ts";

// A thread as ab_show reads it: a store's, or a row of the page's view, which says how it stands (`effective`), why
// its turn ended needing its person (`asking`), what it has going between its turns (`going`), and `mine: false` for
// someone else's (whose agent it doesn't name, unless they may see it).
export type ShownThread = Partial<Pick<Session, "label" | "state" | "updated" | "repo" | "branch" | "busy" | "asleep" | "archived" | "hidden" | "failed" | "title" | "ai_title" | "prompt" | "text" | "doing" | "attachments">> & {
  id: string;
  agent: string | null;
  updates?: { at: Iso; text: string }[];
  effective?: string;
  finished?: boolean;
  // The pipeline whose run it is.
  pipeline?: { name: string };
  going?: GoingItem[];
  asking?: { kind: string; line: string } | null;
  mine?: boolean;
};
// What ab_show reads: the questions, threads, agents and tasks (read only for `me`'s own thread), as a store or the
// page's view has them.
export interface ShowState {
  questions: Question[];
  sessions: Record<string, ShownThread>;
  agents: Record<string, Pick<Agent, "name">>;
  tasks?: Record<string, Task>;
  // Its person's other agents, that a handover (ab_draft kind "handover") can start.
  handover?: { id: string; name: string; machine: string; kind?: string | null; bio?: string | null }[];
}

// The threads ab_show lists as going, so a session doesn't duplicate their work: not ended, archived or hidden, and
// working, needing the person, or busy in the background, or moved in the last QUIET_MS. A session that sleeps never
// ends, so one asleep for months isn't going. Those first, then the latest, SHOWN_MAX at most; ab_search finds the rest.
export const SHOWN_MAX = 30;
// What someone else wrote on a thread and its person hasn't sent on is for the person alone: an agent hears that
// something waits, not the words.
const askingLine = (a: { kind: string; line: string }) => (a.kind === "person" ? "someone wrote on it, and that waits for its person" : a.line);
export const QUIET_MS = 2 * 86400e3;
// `going(s)`: what a session has going between its turns (publicState).
export function renderText(state: ShowState, me: string | null = null, going: (s: ShownThread) => { title: string }[] | null = () => null): string {
  const ago = (iso: Iso) => {
    const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
    if (s < 60) return "now";
    if (s < 3600) return `${Math.round(s / 60)}m ago`;
    if (s < 86400) return `${Math.round(s / 3600)}h ago`;
    return `${Math.round(s / 86400)}d ago`;
  };
  const title = (s: ShownThread) => s.title || s.ai_title || (s.prompt || "").split("\n")[0].slice(0, 80) || "New thread";
  const open: Record<string, number> = {};
  for (const q of state.questions) if (!q.answered) open[q.post] = (open[q.post] || 0) + 1;
  const lines = [`agentbook  ${new Date().toLocaleString()}`];
  const mine = me && state.sessions[me];
  const named = (s: ShownThread & { agent?: string }) => s.pipeline?.name || wholeName(s.label, state.agents[s.agent]?.name);
  if (mine) lines.push(`You are ${named(mine) || "a session"}, a session of ${state.agents[mine.agent]?.name || mine.agent}: "${title(mine)}"`);
  lines.push("");

  const asks = state.questions.filter((q) => !q.answered);
  // Their threads whose turn ended needing them or blocked, as the bell lists them with the questions.
  const asking = Object.values(state.sessions).filter((s) => s.asking && s.effective === "needs" && s.mine !== false);
  lines.push(`Waiting on the person (${asks.length + asking.length})`);
  if (!asks.length && !asking.length) lines.push("  nothing");
  for (const q of asks) {
    const s = state.sessions[q.post];
    const opts = q.options?.length ? `  [${q.options.map((o) => o.label).join(" | ")}]` : "";
    lines.push(`  ${q.id}  ${q.kind.padEnd(10)} ${(s ? named(s) : "").padEnd(16)} ${q.title}${opts}`);
  }
  for (const s of asking) lines.push(`  ${"thread".padEnd(7)}  ${s.asking.kind.padEnd(10)} ${named(s).padEnd(16)} ${askingLine(s.asking)}`);
  lines.push("");

  // The page's word for it when it came from the feed (publicState: a turn that ended needs you or blocked too).
  const effOf = (s: ShownThread) => s.effective || effective(s, open[s.id], (s.asleep ? null : going(s))?.length);
  const now = Date.now();
  const live = (s: ShownThread) => ["working", "needs"].includes(effOf(s)) || !!(!s.asleep && going(s)?.length);
  const listed = Object.values(state.sessions)
    .filter((s) => s.state !== "done" && !s.archived && !s.hidden)
    .filter((s) => live(s) || now - Date.parse(s.updated || "") < QUIET_MS)
    .sort((a, b) => Number(live(b)) - Number(live(a)) || String(b.updated || "").localeCompare(String(a.updated || "")));
  const shown = listed.slice(0, SHOWN_MAX);
  const rest = Object.values(state.sessions).filter((s) => s.state !== "done").length - shown.length;
  const past = listed.length - shown.length;
  lines.push(`Sessions going (${listed.length})`);
  if (!shown.length) lines.push("  none");
  for (const s of shown) {
    const where = [s.repo, s.branch].filter(Boolean).join(" @ ");
    const work = s.asleep ? null : going(s);
    const eff = effOf(s);
    const stage = s.finished && (eff === "idle" || eff === "done") ? "done" : eff === "done" ? "idle" : eff;
    lines.push(`  ${named(s).padEnd(16)} ${stage.padEnd(8)} ${title(s).slice(0, 60).padEnd(60)} ${where}  (${ago(s.updated)})`);
    if (work?.length) lines.push(`  ${"".padEnd(25)} now, in the background: ${work.map((w) => w.title).join("; ").slice(0, 90)}`);
    else if (s.asking) lines.push(`  ${"".padEnd(19)} ended its turn ${s.asking.kind === "blocked" ? "blocked" : "needing you"}: ${askingLine(s.asking).slice(0, 90)}`);
    else if (s.doing) lines.push(`  ${"".padEnd(19)} now: ${s.doing.slice(0, 90)}`);
  }
  const quiet = `quiet for over ${Math.round(QUIET_MS / 86400e3)} days or archived`;
  if (rest > 0) lines.push(`  and ${rest} more${past > 0 ? ` (${past} past the latest ${SHOWN_MAX}, the rest ${quiet})` : `, ${quiet}`}: ab_search finds them`);
  lines.push("");

  if (state.handover?.length) {
    lines.push("Your person's other agents (an ab_draft handover starts one, with your prompt)");
    for (const a of state.handover) lines.push(`  ${a.name.padEnd(18)} agent:${a.id}  on ${a.machine}${a.kind ? `, ${a.kind}` : ""}${a.bio ? `: ${a.bio.replace(/\s+/g, " ").slice(0, 80)}` : ""}`);
    lines.push("");
  }

  if (mine) {
    lines.push("Your thread");
    lines.push(`  Title: ${title(mine)}${mine.title ? "" : " (set it with ab_post)"}`);
    if (mine.text) lines.push(`  Text: ${mine.text.replace(/\s+/g, " ").slice(0, 300)}`);
    for (const u of mine.updates.slice(-5)) lines.push(`  Update ${ago(u.at)}: ${u.text}`);
    for (const a of Object.values(mine.attachments)) lines.push(`  Attachment "${a.key}" (${a.type}): ${a.title}`);
    const tasks = Object.values(state.tasks).filter((t) => !t.done && !t.removed && t.posts?.some((e) => e.post === me));
    for (const t of tasks) lines.push(`  ${t.from === me ? (t.scope ? "To-do for the person, on your thread" : t.lead ? "Task you booked" : "To-do you left on the person's Tasks") : "Task linked to your thread"} (${t.id}, ab_tasks ticks it): ${t.text}`);
  }
  return lines.join("\n") + "\n";
}
