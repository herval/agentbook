// Who an agent of yours is shared with, and the people a thread starts with because of that.
//
// Someone on an agent (agent_people) sees what it's called and its profile, and each thread it starts from then on starts
// with them on it, as if you'd put each there yourself: taken off one, they stay off that one, and taken off the agent,
// they stay on the threads they're on. A thread the composer started with other people picked has those instead
// (launch_people), none of them too.
//
// A thread gets them as its session's first hello arrives (startHear), once (thread_people's `started`). Should that be
// missed, nobody sees the thread: never the other way round.

import { atLeast, isRole, ROLES_ON, threadRoleOf } from "../../plugin/shared/roles.ts";
import type { Role } from "../../plugin/shared/roles.ts";
import type { LaunchPeople } from "../../plugin/shared/types.ts";
import { accounts, commit, relay, state } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import { agentPeopleRows, liveAccount, notContact, seesAgent } from "../core/follows.ts";
import { noRole } from "../core/may.ts";
import { agentRef, isOwner, ownerOf, viewerName } from "../core/refs.ts";
import type { Device } from "../relay.ts";
import { syncRel } from "./contacts-connection.ts";

type Picked = LaunchPeople["people"];
const ROLES = ROLES_ON.thread;

// Someone put on an agent of yours, with what they may do on the threads it starts (`role`: Viewer, Commenter, Editor or
// Owner; Commenter when none is said), or taken off (`remove`). Its owner's alone.
route("POST", "/api/agents/:id/people", async (req, res, { params }) => {
  const b = await readBody<{ user?: string; role?: unknown; remove?: boolean }>(req);
  const a = agentRef(params.id);
  if (!a || !seesAgent(req, a)) return fail(res, 404, "No such agent");
  if (!isOwner(req, a.D)) return fail(res, 403, "Only its owner can do that.");
  if (b.role != null && !ROLES.includes(b.role as Role)) return fail(res, 400, noRole(ROLES));
  const role = isRole(b.role) ? b.role : undefined;
  const id = a.id || relay.idOf(a.D, a.local);
  const u = accounts.byUsername(str(b.user, 80).trim().replace(/^@/, ""));
  if (!u || u.deleted) return fail(res, 404, "No one by that name here.");
  if (u.id === req.user!.id) return fail(res, 400, "That's you.");
  const was = (state.agent_people?.[id]?.people || []).find((p) => p.user === u.id);
  if (b.remove ? !was : was && (!role || threadRoleOf(was) === role)) return ok(res, { people: agentPeopleRows(id) });
  const why = b.remove ? null : notContact(req.user!.id, u);
  if (why) return fail(res, 409, why);
  commit({ t: "agent.people", agent: id, user: u.id, by: viewerName(req), ...(role ? { role } : {}), ...(b.remove ? { remove: true } : {}) });
  syncRel();
  ok(res, { people: agentPeopleRows(id) });
});

// The people picked for a thread that's about to start ([{ user, role }], by username), checked: `people`, or why not.
// `talk`: one of your own, which has no agent to message, so no Editors.
export function peoplePicked(uid: string, asked: unknown, { full = false, talk = false } = {}): { people?: Picked; error?: string; status?: number } {
  if (!Array.isArray(asked) || asked.length > 100) return { error: "Who it's shared with is a list of people.", status: 400 };
  const people: Picked = [];
  const roles = talk ? ROLES.filter((r) => r !== "edit") : ROLES;
  for (const x of asked) {
    const u = accounts.byUsername(str(x?.user, 80).trim().replace(/^@/, ""));
    if (!u || u.deleted) return { error: "No one by that name here.", status: 404 };
    if (x.role != null && !roles.includes(x.role as Role)) return { error: noRole(roles), status: 400 };
    const role = threadRoleOf(x);
    const why = notContact(uid, u);
    if (why) return { error: why, status: 409 };
    if (full && atLeast(role, "edit")) return { error: `A thread in Full access takes no Editors or Owners: make @${u.username} a Commenter, or change the mode.`, status: 409 };
    if (u.id !== uid && !people.some((p) => p.user === u.id)) people.push({ user: u.id, role });
  }
  return { people };
}

// What a machine's changes say of a thread that started: the people it starts with go on it.
export function startHear(D: Device, op): void {
  if (op?.t === "launch.archive") {
    const lid = relay.idOf(D, op.lid);
    if (state.launch_people?.[lid]) setImmediate(() => commit({ t: "launch.people", lid, people: null }));
    return;
  }
  if (op?.t !== "session.hello" && op?.t !== "launch.started") return;
  if (!Object.keys(state.agent_people || {}).length && !Object.keys(state.launch_people || {}).length) return;
  const st = D.store.state;
  const local = op.t === "launch.started" ? st.launches[op.lid]?.post : st.procs[op.proc];
  const s = local ? st.sessions[local] : null;
  if (!s) return;
  const post = relay.idOf(D, s.id);
  if (state.thread_people?.[post]?.started) return;
  // Its own launch, not one that picked it up again later.
  const launched = Object.values(st.launches).filter((l) => l.post === s.id && !l.resume && state.launch_people?.[relay.idOf(D, l.id)]);
  const lid = launched[0] ? relay.idOf(D, launched[0].id) : null;
  const picked = lid ? state.launch_people![lid] : null;
  // A start of this last hour with people picked whose session isn't known yet, with this agent: this may be the one, so its
  // agent's don't go on it meanwhile (launch.started says which).
  if (!picked && Object.values(st.launches).some((l) => !l.post && !l.error && l.agent === s.agent && Date.now() - Date.parse(l.at) < 3600e3 && state.launch_people?.[relay.idOf(D, l.id)])) return;
  const owner = ownerOf(D)?.id;
  const since = s.started || "";
  const from: Picked = picked ? picked.people : (state.agent_people?.[relay.idOf(D, s.agent)]?.people || []).filter((p) => p.at <= since).map((p) => ({ user: p.user, role: threadRoleOf(p) }));
  // One in Full access takes nobody who messages its agent (./thread-roles.ts).
  const full = s.mode === "full" || Object.values(st.launches).some((l) => l.post === s.id && l.mode === "full");
  const people = from.filter((p) => p.user !== owner && liveAccount(p.user)).map((p) => (full && atLeast(p.role, "edit") ? { ...p, role: "comment" as Role } : p));
  if (!picked && !people.length) return;
  const by = picked ? picked.by : accounts.byId(owner || "")?.username || null;
  setImmediate(() => {
    if (state.thread_people?.[post]?.started) return;
    commit({ t: "thread.start", post, people, by, ...(lid ? { launch: lid } : {}) });
    syncRel();
  });
}
