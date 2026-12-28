// A paired profile or the older signed-in tab can serve a private thread.
import { browserAction, browserProtocol, panelOnly, stepsResult, usesChrome } from "../../plugin/shared/browser.ts";
import type { BrowserFound, BrowserHome, StepsDone } from "../../plugin/shared/browser.ts";
import { browserChannels } from "../browser.ts";
import { PORT, PUBLIC_ORIGIN } from "../config.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import { postOr404, threadPeople, throughOf } from "../core/follows.ts";
import type { Req, Res } from "../core/http.ts";
import { ownerOf, postRef, threadNameOf } from "../core/refs.ts";
import { accounts, relay } from "../core/state.ts";
import type { PostRef, Reply } from "../core/types.ts";
import type { Device } from "../relay.ts";
import { workspacesOf } from "../feed.ts";
import { allowed, askFor, endBrowsing, needOf, spent, unspent, whenEnded } from "./browser-yes.ts";
import { browserApp } from "./browser-app.ts";
import { guestRecord } from "./guests.ts";
import { linkedOf } from "./mesh.ts";
import { prefsOf } from "./prefs.ts";
import { threadsWith } from "./search.ts";
import { viewForReq } from "./views.ts";

const panels = browserChannels();
export const privateBrowserThread = (owner: string, post: string) =>
  !guestRecord(post) && !threadPeople(post).length && !throughOf(owner, [post]).has(post);
// A thread of theirs that nobody else sees, on one of their machines: what Chrome can show, and answer.
export function privateThreadOf(owner: string, id: string): PostRef | null {
  const ref = typeof id === "string" && postRef(id);
  return ref && ownerOf(ref.D)?.id === owner && !ref.s.off && !ref.s.cloud && privateBrowserThread(owner, ref.id) ? ref : null;
}
const privateOnly = "Chrome needs a private thread.";

// Scope every request to the authenticated device's actual local session, even
// when another machine has the same local id. The agent can't pick a panel.
export async function browserFor(D: Device, local: string, input: unknown, asks = false): Promise<Reply> {
  const owner = ownerOf(D);
  const p = local && D.store.state.sessions[local] && postRef(relay.idOf(D, local));
  if (!owner || !p || p.D !== D || p.local !== local || p.s.archived || !privateBrowserThread(owner.id, p.id)) {
    if (p) endBrowsing(p.id);
    return { error: privateOnly, status: 403 };
  }
  if (!input || typeof input !== "object" || !("protocol" in input) || input.protocol !== browserProtocol) {
    return { error: "Update the Agentbook CLI to use Chrome.", status: 409 };
  }
  const command = "command" in input && browserAction(input.command);
  if (!command) return { error: "Invalid Chrome action.", status: 400 };
  const at = panels.where(owner.id, p.id);
  if (at && "panel" in at && command.action === "steps") return { error: "steps is for tabs of your own, with no side panel open. In the person's tabs, use one action at a time.", status: 409 };
  if (!at || "panel" in at) return panels.ask(owner.id, p.id, command);
  // No panel: a paired Chrome's worker, in tabs of the thread's own, once its person allowed those.
  const who = { user: owner.id, post: p.id, browser: at.browser };
  const yes = allowed(who, "");
  const granted = !!yes && yes !== "no";
  if (command.action === "tabs") return panels.ask(owner.id, p.id, command, { granted });
  if ((panelOnly as readonly string[]).includes(command.action)) return { error: "Only with Agentbook's side panel open: ask the person to send a message in this thread from there.", status: 409 };
  if (!asks) return { error: "Update the Agentbook CLI to use Chrome with no side panel open.", status: 409 };
  const no = { error: "The person said no. Don't get this done another way, and don't ask again unless they bring it up.", status: 403 };
  if (yes === "no") return no;
  // Only a page to open asks: nothing else is of use before there's a tab of the thread's own.
  if (!granted && command.action !== "open") return { error: "No side panel open for the thread, and the person hasn't allowed tabs of your own in Chrome, or has stopped them. open asks them for that.", status: 409 };
  if (!granted) return { ask: askFor(who, "", "url" in command ? command.url : "") };
  const r = await panels.ask(owner.id, p.id, command, { granted });
  if (!("needs" in r)) return r;
  const act = needOf(r.needs);
  if (!act) return { error: "Update Agentbook for Chrome.", status: 409 };
  const ok = allowed(who, act);
  // What was done before the button, for the agent to go on from.
  const before = r.done && { text: JSON.stringify(r.done) };
  if (ok === "no") return before ? { text: JSON.stringify({ ...r.done, failed: r.done!.steps.length + 1, error: no.error }) } : no;
  if (!ok) return { ask: askFor(who, act), ...before };
  // One press for one yes. A press that Chrome refused leaves the yes as it was.
  spent(ok);
  const rest = command.action === "steps" && r.done ? { ...command, steps: command.steps.slice(r.done.steps.length) } : command;
  const done = await panels.ask(owner.id, p.id, rest, { granted, approved: act });
  if (command.action !== "steps") {
    if ("needs" in done || ("status" in done && done.status === 403)) unspent(ok);
    return "needs" in done ? { error: "The button changed. Read the tab again.", status: 409 } : done;
  }
  const more = "needs" in done ? done.done : "text" in done ? stepsResult(done.text, command.tab) : null;
  if (("needs" in done && !done.done) || ("status" in done && done.status === 403) || more?.untouched) unspent(ok);
  const both = (d: StepsDone): string => {
    const { untouched: _, ...last } = d;
    const steps = [...r.done?.steps || [], ...last.steps];
    const shot = last.shot || r.done?.shot;
    return JSON.stringify({ ...last, steps, ...(last.failed && { failed: last.failed + (r.done?.steps.length || 0) }), ...(shot && { shot }) });
  };
  if ("needs" in done) {
    // Another button further on, or the one they allowed isn't the same any more.
    const next = needOf(done.needs);
    if (!next) return { error: "Update Agentbook for Chrome.", status: 409 };
    const then = allowed(who, next);
    if (then === "no") return { text: both({ ...(more || { steps: [] }), failed: (more?.steps.length || 0) + 1, error: no.error }) };
    return { ask: askFor(who, next), text: both(more || { steps: [] }) };
  }
  if ("error" in done) return r.done ? { text: both({ steps: [], failed: 1, error: done.error }) } : done;
  return more ? { text: both(more) } : { error: "Update Agentbook for Chrome.", status: 409 };
}

// Where agentbook's page is: the address people reach this one at, this machine's own, and the page of each of the
// person's machines that's linked here. In a tab, all of them are where the person decides, never the agent.
export const booksOf = (req: Req) => [...new Set([
  PUBLIC_ORIGIN, ...["127.0.0.1", "localhost", "[::1]"].map((host) => `http://${host}:${PORT}`),
  ...accounts.devices(req.user.id).flatMap((d) => linkedOf(req, d.name)?.url || []),
])];

// A small subset of the signed-in person's sidebar. Resolve a start by its
// launch id, never by title, last activity, or a guess at the new thread.
route("GET", "/api/browser", (req, res, { query }) => {
  const lid = query.get("launch");
  if (lid) {
    // This is polled during startup. Look up just the launch on its machine
    // instead of building a home page for every poll.
    const r = relay.resolve(lid);
    if (!r || ownerOf(r.D)?.id !== req.user.id) return fail(res, 404, "No such start.");
    const { D, local } = r;
    const { launches, sessions } = D.store.state;
    const launch = launches[local];
    const thread = (launch?.post && sessions[launch.post]) || Object.values(sessions).find((s) => s.launch === local);
    const post = thread ? relay.idOf(D, thread.id) : null;
    if (post && (thread.archived || !privateBrowserThread(req.user.id, post))) return fail(res, 403, privateOnly);
    const failed = !launch && !post && relay.failedStarts(D).find((c) => c.args.lid === local);
    return ok(res, { post, error: launch?.error || failed?.result?.error || null, waiting: relay.online(D) ? null : D.name });
  }
  const view = viewForReq(req);
  const agents = view.agents
    .filter((a) => a.mine && !a.hidden && !a.gone && !a.inactive && !a.machine_gone && usesChrome(a.kind))
    .map(({ id, name, machine, kind, offline }) => ({ id, name, machine, kind, offline: !!offline }));
  const ids = new Set(agents.map((a) => a.id));
  const ws = workspacesOf(view);
  const wsName = new Map((view.workspaces || []).map((w) => [w.id, w.name]));
  // Not a run of an agent's own scheduled job (Hermes's, OpenClaw's), which takes no messages.
  const mine = view.sessions
    .filter((s) => s.mine !== false && ids.has(s.agent) && !s.cron && !s.hidden && !s.off && !s.people?.length && !s.through?.length && !s.guest_of && !s.cloud);
  const row = (s: typeof mine[number]): BrowserHome["threads"][number] => ({
    id: s.id, title: (s.title || s.prompt || threadNameOf(postRef(s.id), s.label)).split("\n")[0].slice(0, 140), agent: s.agent, updated: s.updated,
    label: s.label,
    where: wsName.get(ws.of(s)[0]),
    state: s.effective === "needs" || s.open_questions ? "needs" : s.busy || s.effective === "working" ? "working" : s.effective === "done" ? "done" : undefined,
  });
  // What the thread list's box finds, by what's in them: past the newest hundred, and the archived ones too.
  const q = query.get("q");
  if (q !== null) return ok(res, { threads: threadsWith(mine, q).map(({ s, ...found }) => ({ ...row(s), ...(s.archived ? { archived: true } : {}), ...found })) } satisfies BrowserFound);
  const threads = mine.filter((s) => !s.archived).sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 100).map(row);
  ok(res, {
    protocol: browserProtocol, user: req.user.id, username: req.user.username, theme: prefsOf(req.user.id).theme, books: booksOf(req), agents, threads, app: browserApp(req.user, view, ids),
  } satisfies BrowserHome);
});

whenEnded((post) => panels.end(post));
export const revokeBrowser = (id: string) => panels.revoke(id);

// The threads that want a paired Chrome with no panel on them (extension/work.ts).
export const browserWork = (owner: string, browser: string, idle: unknown, over: (end: () => void) => void) =>
  panels.work(owner, browser, typeof idle === "number" && idle >= 0 ? idle : 1e12, over);

type PanelCall = { protocol?: number; op: string; client: string; id?: string; value?: string; back?: boolean };
route("POST", "/api/browser/:id", async (req, res, { params }) => {
  const b = await readBody<PanelCall>(req);
  if (req.headers["x-agentbook-user"] !== req.user.id) return fail(res, 403, "Reconnect Chrome.");
  return panelCall(req, res, params.id, b);
});

export async function panelCall(req: Req, res: Res, post: string, b: PanelCall, browser?: string) {
  const p = postOr404(req, res, post, "own");
  if (!p) return;
  const user = req.user.id;
  if (typeof b.client !== "string" || !/^[0-9a-f-]{36}$/.test(b.client)) return fail(res, 403, "Reconnect Chrome.");
  const client = browser ? browser + "/" + b.client : b.client;
  if (b.op !== "close" && b.protocol !== browserProtocol) return fail(res, 409, "Update Agentbook for Chrome.");
  if (b.op !== "close" && (p.s.archived || !privateBrowserThread(user, p.id))) {
    panels.respond(user, p.id, client, "close", "");
    return fail(res, 403, privateOnly);
  }
  if (b.op === "next") {
    const r = await panels.next(user, p.id, client, !!browser && b.back === true, (end) => void res.once("close", end));
    return "error" in r ? fail(res, r.status, r.error) : ok(res, r);
  }
  if (!panels.respond(user, p.id, client, b.op, str(b.id, 80), typeof b.value === "string" ? b.value : undefined)) return fail(res, 409, "Chrome request expired.");
  ok(res);
}
