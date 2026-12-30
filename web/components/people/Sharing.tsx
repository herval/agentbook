// Who's on something, and what each may do there (plugin/shared/roles.ts), the same wherever it is: a page, a dashboard or
// an app, a doc, a group, a task, a thread. One list, "Shared with": whoever made it, then people and agents together, a
// row each with one button, their role, whose menu changes it or takes them off. Add opens your contacts, those you invited
// who haven't accepted, and your agents; the one you pick gets a role in the same menu, and nothing is picked for you.
// Someone invited is pending on it, and gets it as they accept (server/api/invited.ts). A role that opens something private of
// yours to someone says what first (RolePick.tsx).
//
// Its Owners change who's on it: whoever made it, and those made one. Anyone on it puts agents of their own on it, with
// no more than they may do themselves. Everyone else reads the list. Nobody else sees it: its Share button opens this
// (Share.tsx). An agent's list is who its new threads start with.
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { AgentOnRow } from "../../../plugin/shared/api.ts";
import { ROLES_ON, ROLE_WORDS, aRole, atLeast } from "../../../plugin/shared/roles.ts";
import type { May, Role } from "../../../plugin/shared/roles.ts";
import { inactiveAgent, many, sortAgents } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { listText, plural } from "../../lib/format.ts";
import { agentHref, noteHref, personHref } from "../../lib/route.ts";
import { loadPeople } from "../../lib/session.ts";
import { calledBy, isAddress, personOf, setApp, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { AgentRow, Person, Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { noteById } from "../notes/store.ts";
import { FROM_THERE, askedSays, saidAsked, useAsked, usePending } from "./AskedElsewhere.tsx";
import { usePickMenu } from "./pick-menu.ts";
import { Pop, RoleMenu, RolePick, roleOpens } from "./RolePick.tsx";
import type { Opens, Who } from "./RolePick.tsx";
import { ThroughWords } from "./Sees.tsx";

export type ShareKind = "group" | "page" | "task" | "note" | "thread" | "agent";
// What's shared: its kind and its id. `home`: whose agentbook it's on, when that isn't this one, by their username here.
// `pick`: nothing to save yet (a thread you're about to start), so who's picked, as what (null: taken off), goes there.
export interface Shared {
  kind: ShareKind;
  id: string;
  home?: string;
  pick?: (user: string, role: Role | null) => void;
}
// Someone on it. `least`: what they may do by the doc it's in, whatever is picked here; `fixed`: they're on it by that
// alone; `says`: how, in place of their @name. On something of another agentbook: `acct`, their account; `you`, whether
// it's you; and `stranger`, someone this page doesn't know, so `user` is only the handle they go by.
export interface OnIt {
  user: string;
  role: Role;
  says?: ReactNode;
  fixed?: boolean;
  least?: Role;
  acct?: string;
  you?: boolean;
  stranger?: boolean;
}
const enc = encodeURIComponent;
const ROUTES: Record<ShareKind, (id: string) => string> = {
  group: (id) => `/api/groups/${id}/members`,
  page: (id) => `/api/pages/${id}/contributors`,
  task: (id) => `/api/tasks/${id}/people`,
  note: (id) => `/api/notes/${id}/people`,
  thread: (id) => `/api/threads/${id}/people`,
  agent: (id) => `/api/agents/${id}/people`,
};
// The roles there are on one: an agent's are what its new threads start with.
export const rolesFor = (kind: ShareKind): Role[] => ROLES_ON[kind === "agent" ? "thread" : kind];

// The copies of a thread the page holds take its people at once.
export function patchPeople(id: string, people: NonNullable<Thread["people"]>) {
  setApp((s) => ({
    ...(s.rows[id] ? { rows: { ...s.rows, [id]: { ...s.rows[id], people } } } : {}),
    ...(s.more[id] ? { more: { ...s.more, [id]: { ...s.more[id], people } } } : {}),
    ...(s.open?.id === id && s.open.detail ? { open: { ...s.open, detail: { ...s.open.detail, people } } } : {}),
  }));
}
// Your contacts, as a thread can have them put on it: none deleted or turned off.
export const contactsOf = (people: Person[] | null | undefined): Person[] => (people || []).filter((p) => p.contact && !p.deleted && !p.disabled);
// An agent's, the same.
const patchAgent = (id: string, people: NonNullable<AgentRow["people"]>) => setApp((s) => (s.data?.agents ? { data: { ...s.data, agents: s.data.agents.map((a) => (a.id === id ? { ...a, people } : a)) } } : {}));

// Someone put on it with a role, given another (`was`), or taken off it (no `role`), said with Undo, unless something of
// theirs left with them (`left`). Someone on another agentbook is asked, not on it yet; someone you invited who hasn't
// accepted (`invited`) gets it once they do. Whether it went (post says why not).
export async function share(t: Shared, user: string, role: Role | null, { was = null, left = false, done, acct, invited = false }: { was?: Role | null; left?: boolean; done?: () => unknown; acct?: string; invited?: boolean } = {}): Promise<boolean> {
  const body = role ? { role } : { remove: true };
  if (t.pick) return t.pick(user, role), true;
  if (t.home) {
    const r = await post<{ waiting?: boolean }>(`/api/people/${enc(t.home)}/acts/${t.kind}/${enc(t.id)}`, { do: "people", ...(acct ? { acct } : { user }), ...body });
    if (r.ok) toast(`Sent to @${t.home}'s agentbook: @${user} ${role ? `as ${ROLE_WORDS[role]}` : "removed"}.`);
    return r.ok;
  }
  if (invited) {
    const r = await post(`/api/invited/${t.kind}/${enc(t.id)}`, { user, ...body });
    if (!r.ok) return false;
    done?.();
    toast(!role ? `${calledBy(user)} removed.` : was ? `${calledBy(user)} is now ${aRole(role)}.` : `Shared with ${calledBy(user)} once your invite is accepted.`, { label: "Undo", run: () => void share(t, user, was, { was: role, done, invited }) });
    return true;
  }
  const r = await post<{ user?: string; asked?: boolean; off?: string; people?: NonNullable<Thread["people"]> }>(ROUTES[t.kind](enc(t.id)), { user, ...body });
  if (!r.ok) return false;
  if (r.data.people && t.kind === "thread") patchPeople(t.id, r.data.people);
  if (r.data.people && t.kind === "agent") patchAgent(t.id, r.data.people);
  done?.();
  if (role && !was && saidAsked(r.data, ROLE_WORDS[role])) return true;
  const undo = left ? undefined : { label: "Undo", run: () => void share(t, user, was, { was: role, done }) };
  toast(!role ? `@${user} removed.` : was ? `@${user} is now ${aRole(role)}.` : `@${user} added as ${ROLE_WORDS[role]}.`, undo);
  return true;
}

// Someone, or an agent of yours, as the role menu names them.
export const whoIs = (user: string, u?: Person | null, pending = false): Who => ({ id: user, name: u?.display_name || calledBy(user), call: calledBy(user), sub: u?.display_name ? `@${user}` : "", face: (size) => <PersonAvatar who={user} size={pending ? `${size} av--pending` : size} letter={user[0]?.toUpperCase()} /> });
export const agentIs = (a: { id: string; name?: string | null; machine?: string | null }): Who => ({ id: a.id, name: a.name || "Agent", call: a.name || "Agent", sub: (many() && a.machine) || "", face: (size) => <Avatar agent={a.id} size={size} /> });

export interface SharingProps extends Shared {
  // What you may do with it, and whoever made it.
  may: May | null;
  owner: string | null | undefined;
  people: OnIt[];
  // Who's asked onto it and hasn't answered, as another agentbook says of its own; for one of yours, that's asked here.
  asked?: OnIt[];
  // The agents on it (none said: not loaded yet, when yours may go on it), the most one of yours may do there (null: none
  // of yours goes on it), and where they're sent to, for one that's on another agentbook.
  agents?: AgentOnRow[];
  most?: Role | null;
  agentsAt?: string;
  // Who sees it through something it's in: each with what, and nothing to change here.
  through?: Thread["through"];
  // No one new on it (an archived group).
  closed?: boolean;
  // What a role there opens of yours, as it stands when one is picked.
  opens?: () => Omit<Opens, "shows">;
  // The roles there are, when not all of its kind's; and for someone on another agentbook, when they can have fewer.
  roles?: Role[];
  rolesAway?: Role[];
  // Threads that leave with someone, or with an agent, by name: a group's.
  leaving?: (x: { user?: string; agent?: string }) => string[];
  // Taking yourself off it.
  leave?: () => void;
  // Told once someone is on it or off it, for a screen that keeps its own copy.
  onChange?: () => unknown;
  // In a panel rather than a card of its own; and the panel's name and its X.
  small?: boolean;
  head?: string;
  onClose?: () => void;
  // What else its Share has, under who's on it.
  foot?: ReactNode;
}

// Another thing's starts afresh.
export const Sharing = (p: SharingProps) => <SharingOf key={`${p.home || ""}${p.kind}:${p.id}`} {...p} />;

function SharingOf({ kind, id, home, pick, head = "Shared with", roles: some, rolesAway, onClose, may, owner, people, asked = [], agents, most = null, agentsAt, through = [], closed = false, opens, leaving, leave, onChange, small = false, foot }: SharingProps) {
  const me = useApp((s) => s.me?.username);
  const everyone = useApp((s) => s.people);
  const yours = useApp((s) => s.data?.agents);
  // Yours, so those you invited can be on it: it goes to them as they accept.
  const own = owner === me && !home;
  const asking = useApp((s) => (own ? s.data?.invited : null));
  const inviteTo = (user: string) => asking?.find((i) => i.user === user);
  const pending = usePending(own && !pick ? kind : null, id).filter((p) => p.invited && !people.some((x) => x.user === p.user && !x.fixed));
  const owns = atLeast(may, "own") && !closed;
  const { waiting: invited, away, cancel } = useAsked(owns && kind !== "thread" && kind !== "agent" && !home ? kind : null, id);
  // Someone who just said yes is on it already, while the invites are asked for again.
  const waiting = invited.filter((p) => !people.some((x) => x.user === p.username && !x.fixed));
  // What the server last answered here, until the thing's own copy comes again.
  const [now, setNow] = useState<{ of: AgentOnRow[] | undefined; rows: AgentOnRow[] } | null>(null);
  useEffect(() => {
    if (!everyone) loadPeople();
  }, [everyone]);

  const it: Shared = { kind, id, home, pick };
  const roles = some || rolesFor(kind);
  const rolesOf = (user: string) => (rolesAway && (isAddress(user) || personOf(user)?.elsewhere) ? rolesAway : roles);
  const size = small ? "av--sm" : "";
  const bots = (now && now.of === agents ? now.rows : agents) || [];
  // Until the agents on it have come, nobody can be added: Add would offer the ones that are on it already, and adding one
  // would look like it brought the rest.
  const loading = !!most && !agents && !now;
  // Your threads on it show to whoever can change a page or a doc; on anything else, to anyone on it.
  const sure = (call: string, was: Role | null) => (role: Role) => (opens ? roleOpens(call, role, was, { shows: kind === "page" || kind === "note" ? "edit" : "view", ...opens() }) : "");
  const give = (user: string, role: Role, was: Role | null, acct?: string) => void share(it, user, role, { was, done: onChange, acct, invited: !!inviteTo(user) });

  const sendAgent = async (body: { agent: string; role?: Role; remove?: boolean }) => {
    const r = await post<{ agents?: AgentOnRow[] }>(`${agentsAt || `/api/${kind}s/${enc(id)}`}/agents`, body);
    if (!r.ok) return false;
    if (r.data.agents) setNow({ of: agents, rows: r.data.agents });
    onChange?.();
    return true;
  };
  const giveAgent = async (a: { id: string; name?: string | null }, role: Role | null, was: Role | null, left = false) => {
    if (!(await sendAgent({ agent: a.id, ...(role ? { role } : { remove: true }) }))) return;
    const name = a.name || "Agent";
    const undo = left || (!role && "mine" in a && !a.mine) ? undefined : { label: "Undo", run: () => void giveAgent(a, was, role) };
    toast(!role ? `${name} removed.` : was ? `${name} is now ${aRole(role)}.` : `${name} added as ${ROLE_WORDS[role]}.`, undo);
  };
  // What leaves with someone, or with an agent: their threads in a group, and the agents they put on it.
  const loses = (call: string, who: { user?: string; agent?: string }) => {
    const ts = leaving?.(who) || [];
    const theirs = who.user ? bots.filter((a) => a.owner === who.user) : [];
    return [ts.length ? `${ts.length === 1 ? "A thread leaves" : `${ts.length} threads leave`} with ${call}: ${ts.slice(0, 4).join(", ")}${ts.length > 4 ? `, and ${ts.length - 4} more` : ""}.` : "", theirs.length ? `${theirs.every((a) => a.name) ? listText(theirs.map((a) => a.name!)) : plural(theirs.length, "agent")} ${theirs.length === 1 ? "leaves" : "leave"} with ${call}.` : ""].filter(Boolean).join(" ");
  };

  const row = (key: string, face: ReactNode, name: ReactNode, says: ReactNode, end: ReactNode) => (
    <div className="ctb" key={key} data-on={key}>
      {face}
      <div>
        {name}
        {says ? <p className="muted">{says}</p> : null}
      </div>
      {end}
    </div>
  );
  const badge = (role: Role, made = false) => <span className={`role${made ? " role--owner" : ""}`}>{ROLE_WORDS[role]}</span>;
  // Someone you invited who gets it once they accept: `at`, when you did. Taking them off leaves your invite as it is.
  const invitedRow = (user: string, role: Role, at: string) => {
    const who = whoIs(user, personOf(user), true);
    return row(
      user,
      who.face(size),
      isAddress(user) ? (
        <b>{user}</b>
      ) : (
        <a href={personHref(user)}>
          <b>{who.name}</b>
        </a>
      ),
      askedSays({ at }),
      <RolePick who={who} roles={rolesOf(user)} on={role} sure={sure(who.call, role)} onGive={(r) => give(user, r, role)} off={{ run: () => void share(it, user, null, { was: role, done: onChange, invited: true }) }} />,
    );
  };
  // `pending`: asked onto it, and not on it until they say yes.
  const personRow = (p: OnIt, pending = false) => {
    const invite = pick && inviteTo(p.user);
    if (invite) return invitedRow(p.user, p.role, invite.at);
    const who = whoIs(p.user, p.stranger ? null : personOf(p.user), pending);
    if (p.you ?? p.user === me)
      return row(
        p.user,
        <YouAvatar size={size} />,
        <b>You</b>,
        p.says,
        <>
          {badge(p.role)}
          {leave && !p.fixed ? (
            <button className="btn btn--sm btn--line" type="button" onClick={leave}>
              Leave
            </button>
          ) : null}
        </>,
      );
    const from = away.has(p.user) ? FROM_THERE[kind]?.[p.role] : null;
    const gone = loses(who.call, { user: p.user });
    return row(
      p.stranger && p.acct ? p.acct : p.user,
      who.face(size),
      p.stranger ? (
        <b>@{p.user}</b>
      ) : (
        <a href={personHref(p.user)}>
          <b>{who.name}</b>
        </a>
      ),
      pending ? "Pending" : p.says || [who.sub, from].filter(Boolean).join(" · "),
      owns && !(p.fixed && p.least === roles.at(-1)) ? (
        <RolePick who={who} roles={rolesOf(p.user)} on={p.role} least={p.least} sure={sure(who.call, p.role)} onGive={(r) => give(p.user, r, p.fixed ? null : p.role, p.acct)} off={p.fixed ? undefined : { ...(pending ? { word: "Cancel invite" } : {}), loses: gone, run: () => void share(it, p.user, null, { was: p.role, left: !!gone, done: onChange, acct: p.acct }) }} />
      ) : (
        badge(p.role)
      ),
    );
  };
  const agentRow = (a: AgentOnRow) => {
    const who = agentIs(a);
    const role = a.role || "edit";
    const can = !closed && !a.from && (a.mine ? !!most : owns);
    const gone = loses(who.call, { agent: a.id });
    return row(
      a.id,
      <Avatar agent={a.name ? a.id : null} size={size} />,
      a.name ? (
        <a href={agentHref(a.id)}>
          <b>{a.name}</b>
        </a>
      ) : (
        <b>Agent</b>
      ),
      a.from ? (
        <>
          Through <a href={noteHref(a.from)}>{noteById(a.from)?.title || "Untitled"}</a>
        </>
      ) : a.mine ? (
        who.sub
      ) : a.owner ? (
        <a href={personHref(a.owner)}>@{a.owner}</a>
      ) : null,
      can ? <RolePick who={who} roles={roles} on={role} most={a.mine ? most || "view" : undefined} onGive={(r) => void giveAgent(a, r, role)} off={{ loses: gone, run: () => void giveAgent(a, null, role, !!gone) }} /> : badge(role),
    );
  };

  const on = new Set([me, owner, ...[...people, ...asked].filter((p) => !p.fixed && !p.stranger).map((p) => p.user), ...waiting.map((p) => p.username), ...pending.map((p) => p.user)]);
  const contacts = owns ? contactsOf(everyone) : [];
  const freePeople = contacts.filter((u) => !on.has(u.username));
  const freeInvited = owns ? (asking || []).map((i) => i.user).filter((u) => !on.has(u) && !contacts.some((c) => c.username === u)) : [];
  const freeAgents = most && !closed && kind !== "thread" && kind !== "agent" ? sortAgents((yours || []).filter((a) => a.mine !== false && !inactiveAgent(a) && !bots.some((x) => x.id === a.id && !x.from))) : [];
  const n = people.length + bots.length + waiting.length + asked.length + pending.length;
  return (
    <section className={`sharing${small ? " sharing--sm" : ""}`} aria-label={head}>
      <h3 className="sharing-h">
        {head} {n && !loading ? <span className="muted">{n}</span> : null}
        {onClose ? (
          <button className="icon-btn" type="button" aria-label="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        ) : null}
      </h3>
      {owner ? row(owner, owner === me ? <YouAvatar size={size} /> : <PersonAvatar who={owner} size={size} letter={owner[0]?.toUpperCase()} />, owner === me ? <b>You</b> : <a href={personHref(owner)}><b>{personOf(owner)?.display_name || `@${owner}`}</b></a>, owner === me || !personOf(owner)?.display_name ? null : `@${owner}`, badge("own", true)) : null}
      {people.map((p) => personRow(p))}
      {asked.map((p) => personRow(p, true))}
      {waiting.map((p) => {
        const who = whoIs(p.username!, personOf(p.username!), true);
        const role = p.role || "edit";
        return row(p.username!, who.face(size), <a href={personHref(p.username!)}><b>{who.name}</b></a>, askedSays(p), <RolePick who={who} roles={rolesAway || roles} on={role} sure={sure(who.call, role)} onGive={(r) => give(p.username!, r, role)} off={{ word: "Cancel invite", run: () => void cancel(p) }} />);
      })}
      {pending.map((p) => invitedRow(p.user, p.role, p.at))}
      {bots.map(agentRow)}
      {through.filter((t) => !people.some((p) => p.user === t.user)).map((t) => row(t.user, whoIs(t.user).face(size), <a href={personHref(t.user)}><b>{personOf(t.user)?.display_name || `@${t.user}`}</b></a>, <ThroughWords by={t.by} more={t.more} />, null))}
      {loading ? (
        <p className="muted" role="status">
          Loading…
        </p>
      ) : owns || freeAgents.length ? (
        <AddTo size={size} roles={roles} rolesOf={rolesOf} people={freePeople} invited={freeInvited} agents={freeAgents} lonely={owns && !!everyone && !contacts.length && !asking?.length ? me || "" : ""} most={most} sure={(call) => sure(call, null)} onPerson={(u, r) => give(u, r, null)} onAgent={(a, r) => void giveAgent(a, r, null)} />
      ) : null}
      {foot}
    </section>
  );
}

// Add: your contacts, those you `invited` and your agents who aren't on it, in one menu; then, in the same one, the role of
// whoever you pick. With no contacts yet and nobody invited (`lonely`: your username), the way to your Contacts, where you
// add one.
function AddTo({ size, roles, rolesOf, people, invited, agents, lonely, most, sure, onPerson, onAgent }: { size: string; roles: Role[]; rolesOf: (user: string) => Role[]; people: Person[]; invited: string[]; agents: AgentRow[]; lonely: string; most: Role | null; sure: (call: string) => (role: Role) => string; onPerson: (user: string, role: Role) => void; onAgent: (a: AgentRow, role: Role) => void }) {
  const { open, setOpen, close, btn, pop } = usePickMenu<HTMLButtonElement>({ keepFocus: true, start: true });
  const [pick, setPick] = useState<{ user: string } | { agent: AgentRow } | null>(null);
  const [find, setFind] = useState("");
  useEffect(() => {
    if (!open) setPick(null), setFind("");
  }, [open]);
  // Its first row, or its find box where a keyboard is already there.
  useEffect(() => {
    if (!open || pick) return;
    const q = window.matchMedia("(hover: hover)").matches ? pop.current?.querySelector<HTMLElement>("input") : null;
    (q || pop.current?.querySelector<HTMLElement>(".fb-row"))?.focus({ preventScroll: true });
  }, [open, pick, pop]);
  if (!people.length && !invited.length && !agents.length && !lonely) return null;
  const done = () => {
    close();
    btn.current?.focus({ preventScroll: true });
  };
  const words = find.trim().toLowerCase();
  const has = (...xs: (string | null | undefined)[]) => !words || xs.some((x) => x?.toLowerCase().includes(words));
  const them = people.filter((u) => has(u.display_name, `@${u.username}`));
  const asked = invited.filter((u) => has(calledBy(u), personOf(u).display_name));
  const bots = agents.filter((a) => has(a.name, a.machine));
  const line = (key: string, who: Who, run: () => void) => (
    <button className="fb-row" type="button" role="menuitem" key={key} data-add={key} onClick={run}>
      {who.face("av--xs")}
      <span className="fb-nm">{who.name}</span>
      {who.sub ? <span className="fb-n">{who.sub}</span> : null}
    </button>
  );
  return (
    <div className="ctb ctb--new">
      <button ref={btn} className="ctb-add" type="button" aria-haspopup="menu" aria-expanded={open} onMouseDown={(e) => open && e.stopPropagation()} onClick={() => setOpen(!open)}>
        <span className={`av ${size}`}>
          <Icon name="plus" />
        </span>
        Add
      </button>
      {open ? (
        <Pop popRef={pop} label="Add" onClose={done}>
          {pick ? (
            "user" in pick ? (
              <RoleMenu who={whoIs(pick.user, personOf(pick.user))} roles={rolesOf(pick.user)} on={null} sure={sure(calledBy(pick.user))} onBack={() => setPick(null)} onGive={(r) => (done(), onPerson(pick.user, r))} />
            ) : (
              <RoleMenu who={agentIs(pick.agent)} roles={roles} on={null} most={most || "view"} onBack={() => setPick(null)} onGive={(r) => (done(), onAgent(pick.agent, r))} />
            )
          ) : (
            <>
              {people.length + invited.length + agents.length > 8 ? (
                <div className="fb-find">
                  <Icon name="search" />
                  <input placeholder="Find" aria-label="Find" autoComplete="off" spellCheck={false} value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === "Enter" && pop.current?.querySelector<HTMLElement>(".fb-row")?.click()} />
                </div>
              ) : null}
              <div className="fb-list">
                {them.length || lonely ? <div className="pk-div">People</div> : null}
                {them.map((u) => line(u.username, whoIs(u.username, u), () => setPick({ user: u.username })))}
                {lonely ? (
                  <a className="fb-row" role="menuitem" href={personHref(lonely)}>
                    <Icon name="plus" />
                    <span className="fb-nm">Add contact</span>
                  </a>
                ) : null}
                {asked.length ? <div className="pk-div">Invited</div> : null}
                {asked.map((u) => line(u, whoIs(u, personOf(u), true), () => setPick({ user: u })))}
                {bots.length ? <div className="pk-div">Agents</div> : null}
                {bots.map((a) => line(a.id, agentIs(a), () => setPick({ agent: a })))}
                {words && !them.length && !asked.length && !bots.length ? <p className="fb-none">No one called that.</p> : null}
              </div>
            </>
          )}
        </Pop>
      ) : null}
    </div>
  );
}

// On the thing's own head, what you may do with it when that isn't changing it: "Commenter", or "Viewer".
export function RoleWord({ of }: { of: { mine?: boolean; can_edit?: boolean; can_comment?: boolean } }) {
  if (of.mine !== false || of.can_edit !== false) return null;
  return <span className="role">{ROLE_WORDS[of.can_comment ? "comment" : "view"]}</span>;
}
