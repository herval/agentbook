import fs from "node:fs";
import { emojiOf, pictureFile, prunePictures, savePicture } from "../avatars.ts";
import { fileForOthers } from "../policy.ts";
import { outOfMemory } from "../../plugin/shared/store.ts";
import { fallbacksFrom } from "../../plugin/shared/fallbacks.ts";
import { threadKey } from "../../plugin/shared/routine-threads.ts";
import { blobs, relay } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Req, Res, Viewer } from "../core/http.ts";
import type { AgentRef, Answer, ReadAnswer } from "../core/types.ts";
import type { McpServerSeen, Session } from "../../plugin/shared/types.ts";
import { agentRef, agentsById, deviceFor, isOwner, markAll, ownerOf, threadNameOf } from "../core/refs.ts";
import { connectors, mcp } from "../core/services.ts";
import { connectorKey } from "../../plugin/shared/mcps.ts";
import { knownMcp, mcpSlug } from "../../plugin/shared/mcp-servers.ts";
import { sharedOf, seesAgent, agentPeopleRows } from "../core/follows.ts";
import { readOf, steer } from "../core/commands.ts";
import { machineSeen } from "./views.ts";
import { withPeek } from "./queries.ts";
import { threadsOn } from "./routines.ts";
import { agentFollowFor } from "./contacts.ts";
import { SIGN_IN, isProviderRuntime } from "../../plugin/shared/runtime-providers.ts";
import { capsOf, INSTALLABLE, UPDATABLE, CHANNELED } from "../../plugin/shared/runtimes.ts";
import { jobStartsThreads } from "../../plugin/shared/routine-feed.ts";
import { AGENT_CONFIGS } from "../../plugin/shared/agent-config.ts";
import { isAvatarBird } from "../../plugin/shared/avatar-birds.ts";

// The kinds of agent a machine runs, for the Add agents page.
route("GET", "/api/runtimes", async (req, res, { query }) => {
  const D = deviceFor(req, query.get("machine"));
  if (!D) return fail(res, 403, "Only a machine's owner can see that.");
  await readOf(res, D, "read.runtimes", {});
});
// What a machine's agents did before agentbook followed them, for the welcome card, and how much of it comes in.
route("GET", "/api/history", async (req, res, { query }) => {
  const D = deviceFor(req, query.get("machine"));
  if (!D) return fail(res, 403, "Only a machine's owner can see that.");
  await readOf(res, D, "read.history", {});
});
route("POST", "/api/history", async (req, res, { query }) => {
  const b = await readBody<{ machine?: string; days?: unknown; out_agents?: unknown; out_folders?: unknown; codex_tools?: unknown; claude_plugin?: unknown }>(req);
  const D = deviceFor(req, query.get("machine") || b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can pick what comes in from there.");
  if (b.days !== null && !(Number.isInteger(b.days) && (b.days as number) >= 0 && (b.days as number) <= 36500)) return fail(res, 400, "Pick a number of days, or all of them.");
  const strings = (x: unknown, max: number, len: number) => (Array.isArray(x) ? x.filter((s) => typeof s === "string" && s.length <= len).slice(0, max) : []);
  if (!relay.online(D)) return fail(res, 503, `${D.name} is off. Pick when ${D.name} is back.`);
  await steer(req, res, D, "history.pick", { days: b.days, out_agents: strings(b.out_agents, 20, 40), out_folders: strings(b.out_folders, 500, 4096), codex_tools: b.codex_tools === true, claude_plugin: b.claude_plugin === true });
});
// The card's last word dismissed: told to the machine, which says it, so it's gone from every page of yours.
route("POST", "/api/history/seen", async (req, res, { query }) => {
  const b = await readBody<{ machine?: string }>(req);
  const D = deviceFor(req, query.get("machine") || b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can dismiss the card.");
  await steer(req, res, D, "history.seen", {});
});
route("POST", "/api/agents", async (req, res, { query }) => {
  const b = await readBody<{ machine?: string; kind?: string; name?: string; config_dir?: string }>(req);
  const D = deviceFor(req, query.get("machine") || b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can add agents there.");
  if (!Object.hasOwn(AGENT_CONFIGS, b.kind)) return fail(res, 400, "That runtime does not support separate agent configurations.");
  if (typeof b.name !== "string" || !b.name.trim() || b.name.trim().length > 80) return fail(res, 400, "Give this agent a name of up to 80 characters.");
  if (b.config_dir != null && (typeof b.config_dir !== "string" || b.config_dir.length > 4096)) return fail(res, 400, "Enter a valid config directory.");
  if (!relay.online(D)) return fail(res, 503, `${D.name} is offline. Add the agent when ${D.name} is back.`);
  await steer(req, res, D, "agent.create", { kind: b.kind, name: b.name.trim(), config_dir: b.config_dir?.trim() || "" });
});
route("POST", "/api/runtimes/install", async (req, res, { query }) => {
  const b = await readBody<{ machine?: string; kind?: string }>(req);
  const D = deviceFor(req, query.get("machine") || b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can install agents there.");
  if (!(INSTALLABLE as string[]).includes(b.kind)) return fail(res, 400, "That runtime has no in-app installer.");
  if (!relay.online(D)) return fail(res, 503, `${D.name} is off. Install when ${D.name} is back.`);
  await steer(req, res, D, "runtime.install", { kind: b.kind });
});
// Its app updated on that machine, by the app's own update command there: only the runtime's name goes.
route("POST", "/api/runtimes/update", async (req, res, { query }) => {
  const b = await readBody<{ machine?: string; kind?: string }>(req);
  const D = deviceFor(req, query.get("machine") || b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can update agents there.");
  if (!(UPDATABLE as string[]).includes(b.kind)) return fail(res, 400, "That runtime has no in-app update.");
  if (!relay.online(D)) return fail(res, 503, `${D.name} is off. Update when ${D.name} is back.`);
  await steer(req, res, D, "runtime.update", { kind: b.kind });
});
// agentbook put in its app there as a chat channel, or taken out (Hermes's).
route("POST", "/api/runtimes/channel", async (req, res, { query }) => {
  const b = await readBody<{ machine?: string; kind?: string; on?: boolean }>(req);
  const D = deviceFor(req, query.get("machine") || b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can change agents there.");
  if (!(CHANNELED as string[]).includes(b.kind) || typeof b.on !== "boolean") return fail(res, 400, "That runtime takes no channel.");
  if (!relay.online(D)) return fail(res, 503, `${D.name} is off.`);
  await steer(req, res, D, "runtime.channel", { kind: b.kind, on: b.on });
});
for (const action of ["configure", "login"] as const) route("POST", `/api/runtimes/${action}`, async (req, res, { query }) => {
  const b = await readBody<Record<string, string>>(req);
  const D = deviceFor(req, query.get("machine") || b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can set up providers there.");
  if (!isProviderRuntime(b.kind) || (action === "login" && !SIGN_IN.includes(b.kind))) return fail(res, 400, "That runtime has no provider setup here.");
  if (!relay.online(D)) return fail(res, 503, `${D.name} is off. Set the provider up when ${D.name} is back.`);
  const args: Record<string, string> = { kind: b.kind };
  for (const k of action === "login" ? ["step", "code"] : ["provider", "model", "endpoint", "key"]) if (b[k] != null) args[k] = b[k];
  await steer(req, res, D, `runtime.${action}`, args, { wait: 60e3 });
});
// A machine's connection to an OpenClaw gateway: a setup code, or its address and token (relayed to the machine,
// never kept here), and whether the gateway has approved agentbook as a device yet.
route("GET", "/api/openclaw", async (req, res, { query }) => {
  const D = deviceFor(req, query.get("machine"));
  if (!D) return fail(res, 403, "Only a machine's owner can see that.");
  await readOf(res, D, "read.openclaw", {});
});
route("POST", "/api/openclaw", async (req, res, { query }) => {
  const b = await readBody<{ machine?: string; setup_code?: string; url?: string; token?: string; password?: string; disconnect?: boolean; admin?: boolean }>(req);
  const D = deviceFor(req, query.get("machine") || b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can do that.");
  const args: Record<string, unknown> = {};
  for (const k of ["setup_code", "url", "token", "password"]) if (b[k] != null) args[k] = str(b[k], k === "setup_code" ? 8000 : 500);
  if (b.disconnect) args.disconnect = true;
  // Admin, asked of the gateway for this machine's owner (their messages and starts, Run now and Pause).
  else if (b.admin) args.admin = true;
  await steer(req, res, D, "openclaw.pair", args, { done: (r) => { const { ok: _, ...rest } = r; return rest; } });
});
// A machine's connection to the agents that run on their vendor's computers (Claude Agent, Devin) or a Rivet endpoint: its key is relayed
// to the machine and never kept here.
route("GET", "/api/remote-agents", async (req, res, { query }) => {
  const D = deviceFor(req, query.get("machine"));
  if (!D) return fail(res, 403, "Only a machine's owner can see that.");
  await readOf(res, D, "read.remote", {});
});
route("POST", "/api/remote-agents", async (req, res, { query }) => {
  const b = await readBody<{ machine?: string; vendor?: string; key?: string; org?: string; github_token?: string; budget?: string; url?: string; actor?: string; pool?: string; disconnect?: boolean }>(req);
  const D = deviceFor(req, query.get("machine") || b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can do that.");
  const args: Record<string, unknown> = { vendor: str(b.vendor, 20) };
  for (const k of ["key", "org", "github_token", "budget", "url", "actor", "pool"]) if (b[k] != null && (b[k] !== "" || k === "github_token")) args[k] = str(b[k], 500);
  if (b.disconnect) args.disconnect = true;
  await steer(req, res, D, "remote.connect", args, { done: (r) => { const { ok: _, ...rest } = r; return rest; } });
});
// Generic ACP harnesses & official ACP Registry: resolved and installed strictly on the machine.
route("GET", "/api/acp/registry", async (req, res, { query }) => {
  const D = deviceFor(req, query.get("machine"));
  if (!D) return fail(res, 403, "Only a machine's owner can see that.");
  await readOf(res, D, "read.acp.registry", query.get("refresh") === "1" ? { refresh: true } : {});
});
route("GET", "/api/acp/agents", async (req, res, { query }) => {
  const D = deviceFor(req, query.get("machine"));
  if (!D) return fail(res, 403, "Only a machine's owner can see that.");
  await readOf(res, D, "read.acp.agents", {});
});
route("POST", "/api/acp/install", async (req, res, { query }) => {
  const b = await readBody<{ machine?: string; registry_id?: string; name?: string; env?: Record<string, string> }>(req);
  const D = deviceFor(req, query.get("machine") || b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can install ACP agents there.");
  const registry_id = str(b.registry_id, 80).trim();
  if (!registry_id) return fail(res, 400, "Pick an agent from the ACP Registry.");
  if (!relay.online(D)) return fail(res, 503, `${D.name} is offline. Install when ${D.name} is back.`);
  const args: Record<string, unknown> = { registry_id };
  if (b.name != null && b.name.trim()) args.name = str(b.name, 80).trim();
  if (b.env && typeof b.env === "object" && !Array.isArray(b.env)) args.env = b.env;
  await steer(req, res, D, "acp.install", args, { wait: 180e3 });
});
route("POST", "/api/acp/configure", async (req, res, { query }) => {
  const b = await readBody<{ machine?: string; agent?: string; name?: string; env?: Record<string, string>; unset?: string[]; remove?: boolean }>(req);
  const D = deviceFor(req, query.get("machine") || b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can configure ACP agents there.");
  const agent = str(b.agent, 120).trim();
  if (!agent) return fail(res, 400, "Choose an ACP agent.");
  if (!relay.online(D)) return fail(res, 503, `${D.name} is offline. Configure when ${D.name} is back.`);
  const args: Record<string, unknown> = { agent };
  if (b.name != null && b.name.trim()) args.name = str(b.name, 80).trim();
  if (b.env && typeof b.env === "object" && !Array.isArray(b.env)) args.env = b.env;
  if (Array.isArray(b.unset)) args.unset = b.unset.filter((k) => typeof k === "string").slice(0, 100);
  if (b.remove) args.remove = true;
  await steer(req, res, D, "acp.configure", args, { wait: 30e3 });
});
route("POST", "/api/acp/update", async (req, res, { query }) => {
  const b = await readBody<{ machine?: string; agent?: string }>(req);
  const D = deviceFor(req, query.get("machine") || b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can update ACP agents there.");
  const agent = str(b.agent, 120).trim();
  if (!agent) return fail(res, 400, "Choose an ACP agent.");
  if (!relay.online(D)) return fail(res, 503, `${D.name} is offline. Update when ${D.name} is back.`);
  await steer(req, res, D, "acp.update", { agent }, { wait: 180e3 });
});

// The machine checks again that the app is missing and marks just this profile gone.
route("POST", "/api/agents/:id/remove", async (req, res, { params }) => {
  const a = agentRef(params.id);
  if (!a || !seesAgent(req, a)) return fail(res, 404, "No such agent");
  if (!isOwner(req, a.D)) return fail(res, 403, "Only the owner can remove an agent.");
  if (!INSTALLABLE.some((kind) => kind === a.a.kind)) return fail(res, 400, "Only uninstalled local agents can be removed.");
  if (!relay.online(a.D)) return fail(res, 503, `${a.D.name} is offline. Try again when the machine reconnects.`);
  await steer(req, res, a.D, "agent.dismiss", { agent: a.local });
});
// Deactivated: off its owner's sidebar and feed, and no new threads. Existing threads and requests continue.
route("POST", "/api/agents/:id/hidden", async (req, res, { params }) => {
  const b = await readBody<{ hidden?: boolean }>(req);
  const a = agentRef(params.id);
  if (!a || !seesAgent(req, a)) return fail(res, 404, "No such agent");
  if (!isOwner(req, a.D)) return fail(res, 403, "Only the agent's owner can do that.");
  markAll(a, "agent", { t: "agent.hidden", hidden: !!b.hidden });
  ok(res);
});
// Who takes its threads over when it can't go on (plugin/shared/fallbacks.ts): agents of the same machine, in order, and
// whether that one switches by itself. Kept there, as it starts them.
route("POST", "/api/agents/:id/fallbacks", async (req, res, { params }) => {
  const b = await readBody<{ list?: unknown; auto?: boolean }>(req);
  const a = agentRef(params.id);
  if (!a || !seesAgent(req, a)) return fail(res, 404, "No such agent");
  if (!isOwner(req, a.D)) return fail(res, 403, "Only the agent's owner can do that.");
  const picks = fallbacksFrom(b.list);
  if ("error" in picks) return fail(res, 400, picks.error);
  const list = [];
  for (const x of picks) {
    const to = agentRef(x.agent);
    if (!to || to.D !== a.D) return fail(res, 400, `A fallback has to be on ${a.D.name}.`);
    list.push({ ...x, agent: to.local });
  }
  if (!relay.online(a.D)) return fail(res, 503, `${a.D.name} is offline.`);
  await steer(req, res, a.D, "agent.fallbacks", { agent: a.local, list, auto: b.auto !== false });
});
// Its name, as its owner calls it. It stays when its runtime says another (an OpenClaw gateway's, Claude Code's own).
route("POST", "/api/agents/:id/name", async (req, res, { params }) => {
  const b = await readBody<{ name?: string }>(req);
  const a = agentRef(params.id);
  if (!a || !seesAgent(req, a)) return fail(res, 404, "No such agent");
  if (!isOwner(req, a.D)) return fail(res, 403, "Only the agent's owner can do that.");
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) return fail(res, 400, "Give this agent a name of up to 80 characters.");
  markAll(a, "agent", { t: "agent.rename", name });
  ok(res, { name });
});

// An agent's avatar: its picture, for anyone who can see the agent. Its address changes with the picture (?v=), so
// the browser keeps it; ?v= also picks its own one while you've set another (for the menu that goes back to it).
route("GET", "/api/agents/:id/avatar", (req, res, { params, query }) => {
  const a = agentRef(params.id);
  if (!a || !seesAgent(req, a)) return fail(res, 404, "No such agent");
  const pic = [a.a.avatar, a.a.avatar_default].find((p) => p?.image && p.image === query.get("v")) || a.a.avatar || a.a.avatar_default;
  sendPicture(res, pic, query.get("v"));
});
export function sendPicture(res: Res, pic, v) {
  // One a machine sent is a blob; one set here is in the avatars folder.
  const file = pic?.blob && blobs.has(pic.blob) ? blobs.file(pic.blob) : pictureFile(pic);
  if (!file || !fs.existsSync(file)) return fail(res, 404, "No picture");
  res.writeHead(200, {
    "content-type": pic.type,
    "content-length": fs.statSync(file).size,
    "cache-control": v === pic.image ? "private, max-age=31536000, immutable" : "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": "sandbox; default-src 'none'",
  });
  fs.createReadStream(file).pipe(res);
}
// Only agent profiles offer named birds. The other menus share uploads, emoji and reset.
export async function avatarFrom(req: Req, res: Res, { allowBird = false } = {}) {
  if (/^image\//.test(req.headers["content-type"] || "")) {
    try {
      return savePicture(await readBody(req, true));
    } catch (e) {
      return void fail(res, 400, e.message);
    }
  }
  const b = await readBody<{ emoji?: string; bird?: unknown; avatar?: null }>(req);
  if (b.bird !== undefined) {
    if (!allowBird) return void fail(res, 400, "Only agents can use birds.");
    if (!isAvatarBird(b.bird)) return void fail(res, 400, "Unknown bird.");
    if (b.emoji !== undefined || b.avatar !== undefined) return void fail(res, 400, "Choose one avatar.");
    return { bird: b.bird };
  }
  if (b.emoji !== undefined) return emojiOf(b.emoji) ? { emoji: emojiOf(b.emoji) } : void fail(res, 400, "One emoji, please.");
  return b.avatar === null ? null : void fail(res, 400, allowBird ? "Choose a bird, picture or emoji." : "Choose a picture or emoji.");
}
// The owner can choose a picture, emoji or bird. Reset restores the runtime avatar or the assigned bird.
route("POST", "/api/agents/:id/avatar", async (req, res, { params }) => {
  const a = agentRef(params.id);
  if (!a || !seesAgent(req, a)) return fail(res, 404, "No such agent");
  if (!isOwner(req, a.D)) return fail(res, 403, "Only the agent's owner can change the avatar.");
  const avatar = await avatarFrom(req, res, { allowBird: true });
  if (avatar === undefined) return;
  markAll(a, "agent", { t: "agent.avatar", avatar });
  prunePictures(allAgents());
  ok(res, { avatar });
});
export const allAgents = () => Object.fromEntries([...agentsById()]);

// An agent's profile.
route("GET", "/api/agents/:id", (req, res, { params }) => {
  const a = agentRef(params.id);
  const detail = a && agentDetail(a, req);
  if (!detail) return fail(res, 404, "No such agent");
  ok(res, detail);
});
type McpSeen = McpServerSeen & { used: number; sessions: number; seen: string };
// The servers on its person's Connectors page that its threads called (ab_mcp), oldest thread first: a call is counted
// by the name it was made to, which may be the connector's own or, for the first of a kind, the kind's ("gmail").
function connectorsCalled(uid: string | undefined, threads: Session[]): McpSeen[] {
  const theirs = connectors.mcps(uid);
  const on = new Map((uid ? mcp.summary(uid) : []).map((s) => [s.id, s.on]));
  return theirs.flatMap((c) => {
    const kind = theirs.find((x) => x.server && x.server === c.server) === c ? knownMcp(c.server)?.name : null;
    const names = [c.name, c.id, ...(kind && !theirs.some((x) => mcpSlug(x.name) === mcpSlug(kind)) ? [kind] : [])];
    const keys = [...new Set(names.map(connectorKey))];
    const uses = threads.map((s) => ({ s, n: keys.reduce((n, k) => n + (s.mcp_uses?.[k] || 0), 0) })).filter((x) => x.n);
    return uses.length ? [{ name: c.name, key: keys[0], tools: on.get(c.id) || 0, state: c.signed_out ? ("auth" as const) : ("on" as const), used: uses.reduce((n, x) => n + x.n, 0), sessions: uses.length, seen: uses.at(-1).s.started }] : [];
  });
}
function agentDetail(ref: AgentRef, req: Viewer) {
  const { D, local } = ref;
  const { mine, seen } = machineSeen(D, req);
  const agent = seen.agents.find((a) => a.id === local);
  if (!agent) return null;
  const st = D.store.state;
  const sessions = seen.sessions.filter((s) => s.agent === local);
  const keys = new Set<string>(sessions.map((s) => s.id));
  const models = [...new Set(sessions.map((s) => s.model).filter(Boolean))];
  const hosts = [...new Set(sessions.map((s) => s.host).filter(Boolean))];
  // Its skills: what its sessions can use (the newest listing wins), and how often they used each.
  const skills: Record<string, { name: string; description?: string; used: number; sessions: number }> = {};
  const newest = [...keys].map((k) => st.sessions[k]).sort((a, b) => a.started.localeCompare(b.started));
  for (const s of newest) for (const sk of s.skills || []) skills[sk.name] = { ...sk, used: 0, sessions: 0 };
  for (const s of newest)
    for (const [name, n] of Object.entries(s.skill_uses || {})) {
      skills[name] ||= { name, description: "", used: 0, sessions: 0 };
      skills[name].used += n;
      skills[name].sessions++;
    }
  const skillList = Object.values(skills).sort((a, b) => b.used - a.used || a.name.localeCompare(b.name));
  // Its MCP servers, for its owner: what its threads had (each as its newest thread listed it), in how many of them,
  // and how often they called its tools. Others don't see them: they're how it's set up, like its folders.
  const mcps: Record<string, McpSeen> = {};
  if (mine) {
    for (const s of newest)
      for (const m of s.mcps || []) mcps[m.key] = { ...m, used: mcps[m.key]?.used || 0, sessions: (mcps[m.key]?.sessions || 0) + 1, seen: s.started };
    for (const s of newest) for (const [key, n] of Object.entries(s.mcp_uses || {})) if (mcps[key]) mcps[key].used += n;
    for (const m of connectorsCalled(ownerOf(D)?.id, newest)) mcps[m.key] = m;
  }
  const mcpList = Object.values(mcps).sort((a, b) => b.used - a.used || a.name.localeCompare(b.name));
  // Others see files only from posts whose work they see (whoever sees a thread does: the people it's shared with), and
  // what a skill is, not where it's kept.
  const withFiles = mine ? keys : new Set<string>(sessions.filter((s) => sharedOf(req, relay.idOf(D, s.id)) === true).map((s) => s.id));
  const files = [...st.files, ...outOfMemory(st, "files", withFiles)].filter((f) => withFiles.has(f.post) && !f.embedded && !f.pending).sort((a, b) => (b.at || "").localeCompare(a.at || "")).slice(0, 60);
  const out = mine ? { agent, files, models, hosts, skills: skillList, mcps: mcpList } : { agent, files: files.map(fileForOthers), models, hosts: [], skills: skillList.map(({ name, description, used, sessions: n }) => ({ name, description, used, sessions: n })) };
  const q = relay.qualify(D, out);
  return { ...q, agent: { ...q.agent, machine: D.name, offline: !relay.online(D) || !!agent.offline, ...(mine ? { people: agentPeopleRows(ref.id || relay.idOf(D, local)) } : {}) }, follow: mine ? null : agentFollowFor(req, ref.id || relay.idOf(D, local), ownerOf(D)?.id || null) };
}

// An agent's routines and their runs, for its owner only: they're how it's set up, like its folders. A run is read
// from its own session; Run now and Pause act on the routine, on its machine.
const routinesAgent = (req: Viewer, res: Res, id: string) => {
  const a = agentRef(id);
  if (!a || !isOwner(req, a.D)) return void fail(res, 404, "No such agent");
  return a;
};
route("GET", "/api/agents/:id/routines", async (req, res, { params }) => {
  const a = routinesAgent(req, res, params.id);
  if (a) await readOf(res, a.D, "read.agent_routines", { agent: a.local });
});
// How much of its plan's usage limits it has used, for its owner only (its machine reads them: cli/limits.ts).
route("GET", "/api/agents/:id/limits", async (req, res, { params }) => {
  const a = routinesAgent(req, res, params.id);
  if (a) await readOf(res, a.D, "read.agent_limits", { agent: a.local });
});
// With the threads started on it from its page (routine-threads.ts).
route("GET", "/api/agents/:id/routines/:job", async (req, res, { params, query }) => {
  const a = routinesAgent(req, res, params.id);
  const job = str(params.job, 500);
  const occurrence = str(query.get("occurrence"), 500);
  if (!a) return;
  const history = str(query.get("history"), 128);
  const cursor = history ? str(query.get("before"), 1530) : "";
  const offset = Math.max(0, Math.trunc(Number(cursor ? cursor.split("/", 1)[0] : query.get("offset")) || 0));
  if (!Number.isSafeInteger(offset) || cursor && !/^\d+\/[^/]+\/.+$/.test(cursor)) return fail(res, 400, "Invalid history cursor.");
  const args = { agent: a.local, job, offset, ...(occurrence ? { occurrence } : {}) };
  if (history) {
    if (!relay.knows(a.D, "read.agent_routine", "history")) return fail(res, 409, `Update agentbook-cli on ${a.D.name}.`);
    return readOf(res, a.D, "read.agent_routine", { ...args, history, before: cursor.slice(cursor.indexOf("/") + 1) });
  }
  await readOf(res, a.D, "read.agent_routine", args, { as: (d) => ({ ...d, threads: threadsOn(threadKey(relay.idOf(a.D, a.local), job)), feed: jobStartsThreads(a.a.kind, d?.routine) ? !a.a.feed_off?.includes(job) : null }) });
});
// Whether the runs of one post to the feed (routine-feed.ts), on every machine that has the agent.
route("POST", "/api/agents/:id/routines/:job/feed", async (req, res, { params }) => {
  const a = routinesAgent(req, res, params.id);
  if (!a) return;
  if (!capsOf(a.a.kind).jobThreads) return fail(res, 409, `${a.a.name}'s routines start no threads.`);
  const { on } = await readBody<{ on?: boolean }>(req);
  if (typeof on !== "boolean") return fail(res, 400, "on: true or false");
  markAll(a, "agent", { t: "agent.job_feed", job: str(params.job, 500), on });
  ok(res);
});
route("GET", "/api/agents/:id/routines/:job/run", async (req, res, { params, query }) => {
  const a = routinesAgent(req, res, params.id);
  if (a) await readOf(res, a.D, "read.agent_routine_run", { agent: a.local, job: str(params.job, 500), session: str(query.get("session"), 500) });
});
route("POST", "/api/agents/:id/routines/:job", async (req, res, { params }) => {
  const a = routinesAgent(req, res, params.id);
  if (!a) return;
  const { action } = await readBody<{ action?: string }>(req);
  if (!["run", "pause", "resume", "stop"].includes(action)) return fail(res, 400, "action: run, pause, resume or stop");
  await steer(req, res, a.D, "routine.do", { agent: a.local, job: str(params.job, 500), action }, { done: () => ({}) });
});
// An agent's workspace (an OpenClaw agent's own folder, on its gateway's machine, or Hermes's own files), or one of
// its folders (?dir=), for its owner only.
route("GET", "/api/agents/:id/workspace", async (req, res, { params, query }) => {
  const a = routinesAgent(req, res, params.id);
  const dir = String(query.get("dir") || "").trim();
  if (a) await readOf(res, a.D, "read.agent_files", { agent: a.local, ...(dir ? { dir: str(dir, 2000) } : {}) });
});
route("GET", "/api/agents/:id/workspace/file", async (req, res, { params, query }) => {
  const a = routinesAgent(req, res, params.id);
  if (!a) return;
  const asked = String(query.get("path") || "").trim();
  if (!asked) return fail(res, 400, "Which file?");
  await readOf(res, a.D, "read.agent_file", { agent: a.local, path: str(asked, 2000) }, { as: (d) => withPeek(a.D, d) });
});

// One skill: what the listing says, its SKILL.md when its machine has it, and the sessions that used it.
route("GET", "/api/agents/:id/skills/:name", async (req, res, { params }) => {
  const name = decodeURIComponent(params.name);
  const a = agentRef(params.id);
  if (!a) return fail(res, 404, "No such agent");
  // As the agent's page has it (machineSeen): only someone who sees the agent, and only the threads they see.
  const { mine, seen } = machineSeen(a.D, req);
  if (!seen.agents.some((x) => x.id === a.local)) return fail(res, 404, "No such agent");
  const st = a.D.store.state;
  const sessions = seen.sessions
    .filter((s) => s.agent === a.local)
    .map((s) => st.sessions[s.id])
    .filter(Boolean)
    .sort((x, y) => x.started.localeCompare(y.started));
  if (!sessions.length) return fail(res, 404, "No such agent");
  let listed = null;
  for (const s of sessions) listed = (s.skills || []).find((k) => k.name === name) || listed;
  const uses = sessions
    .filter((s) => s.skill_uses?.[name])
    .reverse()
    .map((s) => ({ id: relay.idOf(a.D, s.id), title: s.title || s.ai_title || threadNameOf({ s, agent: a.a }), label: s.label, started: s.started, count: s.skill_uses[name] }));
  if (!listed && !uses.length) return fail(res, 404, "No such skill");
  const r = (await relay.read(a.D, "read.skill", { agent: a.local, name: str(name, 300) }, { wait: 10e3 })) as ReadAnswer<Answer & { doc?: { description?: string; body?: string } | null; file?: string }>;
  const doc = r.data?.doc || null;
  // Others see what a skill is, not its instructions or where it lives on its machine.
  ok(res, {
    name,
    description: doc?.description || listed?.description || "",
    body: mine ? doc?.body || null : null,
    file: mine && doc ? r.data.file : null,
    listed: !!listed,
    used: uses.reduce((n, u) => n + u.count, 0),
    uses,
  });
});
