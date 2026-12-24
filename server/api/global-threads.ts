// ab_threads: what a thread on Global (plugin/shared/global.ts) does to its person's others besides messaging them
// (ab_ping, ./guests.ts) and archiving them (ab_thread_archive, ./agent-threads.ts): lists them, starts one, stops one's
// turn. All on its own machine, whose gate checks that it's on Global; and, turned on inside a group, a task, a page or a
// doc, only that one's (../core/reach.ts).

import type { User } from "../accounts.ts";
import type { Device } from "../relay.ts";
import { workspacesOf } from "../feed.ts";
import { isMode } from "../../plugin/shared/runtimes.ts";
import type { Mode } from "../../plugin/shared/runtimes.ts";
import { GLOBAL, startedByGlobal } from "../../plugin/shared/global.ts";
import type { GlobalPlace } from "../../plugin/shared/global.ts";
import { atLeast } from "../../plugin/shared/roles.ts";
import { plural } from "../../plugin/shared/text.ts";
import { commit, relay, state } from "../core/state.ts";
import { str } from "../core/http.ts";
import type { AgentRef, Answer, Asker, PostRef, Reply } from "../core/types.ts";
import { ownerOf, postRef, threadNameOf } from "../core/refs.ts";
import { agentInGroup, agentOnTask, personOf } from "../core/acting.ts";
import { agentPageRole } from "../core/may.ts";
import { onGlobal, outOfReach, placeWords, reachOf, runsThread } from "../core/reach.ts";
import { signedOnly } from "../core/commands.ts";
import { modelsOf, pickRun, runWords, startedOn } from "../core/models.ts";
import { namedThread } from "./agent-threads.ts";
import { handoverAgents } from "./guests.ts";
import { launchId, modeFor } from "./launch.ts";
import { keptOutFrom } from "./thread-search.ts";
import { titleOf } from "./cli.ts";
import { viewForReq } from "./views.ts";

const nameOf = (o: User) => o.display_name || o.username || "your person";
const line = (s: string | null | undefined, n: number) => {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
// How many it lists unless it says, and the most.
const LISTED = 40;
const LISTED_MAX = 200;
// The longest prompt a start keeps (launch.add, plugin/shared/protocol.ts).
const PROMPT_MAX = 12000;
// How long a start waits for its thread to say hello, so the answer can name it.
const ARRIVES_MS = 20e3;

export async function globalThreadsFor(D: Device, o: User, me: Asker, b: Record<string, unknown>): Promise<Reply> {
  const here = me.post ? postRef(me.post) : null;
  if (!here || here.D !== D) return { error: "ab_threads works from a thread.", status: 400 };
  if (!onGlobal(here)) return { error: `This thread isn't on Global${here.s.global ? " any more: it's out of what that was for" : ""}, so it reaches no other thread of ${nameOf(o)}'s on its own. Only ${nameOf(o)} turns that on, with the Mode chip under this thread's reply box: ask them if the work needs it.`, status: 403 };
  if (signedOnly(D)) return { error: `${D.name} runs only what ${nameOf(o)} signs with their passkey, so no thread there reaches another.`, status: 403 };
  const act = str(b.do, 20).trim() || "list";
  if (act === "list") return listed(D, o, here, b);
  if (act === "start") return started(D, o, here, b);
  if (act === "stop") return stopped(D, o, me, here, b);
  return { error: `ab_threads does list, start or stop, not "${line(act, 20)}".`, status: 400 };
}

/* ---------- list ---------- */

const GOING: Record<string, string> = { needs: "needs them", working: "working", idle: "idle", done: "ended" };
function listed(D: Device, o: User, here: PostRef, b: Record<string, unknown>): Reply {
  const person = nameOf(o);
  const v = viewForReq({ user: personOf(o) });
  const ws = workspacesOf(v);
  const kept = keptOutFrom(here.id);
  const show = str(b.show, 20).trim() || "open";
  if (!["open", "needs", "working", "idle", "archived", "started"].includes(show)) return { error: "show is open, needs, working, idle, archived or started.", status: 400 };
  const wanted = str(b.workspace, 200).trim();
  const place = wanted ? workspaceNamed(o, wanted) : null;
  if (wanted && !place) return { error: noWorkspace(o, wanted), status: 404 };
  const rows = v.sessions.flatMap((s) => {
    const p = postRef(s.id);
    return p && runsThread(here, p) && p.id !== here.id && !p.s.off && !kept.has(p.id) && (!place || ws.of(s as never).includes(place.id)) ? [{ s, p }] : [];
  });
  const mine = rows.filter((x) => x.p.D === D);
  const going = (x: (typeof rows)[number]) => String(x.s.effective || "idle");
  const fits = (x: (typeof rows)[number]) =>
    show === "archived" ? !!x.p.s.archived : show === "started" ? x.p.s.started_from === here.local : !x.p.s.archived && (show === "open" || (show === "idle" ? ["idle", "done"].includes(going(x)) : going(x) === show || (show === "working" && going(x) === "waiting")));
  const rank = (x: (typeof rows)[number]) => ["needs", "working", "waiting"].indexOf(going(x)) >>> 0;
  const found = mine.filter(fits).sort((x, y) => rank(x) - rank(y) || String(y.p.s.updated).localeCompare(String(x.p.s.updated)));
  const n = Math.max(1, Math.min(LISTED_MAX, Math.floor(Number(b.n) || LISTED)));
  const open = mine.filter((x) => !x.p.s.archived);
  const count = (e: string) => open.filter((x) => going(x) === e).length;
  const held = reachOf(here);
  const out = [`${person}'s threads${held ? ` ${placeWords(held.places)},` : ""} on ${D.name}: ${open.length} open besides this one, ${count("needs")} waiting on ${person}, ${count("working")} working.${held ? ` ${person} put you on Global for those: the rest of their threads are out of your reach.` : ""}`];
  if (!found.length) out.push(show === "open" ? "None to list." : `None to list for show: "${show}"${place ? ` in ${place.name}` : ""}.`);
  for (const x of found.slice(0, n)) out.push(row(x.p, going(x), ws.of(x.s as never).map((id) => state.workspaces[id]?.name).filter(Boolean)[0], here, person));
  if (found.length > n) out.push(`And ${found.length - n} more: say n, a workspace, or show.`);
  const away = new Map<string, number>();
  for (const x of rows) if (x.p.D !== D && !x.p.s.archived) away.set(x.p.D.name, (away.get(x.p.D.name) || 0) + 1);
  if (away.size) out.push(`Out of your reach: ${[...away].map(([name, k]) => `${plural(k, "open thread")} on ${name}`).join(", ")}. ab_thread_read reads them.`);
  if (show === "open") {
    const agents = agentsHere(D, o);
    out.push(`Agents you can start here: ${agents.map((a) => a.a.name).join(", ") || "none"}.`);
    const places = Object.values(state.workspaces).filter((w) => w.owner === o.id && !w.search_off && rootOf(D, ws, w.id));
    if (places.length) out.push(`Workspaces here: ${places.map((w) => w.name).join(", ")}.`);
  }
  return { text: out.join("\n") };
}
function row(p: PostRef, going: string, place: string | undefined, here: PostRef, person: string): string {
  const asks = p.D.store.state.questions.filter((q) => q.post === p.local && !q.answered);
  const last = (p.s.updates || []).filter((u) => !u.changes).at(-1)?.text;
  return [
    `- ${threadNameOf(p)} (${p.id})`,
    `"${line(titleOf(p.s), 90)}"`,
    `${p.s.archived ? "archived" : going === "needs" ? `waits on ${person}` : GOING[going] || going}${asks.length ? `: asks "${line(asks[0].title, 140)}"` : ""}`,
    ...(place ? [`${place}${p.s.branch ? `, ${p.s.branch}` : ""}`] : []),
    ...(p.s.global ? ["on Global"] : p.s.mode ? [`mode ${p.s.mode}`] : []),
    ...(p.s.started_from === here.local ? ["you started it"] : []),
    `last active ${String(p.s.updated || "").slice(0, 16).replace("T", " ")} UTC`,
    ...(last ? [`latest: ${line(last, 140)}`] : []),
  ].join(" · ");
}

/* ---------- start ---------- */

const agentsHere = (D: Device, o: User): AgentRef[] => handoverAgents(o).filter((a) => a.D === D);
const workspaceNamed = (o: User, want: string) => {
  const mine = Object.values(state.workspaces).filter((w) => w.owner === o.id);
  return mine.find((w) => w.id === want) || mine.find((w) => w.name.toLowerCase() === want.toLowerCase()) || null;
};
const noWorkspace = (o: User, want: string) => `No workspace of ${nameOf(o)}'s called "${line(want, 60)}". Theirs: ${Object.values(state.workspaces).filter((w) => w.owner === o.id).map((w) => w.name).join(", ") || "none"}.`;
// A workspace's checkout on a machine, or null.
const rootOf = (D: Device, ws: ReturnType<typeof workspacesOf>, id: string): string | null => ws.list.find((w) => w.id === id)?.checkouts.find((c) => c.machine === D.name)?.root || null;

async function started(D: Device, o: User, here: PostRef, b: Record<string, unknown>): Promise<Reply> {
  const person = nameOf(o);
  const prompt = str(b.prompt, 200000).trim();
  if (!prompt) return { error: "Say what the thread is to do (prompt): everything it needs, since it starts with nothing else.", status: 400 };
  if (prompt.length > PROMPT_MAX) return { error: `The prompt is ${prompt.length} characters, and a thread starts with at most ${PROMPT_MAX}: put the rest in a file it can read, and name that.`, status: 400 };
  const agents = agentsHere(D, o);
  const want = str(b.as, 200).trim().replace(/^@/, "").replace(/^agent:/, "");
  const fits = want ? agents.filter((a) => a.id === want || a.local === want || (a.a.name || "").toLowerCase() === want.toLowerCase()) : agents.filter((a) => a.local === here.s.agent);
  if (fits.length !== 1) return { error: `${want ? `${fits.length ? `More than one agent on ${D.name} is` : `No agent on ${D.name} is`} "${line(want, 60)}"` : "Say which agent (agent)"}. There: ${agents.map((a) => `${a.a.name} (agent:${a.local})`).join(", ") || "none"}.`, status: 400 };
  const known = fits[0];
  const inactive = relay.startError(D, "post.start", { agent: known.local });
  if (inactive) return { error: inactive.error, status: inactive.status };
  const joins = joining(here, known);
  const models = modelsOf(known);
  const { pick, error } = pickRun(models, `${known.a.name} on ${D.name}`, { model: str(b.model, 200).trim(), effort: str(b.effort, 40).trim() });
  if (!pick) return { error, status: 400 };
  // Auto unless it says, where its agent has that. Global is only ever its person's to give.
  const asked = str(b.mode, 20).trim().toLowerCase();
  if (asked === GLOBAL) return { error: `Only ${person} puts a thread on Global. Start it on ask, auto, plan or full.`, status: 403 };
  if (asked && !isMode(asked)) return { error: "mode is ask, auto, plan or full.", status: 400 };
  const mode: Mode | undefined | false = modeFor({ mode: asked || "auto" }, known.a);
  if (mode === false && asked) return { error: `${known.a.name} has no ${asked} mode.`, status: 400 };
  // Where: a workspace of theirs, by its name, or a folder; with neither, a folder of its own.
  const wanted = str(b.workspace, 200).trim();
  const place = wanted ? workspaceNamed(o, wanted) : null;
  if (wanted && !place) return { error: noWorkspace(o, wanted), status: 404 };
  const ws = place ? workspacesOf(viewForReq({ user: personOf(o) })) : null;
  if (place?.search_off && !ws!.under({ root: here.s.root || here.s.cwd || "", machine: D.name }).includes(place.id)) return { error: `${person} keeps ${place.name} out of other agents' reach, so only they start a thread in it.`, status: 403 };
  const root = str(b.folder, 1000).trim() || (place ? rootOf(D, ws!, place.id) : null);
  if (place && !root) return { error: `${place.name} has no checkout on ${D.name}, so nothing was started.`, status: 409 };
  const branch = str(b.branch, 200).trim();
  if ((branch || b.worktree === true) && !root) return { error: "A branch or a worktree needs a workspace or a folder.", status: 400 };
  const lid = launchId();
  const args = {
    lid, agent: known.local, prompt, own: "", files: [], started_from: here.local,
    note: startedByGlobal(threadNameOf(here), here.id, person),
    ...(root ? { root } : {}), ...(branch ? { branch } : {}), ...(b.worktree === true ? { worktree: true } : {}),
    ...(pick.model ? { model: pick.model } : {}), ...(pick.effort ? { effort: pick.effort } : {}), ...(mode ? { mode } : {}),
    ...joins.args,
  };
  const r = (await relay.command(D, "post.start", args, { by: o.username || null, wait: 60e3 })) as Answer & { making?: boolean; model?: string; effort?: string };
  if (r?.error) return { error: `Nothing was started: ${r.error}`, status: r.status || 502 };
  for (const tid of joins.tasks) commit({ t: "task.send", tid, launch: relay.idOf(D, lid), agent: known.id, user: o.id });
  const on = `${known.a.name} on ${runWords(models, startedOn(models, pick, r || {}))}${mode ? `, mode ${mode}` : ""}${root ? `, in ${root}${b.worktree === true ? " (a worktree of its own)" : branch ? ` on ${branch}` : ""}` : ", in a folder of its own"}${joins.said}`;
  const p = r?.making || r?.queued ? null : await arrived(D, lid);
  if (p) return { text: `Started ${threadNameOf(p)} (${p.id}): ${on}. ab_ping({ to: "${p.id}", text }) tells it more, and ab_when({ threads: ["${p.id}"], until: "idle" }) wakes you when its turn ends.`, thread: p.id };
  const why = D.store.state.launches[lid]?.error;
  if (why) return { error: `Nothing was started: ${why}`, status: 502 };
  return { text: `Starting: ${on}. It has no name yet${r?.making ? ", while its worktree is checked out" : ""}: ab_threads({ show: "started" }) lists it once it does.` };
}
// What one it starts goes in: what it's held to itself, where that thread's agent is on it already. Only its person puts
// an agent on something, so another's stays outside, a subthread of this one, and it's told.
function joining(here: PostRef, a: AgentRef): { args: Record<string, string>; tasks: string[]; said: string } {
  const places = reachOf(here)?.places || [];
  const on = (x: GlobalPlace) => {
    if (x.kind === "group") return !state.groups[x.id]?.archived && agentInGroup(state.groups[x.id], a.id);
    if (x.kind === "task") return !!state.tasks[x.id] && agentOnTask(state.tasks[x.id], a.id);
    return x.kind === "page" && !state.pages[x.id]?.archived && atLeast(agentPageRole(a.id, state.pages[x.id]), "edit");
  };
  const group = places.find((x) => x.kind === "group" && on(x));
  const page = places.find((x) => x.kind === "page" && on(x));
  const tasks = places.filter((x) => x.kind === "task" && on(x)).map((x) => x.id);
  const out = places.filter((x) => x.kind !== "note" && !on(x));
  return {
    args: { ...(group ? { group: group.id } : {}), ...(page ? { page: page.id } : {}) },
    tasks,
    said: out.length ? `. ${a.a.name} isn't ${placeWords(out)}, so it doesn't see that: give it what it needs in the prompt or with ab_ping` : "",
  };
}
// The thread a start became, once its session says hello.
async function arrived(D: Device, lid: string): Promise<PostRef | null> {
  for (const until = Date.now() + ARRIVES_MS; Date.now() < until; await new Promise((r) => setTimeout(r, 250))) {
    const l = D.store.state.launches[lid];
    if (l?.error) return null;
    const s = l?.post ? D.store.state.sessions[l.post] : null;
    if (s) return postRef(relay.idOf(D, s.id));
  }
  return null;
}

/* ---------- stop ---------- */

async function stopped(D: Device, o: User, me: Asker, here: PostRef, b: Record<string, unknown>): Promise<Reply> {
  const want = str(b.thread, 300).trim().replace(/^@/, "").replace(/^thread:/, "").trim();
  if (!want) return { error: "Say which thread to stop (thread): its name or its id.", status: 400 };
  let t = namedThread(D, o, me, want, (p) => p.id === here.id || runsThread(here, p));
  if (!t.p && t.status !== 400) t = namedThread(D, o, me, want);
  if (!t.p) return { error: t.error, status: t.status };
  if (t.p.id !== here.id && !runsThread(here, t.p)) return { error: outOfReach(here, threadNameOf(t.p), nameOf(o)), status: 403 };
  if (t.p.id === here.id) return { error: "That's this thread: end your turn instead.", status: 400 };
  if (t.p.D !== D) return { error: `${threadNameOf(t.p)} is on ${t.p.D.name}: a thread on Global runs only those on its own machine, ${D.name}.`, status: 403 };
  const r = (await relay.command(D, "post.stop", { post: t.p.local }, { by: o.username || null, wait: 30e3 })) as Answer;
  if (r?.error) return { error: r.error, status: r.status || 502 };
  return { text: `Stopped ${threadNameOf(t.p)}, "${titleOf(t.p.s)}": its turn ended, and it waits for the next message. ab_ping tells it what to do instead.` };
}
