// The composer's logic (app.ts "composer: writing on an agent's wall starts a session", and "the composer: who can
// see it, and pulling from the cloud"): which agents can take a thread and where, the pages and groups it can go in,
// the model, effort and branch menus, what the composer keeps while it's on screen (the cloud box open, the branches
// asked of a machine, the boxes sending), and what the rest of the page does to its picks. Composer.tsx draws it.
import { create } from "zustand";
import { agentName, DEFAULT_KIND, hiddenAgent, kindCaps, machineInfo, repoName, seniority, startable, tildeOn } from "../../lib/agents.ts";
import { ADMIN, takesAdmin } from "../../../plugin/shared/admin.ts";
import type { AdminPlace } from "../../../plugin/shared/admin.ts";
import { isRuntimeId, RUNTIMES } from "../../../plugin/shared/runtimes.ts";
import type { Mode } from "../../../plugin/shared/runtimes.ts";
import { threadRoleOf } from "../../../plugin/shared/roles.ts";
import type { Role } from "../../../plugin/shared/roles.ts";
import { effortsOf } from "../../../plugin/shared/api.ts";
import { getJSON } from "../../lib/api.ts";
import { sendingDone, sendingStarted } from "../../lib/chrome.ts";
import { model, plural } from "../../lib/format.ts";
import { getDraft, setDraft } from "../../lib/hooks.ts";
import { canEdit } from "../../lib/may.ts";
import { agentOf, getApp, useApp } from "../../lib/store.ts";
import type { AgentRow, AgentSeen, BranchList, BranchRow, GroupRow, PageRow } from "../../lib/types.ts";
import type { MenuRow } from "../MenuPick.tsx";
import { writesPages } from "../pages/pages.ts";
import { useSendTask } from "../tasks/tasks.ts";
import { wips } from "../worktrees/wips.ts";
import type { Wip, Ws } from "../worktrees/wips.ts";
import { useCompose } from "./compose.ts";

// A checkout of a workspace on one machine (workspaces()), and one with its branches as its machine listed them.
export type Checkout = Ws["checkouts"][number];
export type Project = Checkout & BranchList;

// What the composer keeps while it's on screen (the old S.cloudOpen, S.branchLists, S.sending): the "pull from cloud"
// box open; the branches of the folders picked there, per "machine|folder" (fetched, with the `full_v` their folder had
// then; false when they couldn't be, null while they're asked for the first time); the boxes sending now, by their draft key; and the phone's bottom sheet
// that's open, by its composer's draft key, so the feed's and a page's can't open or close each other; and the place
// where you picked an agent's gateway over the folder named there (placeAt).
interface ComposeUi {
  cloudOpen: boolean;
  sheetOpen: string | null;
  branchLists: Record<string, (BranchList & { full_v?: string }) | false | null>;
  sending: Record<string, boolean>;
  gatewayAt: string;
  // The boxes whose next thread starts on Admin, by their draft key: the agent that's picked for. It's for that one
  // thread, so unlike the other modes it isn't kept as what the agent's next one starts with, nor by a reload.
  adminAt: Record<string, string | null>;
  // The boxes whose next thread starts as a goal (shared/goals.ts), for that one thread too: on Admin, unless an access was
  // picked there since (`accessAt`).
  goalAt: Record<string, boolean>;
  accessAt: Record<string, boolean>;
}
export const useComposeUi = create<ComposeUi>(() => ({ cloudOpen: false, sheetOpen: null, branchLists: {}, sending: {}, gatewayAt: "", adminAt: {}, goalAt: {}, accessAt: {} }));
export const startAdmin = (draft: string, agent: string | null) => useComposeUi.setState((s) => ({ adminAt: { ...s.adminAt, [draft]: agent }, accessAt: { ...s.accessAt, [draft]: true } }));
export const startGoal = (draft: string, on: boolean) => useComposeUi.setState((s) => ({ goalAt: { ...s.goalAt, [draft]: on }, accessAt: { ...s.accessAt, [draft]: false } }));
// A thread started from the box: the next one is an ordinary one again.
export function boxStarted(draft: string) {
  startAdmin(draft, null);
  startGoal(draft, false);
}
// Where a composer is, when that names a folder of its own (a workspace's page or filter, a page): a thread goes there
// unless you pick the agent's gateway, which `gatewayAt` keeps for that place and agent alone, until a reload. Null
// where nothing does, and the agent's own pick decides (compose.ts's gatewayPick).
export const placeAt = (draft: string, ws: string | null, page: string | null): string | null => (ws || page ? `${draft}|${ws || ""}|${page || ""}` : null);
// The feed's composer's draft key, whose sheet opens for what's sent its way from elsewhere.
export const FEED_DRAFT = "launch";
export const setComposeUi = (p: Partial<ComposeUi>) => useComposeUi.setState(p);

// Start thread, and a reply's send, empty their box at once, ready for the next, and wait (Enter too) until the
// server has it, so pressing again doesn't send it twice. The page doesn't reload itself for newer code meanwhile.
export function sending(draft: string, on: boolean) {
  useComposeUi.setState((s) => ({ sending: { ...s.sending, [draft]: on } }));
  if (on) sendingStarted();
  else sendingDone();
}
// A thread that didn't start: its text goes back in its box, ahead of anything written there since.
export function putBack(draft: string, text: string) {
  setDraft(draft, [text, getDraft(draft).trim()].filter(Boolean).join("\n\n"));
}

// Pull from the cloud, from elsewhere (a followed cloud session's Teleport here): the composer's box for it, open,
// with its link in it. Its caller takes you to the feed, where the composer is.
export function openCloudPull(url?: string) {
  if (url != null) setDraft("cloud", url);
  setComposeUi({ cloudOpen: true, sheetOpen: FEED_DRAFT });
  requestAnimationFrame(() => document.querySelector<HTMLInputElement>("[data-cloud-url]")?.closest(".compose")?.scrollIntoView({ block: "center", behavior: "smooth" }));
}

const data = () => getApp().data;
export const bySeniority = (a: AgentSeen, b: AgentSeen) => seniority(a).localeCompare(seniority(b));
export const cloudOf = (machine: string | null | undefined) => (data()?.machines || []).find((m) => m.name === machine)?.cloud || null;
export const modelName = (agentId: string, m: string) => agentOf(agentId).models?.list?.find((x) => x.id === m)?.name || model(m);

// Who can write a page: agents that have agentbook's tools, on its machine or on any of yours that isn't a spoke (a
// spoke's agents see only its own pages: design/hubs-and-spokes.md). On someone else's page you keep, your own agents,
// wherever they are.
const machineOf = (a: AgentSeen) => a.machine || data()?.machine;
export const onItsMachine = (a: AgentSeen, p: PageRow | "new") => p !== "new" && !!p.machine && machineOf(a) === p.machine;
export const writesPage = (a: AgentSeen, p: PageRow | "new") =>
  writesPages(a.kind) && (p === "new" || !p.machine || p.mine === false || onItsMachine(a, p) || !(data()?.machines || []).some((m) => m.name === machineOf(a) && m.spoke));
// The pages a thread can go on from the composer, besides your feed: the ones you keep (yours, and the ones you
// contribute to) and follow, the latest changed first, each with why it can't take one now, if it can't (no agent on its machine that writes pages is
// online). On an agent's wall, the ones that agent can write.
export function postPages(agentId: string | undefined): { page: PageRow; why: string }[] {
  const agents = (data()?.agents || []).filter((a) => startable(a) && !hiddenAgent(a) && writesPages(a.kind) && (!agentId || a.id === agentId));
  if (!agents.length) return [];
  const at = (p: PageRow) => p.moved || p.updated;
  return (data()?.pages || [])
    .filter((p) => p.can_edit && p.followed && !p.archived)
    .sort((a, b) => at(b).localeCompare(at(a)))
    .map((p) => {
      const can = agents.filter((a) => writesPage(a, p));
      return { page: p, why: can.some((a) => !a.offline) ? "" : can.length ? `${can.length > 1 ? `The agents that can write it are` : `${agentName(can[0].id)} is`} offline` : `No agent on ${p.machine} can write it` };
    });
}
// The groups a thread can go in from the composer: yours, and the ones you're an Editor in, not archived, the latest
// busy first.
export const postGroups = (): GroupRow[] => (data()?.groups || []).filter((g) => !g.archived && canEdit(g)).sort((a, b) => b.updated.localeCompare(a.updated));
// What the composer's "where it goes" says: "" your feed, a page's id, or a group's as "group:<id>".
export const pickedGroup = (pick: string | null | undefined): GroupRow | null => (String(pick || "").startsWith("group:") ? (data()?.groups || []).find((g) => g.id === pick.slice(6)) || null : null);

// A checkout with its branches, once they're here. The chrome only says that a folder has some (`full_v`, for one threads
// ran in), so the picked one's are asked for (wantBranches), and again as its Branch menu opens, if they changed since.
export function withBranches(c: Checkout, lists: ComposeUi["branchLists"]): Project {
  if (c.branches) return c;
  const got = lists[`${c.machine}|${c.root}`];
  return got ? { ...c, ...(c.full_v ? {} : { branch: got.branch }), branches: got.branches } : c;
}
const askingBranches = new Set<string>();
export function wantBranches(c: Pick<Checkout, "machine" | "root" | "full_v">, opened = false) {
  const key = `${c.machine}|${c.root}`;
  const { branchLists } = useComposeUi.getState();
  const had = branchLists[key];
  if (askingBranches.has(key) || (key in branchLists && (!opened || (had && had.full_v === c.full_v)))) return;
  askingBranches.add(key);
  if (!had) useComposeUi.setState((s) => ({ branchLists: { ...s.branchLists, [key]: null } }));
  getJSON<BranchList>(`/api/branches?root=${encodeURIComponent(c.root)}&machine=${encodeURIComponent(c.machine)}`)
    .catch((): null => null)
    .then((b) => {
      askingBranches.delete(key);
      useComposeUi.setState((s) => ({ branchLists: { ...s.branchLists, [key]: b ? { ...b, full_v: c.full_v } : had || false } }));
    });
}
// A repo the agent's machine has no checkout of: it's cloned there first, or the post waits for the clone
// adding it started. Its folder says "(clone)", and this when you point at it.
export function cloneTitle(w: Ws, machine: string) {
  const going = w.cloning?.find((c) => c.machine === machine && !c.error);
  const dir = machineInfo(machine).clone_dir;
  const to = going ? tildeOn(machine, going.dir) : dir ? tildeOn(machine, `${dir}/${w.repo.split("/").pop()}`) : null;
  return going ? `${machine} is cloning ${repoName(w.repo)} into ${to}, and the thread starts once it's there` : `${machine} has no checkout of ${repoName(w.repo)}, so it's cloned first${to ? `, into ${to}` : ""}`;
}

// What a branch's facts say (app.ts branchFacts): its uncommitted files, its commits not on its base, how far behind.
const branchFacts = (w: Pick<Wip, "dirty" | "ahead" | "behind" | "base">) => [w.dirty ? `${plural(w.dirty, "file")} not committed` : "", w.ahead ? `${plural(w.ahead, "commit")} not on ${w.base}` : "", w.behind ? `${w.behind} behind ${w.base}` : ""].filter(Boolean).join(", ");

// A pick in one of the composer's menus: what MenuPick shows (rows, its face's words), and what it's set to.
export interface LaunchItem {
  value: string;
  text: string;
  face: string;
  title: string;
  tree?: boolean;
  wip?: boolean;
}
// Where a new post works: in the project's folder, on the branch it's on; in a new worktree, on a new branch off
// that one; or on an existing branch, in its worktree (made if it has none, so the folder never switches out
// from under whoever's working there). The menu's value says which: "", "tree" or "in:<branch>" (git refuses
// ":" in a branch name). The existing branches with work that isn't on main yet (the sidebar's open WIP) come
// first, under WIP, and the rest below them.
export function launchBranch(p: Project, branchPick: Record<string, string>) {
  const here = p.branch || "this commit"; // no branch when the folder's on a detached commit
  const items: LaunchItem[] = [
    { value: "", text: `Current folder (${here})`, face: here, title: `Works on ${here}, in ${p.name}'s folder` },
    { value: "tree", text: "New worktree", face: "New worktree", tree: true, title: `A worktree of its own (.claude/worktrees), on a new branch off ${here} named after what it's doing` },
  ];
  const open = new Map(wips().filter((w) => w.machine === p.machine && w.root === p.root && w.state !== "clear").map((w) => [w.branch, w]));
  // (Until the branches are here, the one picked is taken to be there: its machine says when it isn't.)
  const [, waiting] = p.branches ? [] : (branchPick[p.root] || "").match(/^in:(.+)$/) || [];
  const existing: LaunchItem[] = (waiting ? [{ name: waiting }] : ((p.branches || []) as BranchRow[])).map((b) => {
    const w = b.dirty || b.ahead ? b : open.get(b.name);
    const facts = w && branchFacts(w);
    return { value: `in:${b.name}`, text: b.name, face: b.name, tree: true, wip: !!w, title: `Works on ${b.name}, in ${b.worktree ? "its worktree" : "a worktree of its own"}${facts ? `: ${facts}` : ""}` };
  });
  const wip = existing.filter((i) => i.wip);
  const rest = existing.filter((i) => !i.wip);
  const pick = [...items, ...existing].find((i) => i.value === (branchPick[p.root] || "")) || items[0];
  return { items, wip, rest, pick };
}
// What a branch pick asks the server for.
export { branchRequest } from "../../../plugin/shared/presets.ts";

// Rows for its models, under who serves them where that's more than one (Hermes's providers).
export function modelRows<T extends { by?: string }>(list: T[], row: (m: T) => MenuRow): MenuRow[] {
  const several = new Set(list.map((m) => m.by)).size > 1;
  return list.flatMap((m, i) => [...(several && m.by !== list[i - 1]?.by ? [{ divider: m.by || "" }] : []), row(m)]);
}
// The models in an agent's picker (Claude Code's aliases, Codex's models), in its order, its default marked.
// A default the picker doesn't list (a full model id in your settings) goes first. `pick`: "" for its default.
export function launchModel(agentId: string, modelPick: Record<string, string>) {
  const m = agentOf(agentId).models;
  if (!m?.list?.length) return null;
  const pick = m.list.some((x) => x.id === modelPick[agentId] && x.id !== m.default) ? modelPick[agentId] : "";
  const def = m.default ? modelName(agentId, m.default) : "Default model";
  const listed = m.list.some((x) => x.id === m.default);
  const rows = [...(listed ? [] : [{ value: "", text: def, note: m.default ? "default" : "", on: !pick }]), ...modelRows(m.list, (x) => (x.id === m.default ? { value: "", text: x.name, note: "default", on: !pick } : { value: x.id, text: x.name, on: x.id === pick }))];
  return { pick, shown: pick ? modelName(agentId, pick) : def, rows };
}

// How hard the model thinks: the levels the picked model takes, low to high, its default marked.
const EFFORT: Record<string, string> = { none: "None", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };
export const effortName = (e: string) => EFFORT[e] || `${e[0].toUpperCase()}${e.slice(1)}`;
export function launchEffort(agentId: string, modelPick: Record<string, string>, effortPick: Record<string, string>) {
  const m = agentOf(agentId).models;
  const id = (m?.list || []).some((x) => x.id === modelPick[agentId]) ? modelPick[agentId] : m?.default;
  const { efforts, effort: def } = effortsOf(m, id);
  if (!efforts.length) return null;
  const pick = efforts.includes(effortPick[agentId]) && effortPick[agentId] !== def ? effortPick[agentId] : "";
  const listed = efforts.includes(def);
  const rows = [...(listed ? [] : [{ value: "", text: "Default", on: !pick }]), ...efforts.map((e) => (e === def ? { value: "", text: effortName(e), note: "default", on: !pick } : { value: e, text: effortName(e), on: e === pick }))];
  const at = efforts.indexOf(pick || def || "");
  return { pick, shown: (pick ? effortName(pick) : def ? effortName(def) : "Default effort").toLowerCase(), rows, levels: efforts.length, at };
}

// How much the thread may do without asking: the same four names for every agent (shared/runtimes.ts's modes), those
// its agent offers, Auto unless you picked another for it, Full access included, and its chip says it never asks.
export const MODE_ROWS: Record<Mode, { text: string; note: string }> = {
  ask: { text: "Ask", note: "asks before commands and edits" },
  auto: { text: "Auto", note: "asks only when it's risky" },
  plan: { text: "Plan", note: "reads and plans, changes nothing" },
  full: { text: "Full", note: "never asks" },
};
// Admin (shared/admin.ts), the last of a thread's modes.
export const ADMIN_ROW = { text: "Admin" };
// Which threads it runs there: one in a group, on a task, a page or a doc, only those; on the feed, all of yours on its
// machine, or, started as a goal, those it starts (`goal`).
export const adminOver = (places: AdminPlace[] | null | undefined, machine: string, goal = false) => (places?.length ? `runs the threads ${places.map((x) => `${x.kind === "group" ? "in" : "on"} ${x.name}`).join(" and ")}` : goal ? "runs the threads started for the goal" : `runs all your threads on ${machine}`);
export const modeName = (m: Mode) => MODE_ROWS[m]?.text || m;
export function launchMode(agentId: string, modePick: Record<string, string>) {
  const a = agentOf(agentId);
  const modes = a.modes ?? kindCaps(a.kind || DEFAULT_KIND)?.modes ?? [];
  if (!modes.length) return null;
  const def: Mode = modes.includes("auto") ? "auto" : modes[0];
  const pick: Mode = modes.find((x) => x === modePick[agentId]) || def;
  const rows = modes.map((x) => ({ value: x, text: MODE_ROWS[x].text, note: x === def ? `default · ${MODE_ROWS[x].note}` : MODE_ROWS[x].note, on: x === pick }));
  return { pick, def, full: pick === "full", shown: MODE_ROWS[pick].text, rows };
}

// How much a new thread may do, with Admin after its agent's own modes: over the group, tasks or page it starts on
// (`places`), as the menu and the chip say (`where`). An app's own gateway, whose approvals are the app's, has Admin
// alone. `on`: picked for this one. `goal`: it starts as one.
export interface StartMode {
  pick: Mode | typeof ADMIN | "";
  def: Mode | "";
  full: boolean;
  shown: string;
  where?: string;
  title?: string;
  rows: { value: string; text: string; note?: string; on: boolean }[];
}
export function startMode(agentId: string, mode: ReturnType<typeof launchMode>, places: AdminPlace[], on: boolean, goal = false): StartMode | null {
  const a = agentOf(agentId);
  const machine = a.machine || data()?.machine || "";
  if (!takesAdmin(a.kind) || a.repos || machineInfo(machine).no_admin) return mode;
  const over = adminOver(places, machine, goal);
  const row = { value: ADMIN, ...ADMIN_ROW, note: mode ? `never asks, ${over}` : over, on };
  const own = mode ? mode.rows.map((r) => (on ? { ...r, on: false } : r)) : [{ value: "", text: `Set in ${isRuntimeId(a.kind) ? RUNTIMES[a.kind].name : agentName(agentId)}`, on: !on }];
  const rows = [...own, row];
  if (!on) return mode ? { ...mode, rows } : { pick: "", def: "", full: false, shown: "Mode", rows };
  return { pick: ADMIN, def: mode?.def || "", full: true, shown: ADMIN_ROW.text, where: places.length ? places.map((x) => `${x.kind === "group" ? "in" : "on"} ${x.name}`).join(" and ") : goal ? "for the goal" : `on ${machine}`, title: `Admin: ${row.note}`, rows };
}

// Who a new thread starts shared with: its agent's people, or, once you've changed that here, who you picked, for this one
// thread (kept by its agent, or YOU for a thread of yours, until it starts).
export const YOU = "~you";
export type StartWith = { user: string; role: Role }[];
export const useStartWith = create<Record<string, StartWith | undefined>>(() => ({}));
export const startWithOf = (key: string, picked: StartWith | undefined): StartWith =>
  picked || (key === YOU ? [] : agentOf(key).people || []).map((p) => ({ user: p.user, role: threadRoleOf(p) }));

// Pull from the cloud: a claude.ai/code session to teleport into the project below, or a Codex Cloud task to
// bring in. Its one line of help says what happens to the link pasted.
export const cloudKind = (ref: string) => (/task_[a-z]_[0-9a-z]+/i.test(ref) ? "codex" : /(session|cse)_[A-Za-z0-9]+/.test(ref) ? "claude" : "");

// Sending a task to an agent (tasks.ts sendTask) picks its workspace, its agent and, from the feed, its group in the
// composer, as the old sendTask set S.wsPick and S.agentPick: kept once a thread starts with them.
useSendTask.subscribe((s, prev) => {
  if (s.forTask && s.forTask !== prev.forTask) setComposeUi({ sheetOpen: FEED_DRAFT });
  if (s.wsPick == null && s.agentPick == null && s.pagePick == null) return;
  useCompose.setState({ ...(s.wsPick != null ? { wsPick: s.wsPick } : {}), ...(s.agentPick != null ? { agentPick: s.agentPick } : {}), ...(s.pagePick != null ? { pagePick: s.pagePick } : {}) });
  useSendTask.setState({ wsPick: null, agentPick: null, pagePick: null });
});
// A workspace's page starts its threads in it (the old route change's S.wsPick = S.route.id).
let seenRoute = getApp().route;
if (seenRoute.name === "workspace" && seenRoute.id) useCompose.setState({ wsPick: seenRoute.id });
useApp.subscribe((s) => {
  if (s.route === seenRoute) return;
  const was = seenRoute;
  seenRoute = s.route;
  if (s.route.name === "workspace" && s.route.id && (was.name !== "workspace" || was.id !== s.route.id)) useCompose.setState({ wsPick: s.route.id });
});

// The agents a composer can start a thread with: yours, not hidden, online or on a machine that's off (it starts
// when it's back), the senior first.
export const composeAgents = (): AgentRow[] => (data()?.agents || []).filter((a) => startable(a) && (!a.offline || a.machine_off) && !hiddenAgent(a)).sort(bySeniority);
