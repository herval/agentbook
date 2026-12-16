// Who's on something of yours, the same everywhere: a group's Members, a page's (a dashboard's, an artifact's)
// People, a task's and a doc's Share, a thread's About. Its owner, then the people on it (× takes one off),
// the invites still open to people on other agentbooks (Cancel), and Invite, by @username or a contact's chip. When
// inviting someone would show them private threads of yours, or the docs inside a doc, it says which first. Who else
// sees it is its corner's to say (Visibility.tsx's VisCorner), as everywhere.
//
// On a page and a doc each of them may do something (plugin/shared/roles.ts): view it, comment on it, or edit it. Its
// owner picks it, as they invite someone and on their row after; everyone else reads it there. Only those who can edit it
// see your private threads on it, so it says which when you let someone, and not before.
import { Fragment, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { ROLES, ROLE_HEAD, ROLE_VERB, ROLE_WORDS, atLeast } from "../../../plugin/shared/roles.ts";
import type { Role } from "../../../plugin/shared/roles.ts";
import { post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import { personHref } from "../../lib/route.ts";
import { loadPeople } from "../../lib/session.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { Thread } from "../../lib/types.ts";
import { PersonAvatar, YouAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../Icon.tsx";
import { PickMenu, contactsOf, putPerson, usePickMenu } from "../Visibility.tsx";
import { FROM_THERE, saidAsked, useAsked } from "./AskedElsewhere.tsx";
import { ThroughWords } from "./Sees.tsx";

export type ShareKind = "group" | "page" | "task" | "note" | "thread";
// What's shared: its kind, its id, and its name, as what's said of it names it.
export interface Shared {
  kind: ShareKind;
  id: string;
  name: string;
}
// Someone on it: since when, a line of what they did in it (`says`), and `fixed` when it isn't here they come off (on a
// doc through the one it's in). `role`: what they may do with it; `least`: what they may do by the doc it's in, whatever
// is picked here.
export interface OnIt {
  user: string;
  at?: string;
  says?: ReactNode;
  fixed?: boolean;
  role?: Role;
  least?: Role;
}
// Yours that someone new on it would see from then on, by name: your private threads on it, the docs inside it.
export interface WillSee {
  threads?: string[];
  notes?: string[];
}

const ROUTES: Record<Exclude<ShareKind, "thread">, (at: string) => string> = {
  group: (at) => `/api/groups/${at}/members`,
  page: (at) => `/api/pages/${at}/contributors`,
  task: (at) => `/api/tasks/${at}/people`,
  note: (at) => `/api/notes/${at}/people`,
};

// Only these have roles: what there's a view, a comment and a change of.
const hasRoles = (kind: ShareKind) => kind === "page" || kind === "note";

// What they'd do on it (`role`), and what they could before, when they were on it by an entry of their own (`was`).
interface As {
  role?: Role;
  was?: Role | null;
}
// Someone put on it, let do more or less with it, or taken off it (`remove`), said with Undo: except someone out of a
// group, whose threads left with them. Someone on another agentbook is asked, not on it yet. Whether it went (post says
// why not).
export async function share(t: Shared, user: string, remove = false, done?: () => void, { role, was = null }: As = {}): Promise<boolean> {
  if (t.kind === "thread") return !!(await putPerson(t.id, user, remove));
  const r = await post<{ user?: string; asked?: boolean; role?: Role }>(ROUTES[t.kind](encodeURIComponent(t.id)), { user, ...(remove ? { remove: true } : role ? { role } : {}) });
  if (!r.ok) return false;
  done?.();
  // Back as they were: off it, or on it with what they could do.
  const undo = { label: "Undo", run: () => void share(t, user, !remove && !was, done, { role: was || role, was: remove || !was ? null : role }) };
  if (remove) toast(`@${user} is ${t.kind === "group" ? "out of" : "off"} ${t.name}.`, t.kind === "group" ? undefined : undo);
  else if (saidAsked(r.data, role && role !== "edit" ? `${ROLE_VERB[role]} ${t.name}` : t.name)) return true;
  else if (role && (was || role !== "edit")) toast(`@${user} can ${ROLE_VERB[role]} ${t.name} now.`, undo);
  else toast(`@${user} is ${t.kind === "group" ? "in" : "on"} ${t.name} now.`, undo);
  return true;
}

const ROLE_ICON: Record<Role, IconName> = { view: "eye", comment: "comment", edit: "pencil" };
// What each lets them do with it, in the menu.
const ROLE_SAYS: Record<"page" | "note", Record<Role, string>> = {
  page: { view: "Sees the page", comment: "Sees the page and comments", edit: "Changes the page and sees your threads there" },
  note: { view: "Reads the doc", comment: "Comments and suggests changes", edit: "Writes in the doc and sees your threads there" },
};
// What someone may do with it, picked: a button that says it, and its menu. `who`: whose it is; without one, whoever is
// invited next's. `least`: the ones under it are theirs anyway. `most`: none over it, where letting them do more isn't said
// first (Sees.tsx).
export function RolePick({ kind, role, who = "", least, most = "edit", onPick }: { kind: "page" | "note"; role: Role; who?: string; least?: Role; most?: Role; onPick: (role: Role) => void }) {
  const { open, setOpen, close, btn, pop } = usePickMenu<HTMLButtonElement>();
  const back = () => {
    close();
    btn.current?.focus({ preventScroll: true });
  };
  return (
    <>
      <button
        ref={btn}
        className="btn btn--sm btn--line role-pick"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`What ${who ? `@${who}` : "they"} can do: ${ROLE_WORDS[role]}`}
        title={who ? `What @${who} can do` : "What they can do"}
        onMouseDown={(e) => open && e.stopPropagation()}
        onClick={() => setOpen(!open)}
      >
        {ROLE_WORDS[role]}
        <Icon name="down" className="caret" />
      </button>
      {open &&
        createPortal(
          <PickMenu
            popRef={pop}
            title={who ? `What @${who} can do` : "What they can do"}
            rows={ROLES.filter((r) => atLeast(most, r)).map((r) => ({ id: r, icon: ROLE_ICON[r], name: ROLE_WORDS[r], words: ROLE_SAYS[kind][r], off: !!least && !atLeast(r, least) }))}
            on={role}
            foot={least && least !== "view" ? `The doc it's in lets them ${least === "edit" ? "edit" : "comment on"} it already: change that there.` : "Their agents can do as much, and no more."}
            onPick={(r) => {
              back();
              if (r !== role) onPick(r);
            }}
            onClose={back}
          />,
          document.body,
        )}
    </>
  );
}

const some = (names: string[]) => `${names.slice(0, 4).join(", ")}${names.length > 4 ? "…" : ""}`;
// What someone new on it would see of yours, in words; nothing when there's nothing to say first.
function willSeeText(user: string, kind: ShareKind, { threads = [], notes = [] }: WillSee): string {
  const parts = [
    threads.length ? `${threads.length === 1 ? "your thread" : `${threads.length} of your threads`} ${kind === "group" ? "in" : "on"} it, with ${threads.length === 1 ? "its" : "their"} steps and changes: ${some(threads)}` : "",
    notes.length ? `${notes.length === 1 ? "the doc" : `the ${notes.length} docs`} inside it: ${some(notes)}` : "",
  ].filter(Boolean);
  return parts.length ? `@${user} will see ${parts.join("; and ")}.` : "";
}

export interface SharingProps extends Shared {
  // Its heading: what the people on it are called ("Members", "People").
  title: string;
  mine: boolean;
  people: OnIt[];
  // Its owner's row, with a line of what they did in it; none where what's around it says whose it is.
  owner?: { user: string | null | undefined; says?: ReactNode } | null;
  // No one new on it (an archived group).
  closed?: boolean;
  willSee?: () => WillSee;
  // What taking someone off does, for its ×.
  offTip?: string;
  // Taking yourself off it, on your own row.
  leave?: { tip: string; run: () => void };
  // Told once someone is on it or off it, for a screen that keeps its own copy.
  onChange?: () => void;
  // In a panel or a rail rather than a card of its own.
  small?: boolean;
}

// Another thing's starts afresh: nothing typed, nothing asked.
export const Sharing = (p: SharingProps) => <SharingOf key={`${p.kind}:${p.id}`} {...p} />;

function SharingOf({ kind, id, name, title, mine, people, owner = null, closed = false, willSee, offTip = "", leave, onChange, small = false }: SharingProps) {
  const me = useApp((s) => s.me?.username);
  const everyone = useApp((s) => s.people);
  const [typed, setTyped] = useState("");
  // What whoever is invited next may do: what Invite did before there were roles.
  const [role, setRole] = useState<Role>("edit");
  // What to say before it's done: someone to invite, or (`from`) someone on it to let edit it.
  const [ask, setAsk] = useState<{ user: string; text: string; from?: OnIt } | null>(null);
  const asking = useRef<HTMLDivElement>(null);
  const { waiting, away, cancel } = useAsked(mine && kind !== "thread" ? kind : null, id);
  const inviting = mine && !closed;
  useEffect(() => {
    if (inviting && !everyone) loadPeople();
  }, [inviting, everyone]);
  // Asked of whoever picked it, from the keyboard too.
  useEffect(() => {
    if (ask) asking.current?.focus({ preventScroll: true });
  }, [ask]);
  const it: Shared = { kind, id, name };
  const roles = hasRoles(kind) ? (kind as "page" | "note") : null;

  const invite = async (who: string, sure = false) => {
    const user = who.trim().replace(/^@/, "");
    if (!user) return;
    // Someone on it already: what they may do there, changed.
    const here = roles ? people.find((p) => p.user === user.toLowerCase()) : null;
    if (here) {
      setTyped("");
      return void ((here.role || "edit") === role ? toast(`@${here.user} is on ${name} already.`) : change(here, role));
    }
    // Your private threads on it show only to who can edit it; the docs inside it, to anyone on it.
    const see = sure || !willSee ? {} : willSee();
    const text = willSeeText(user, kind, roles && role !== "edit" ? { notes: see.notes } : see);
    if (text) return setAsk({ user, text });
    setAsk(null);
    if (await share(it, user, false, onChange, roles ? { role } : {})) setTyped("");
  };
  // Someone on it, let do more or less. By an entry of their own here, unless they're on it only through the doc it's in.
  const change = async (p: OnIt, to: Role, sure = false) => {
    const text = sure || to !== "edit" || !willSee ? "" : willSeeText(p.user, kind, { threads: willSee().threads });
    if (text) return setAsk({ user: p.user, text, from: p });
    setAsk(null);
    await share(it, p.user, false, onChange, { role: to, was: p.fixed ? null : p.role || "edit" });
  };
  const askBox = ask && (
    <div className="sharing-ask" role="alertdialog" aria-label={ask.from ? `Let @${ask.user} edit it` : `Invite @${ask.user}`} tabIndex={-1} ref={asking} onKeyDown={(e) => e.key === "Escape" && setAsk(null)}>
      <p>{ask.text}</p>
      <span className="gate-btns">
        <button className="btn btn--dark btn--sm" type="button" onClick={() => void (ask.from ? change(ask.from, "edit", true) : invite(ask.user, true))}>
          {ask.from ? `Let @${ask.user} edit` : `Invite @${ask.user}`}
        </button>
        <button className="btn btn--line btn--sm" type="button" onClick={() => setAsk(null)}>
          Cancel
        </button>
      </span>
    </div>
  );

  const size = small ? "av--sm" : "";
  const acts = !closed && (mine ? people.some((p) => !p.fixed) : !!leave && people.some((p) => p.user === me));
  const row = (user: string, says: ReactNode, chip: ReactNode, act: ReactNode) => (
    <div className="ctb" key={user}>
      {user === me ? <YouAvatar size={size} /> : <PersonAvatar who={user} size={size} letter={user[0]?.toUpperCase()} />}
      <div>
        {user === me ? (
          <b>You</b>
        ) : (
          <a href={personHref(user)}>
            <b>@{user}</b>
          </a>
        )}
        {says ? <p className="muted">{says}</p> : null}
      </div>
      {chip}
      {act || (acts ? <span className="icon-gap" /> : null)}
    </div>
  );
  const personRow = (p: OnIt) => {
    const says = [p.at ? `Joined ${agoText(p.at)}` : null, p.says, away.has(p.user) ? FROM_THERE[kind]?.[p.role || "edit"] : null].filter(Boolean);
    return row(
      p.user,
      says.length ? says.map((x, i) => <Fragment key={i}>{i ? " · " : null}{x}</Fragment>) : null,
      !roles ? null : mine && !closed && !(p.fixed && p.least === "edit") ? <RolePick kind={roles} who={p.user} role={p.role || "edit"} least={p.least} onPick={(to) => void change(p, to)} /> : <span className="role">{ROLE_WORDS[p.role || "edit"]}</span>,
      closed ? null : mine && !p.fixed ? (
        <button className="icon-btn" type="button" aria-label={`Take @${p.user} ${kind === "group" ? "out" : "off it"}`} title={`Take @${p.user} ${kind === "group" ? "out" : "off it"}${offTip ? `: ${offTip}` : ""}`} onClick={() => void share(it, p.user, true, onChange, roles ? { role: p.role || "edit" } : {})}>
          <Icon name="x" />
        </button>
      ) : !mine && leave && p.user === me ? (
        <button className="btn btn--sm btn--line" type="button" title={leave.tip} onClick={leave.run}>
          Leave
        </button>
      ) : null,
    );
  };

  // The contacts who could be on it: not on it, nor asked already; narrowed by what's typed.
  const on = new Set([me, owner?.user, ...people.map((p) => p.user), ...waiting.map((p) => p.username)]);
  const can = contactsOf(everyone).filter((u) => !on.has(u.username));
  const q = typed.trim().replace(/^@/, "").toLowerCase();
  const shown = can.filter((u) => !q || u.username.toLowerCase().includes(q) || (u.display_name || "").toLowerCase().includes(q)).slice(0, 6);
  const n = people.length + (owner ? 1 : 0);
  return (
    <section className={`sharing${small ? " sharing--sm" : ""}`} aria-label={title}>
      {n ? (
        <h3 className="sharing-h">
          {title} <span className="muted">{n}</span>
        </h3>
      ) : null}
      {owner ? row(owner.user || "?", owner.says, <span className="role role--owner">Owner</span>, null) : null}
      {people.map((p) => (
        <Fragment key={p.user}>
          {personRow(p)}
          {ask?.from?.user === p.user ? askBox : null}
        </Fragment>
      ))}
      {waiting.length ? (
        <div className="sharing-open">
          <p className="ver-h">Open invites</p>
          {waiting.map((p) => (
            <p key={p.username} className="asked-row">
              <a href={personHref(p.username!)}>@{p.username}</a>
              <span className="muted">
                {" "}
                {p.role ? `${ROLE_WORDS[p.role]} · ` : ""}
                {agoText(p.at)}
              </span>
              <button className="btn btn--sm btn--line" type="button" onClick={() => void cancel(p)}>
                Cancel
              </button>
            </p>
          ))}
        </div>
      ) : null}
      {!inviting ? null : ask && !ask.from ? (
        askBox
      ) : (
        <div className="sharing-new">
          <p className="ver-h">Invite</p>
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void invite(typed);
            }}
          >
            <input name="user" placeholder="@username" autoComplete="off" autoCapitalize="off" spellCheck={false} aria-label="Invite someone by their username" value={typed} onChange={(e) => setTyped(e.target.value)} />
            {roles ? <RolePick kind={roles} role={role} onPick={setRole} /> : null}
            <button className="btn btn--sm" type="submit">
              Invite
            </button>
          </form>
          {shown.length ? (
            <div className="sharing-sugg">
              {shown.map((u) => (
                <button key={u.username} className="chip chip--add" type="button" title={`Invite @${u.username}${roles ? ` to ${ROLE_VERB[role]} it` : ""}`} onClick={() => void invite(u.username)}>
                  <PersonAvatar who={u.username} size="av--xs" />@{u.username}
                </button>
              ))}
            </div>
          ) : everyone && !can.length ? (
            <p className="muted sharing-none">No contacts to invite.</p>
          ) : null}
        </div>
      )}
    </section>
  );
}

// On the thing's own head, what you may do with it when that isn't everything: "Can comment", or "View only".
export function RoleWord({ of }: { of: { mine?: boolean; can_edit?: boolean; can_comment?: boolean } }) {
  if (of.mine !== false || of.can_edit !== false) return null;
  const role = of.can_comment ? "comment" : "view";
  return (
    <span className="role" title={role === "comment" ? "You can comment on it, not change it" : "You can see it, not comment on it or change it"}>
      {ROLE_HEAD[role]}
    </span>
  );
}

// The people you put on a thread of yours: each sees it while it's private, with its steps and changes. Whose it is,
// what's around it says.
// Someone who sees the thread through what it's in is listed too, with what: they come off there, not here.
export function ThreadPeople({ s }: { s: Pick<Thread, "id" | "people" | "through"> & { title?: string } }) {
  const by = new Map((s.through || []).map((x) => [x.user, x.by]));
  const on = (s.people || []).map((p) => ({ ...p, says: by.has(p.user) ? <ThroughWords by={by.get(p.user)!} /> : null }));
  const others = (s.through || []).filter((x) => !on.some((p) => p.user === x.user)).map((x) => ({ user: x.user, fixed: true, says: <ThroughWords by={x.by} more={x.more} /> }));
  return <Sharing kind="thread" id={s.id} name="the thread" title="People" mine people={[...on, ...others]} small />;
}
