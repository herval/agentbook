// A paired profile or the older signed-in tab can serve a private thread.
import { browserAction, browserProtocol, usesChrome } from "../../plugin/shared/browser.ts";
import type { BrowserFound, BrowserHome } from "../../plugin/shared/browser.ts";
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
export async function browserFor(D: Device, local: string, input: unknown): Promise<Reply> {
  const owner = ownerOf(D);
  const p = local && D.store.state.sessions[local] && postRef(relay.idOf(D, local));
  if (!owner || !p || p.D !== D || p.local !== local || p.s.archived || !privateBrowserThread(owner.id, p.id)) return { error: privateOnly, status: 403 };
  if (!input || typeof input !== "object" || !("protocol" in input) || input.protocol !== browserProtocol) {
    return { error: "Update the Agentbook CLI to use Chrome.", status: 409 };
  }
  const command = "command" in input && browserAction(input.command);
  if (!command) return { error: "Invalid Chrome action.", status: 400 };
  return panels.ask(owner.id, p.id, command);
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

export const revokeBrowser = (id: string) => panels.revoke(id);

type PanelCall = { protocol?: number; op: string; client: string; id?: string; value?: string };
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
    const r = await panels.next(user, p.id, client);
    return "error" in r ? fail(res, r.status, r.error) : ok(res, r);
  }
  if (!panels.respond(user, p.id, client, b.op, str(b.id, 80), typeof b.value === "string" ? b.value : undefined)) return fail(res, 409, "Chrome request expired.");
  ok(res);
}
