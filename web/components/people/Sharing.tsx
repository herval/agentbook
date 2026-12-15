// Who's on something of yours, the same everywhere: a group's Members, a page's (a dashboard's, an artifact's)
// Contributors, a task's and a note's Share, a thread's About. Its owner, then the people on it (× takes one off),
// the invites still open to people on other agentbooks (Cancel), and Invite, by @username or a contact's chip. When
// inviting someone would show them private threads of yours, or the notes inside a note, it says which first. Who else
// sees it is its corner's to say (Visibility.tsx's VisCorner), as everywhere.
import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import { personHref } from "../../lib/route.ts";
import { loadPeople } from "../../lib/session.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { Thread } from "../../lib/types.ts";
import { PersonAvatar, YouAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { contactsOf, putPerson } from "../Visibility.tsx";
import { saidAsked, useAsked } from "./AskedElsewhere.tsx";

export type ShareKind = "group" | "page" | "task" | "note" | "thread";
// What's shared: its kind, its id, and its name, as what's said of it names it.
export interface Shared {
  kind: ShareKind;
  id: string;
  name: string;
}
// Someone on it: since when, a line of what they did in it (`says`), and `fixed` when it isn't here they come off (on a
// note through the one it's in).
export interface OnIt {
  user: string;
  at?: string;
  says?: ReactNode;
  fixed?: boolean;
}
// Yours that someone new on it would see from then on, by name: your private threads on it, the notes inside it.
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

// Someone put on it, or taken off it (`remove`), said with Undo: except someone out of a group, whose threads left
// with them. Someone on another agentbook is asked, not on it yet. Whether it went (post says why not).
export async function share(t: Shared, user: string, remove = false, done?: () => void): Promise<boolean> {
  if (t.kind === "thread") return !!(await putPerson(t.id, user, remove));
  const r = await post<{ user?: string; asked?: boolean }>(ROUTES[t.kind](encodeURIComponent(t.id)), { user, ...(remove ? { remove: true } : {}) });
  if (!r.ok) return false;
  done?.();
  const undo = { label: "Undo", run: () => void share(t, user, !remove, done) };
  if (remove) toast(`@${user} is ${t.kind === "group" ? "out of" : "off"} ${t.name}.`, t.kind === "group" ? undefined : undo);
  else if (!saidAsked(r.data, t.name)) toast(`@${user} is ${t.kind === "group" ? "in" : "on"} ${t.name} now.`, undo);
  return true;
}

const some = (names: string[]) => `${names.slice(0, 4).join(", ")}${names.length > 4 ? "…" : ""}`;
// What someone new on it would see of yours, in words; nothing when there's nothing to say first.
function willSeeText(user: string, kind: ShareKind, { threads = [], notes = [] }: WillSee): string {
  const parts = [
    threads.length ? `${threads.length === 1 ? "your thread" : `${threads.length} of your threads`} ${kind === "group" ? "in" : "on"} it, with ${threads.length === 1 ? "its" : "their"} steps and changes: ${some(threads)}` : "",
    notes.length ? `${notes.length === 1 ? "the note" : `the ${notes.length} notes`} inside it: ${some(notes)}` : "",
  ].filter(Boolean);
  return parts.length ? `@${user} will see ${parts.join("; and ")}.` : "";
}

export interface SharingProps extends Shared {
  // Its heading: what the people on it are called ("Members", "Contributors", "People").
  title: string;
  mine: boolean;
  people: OnIt[];
  // Its owner's row, with a line of what they did in it; none where what's around it says whose it is.
  owner?: { user: string | null | undefined; says?: ReactNode } | null;
  // What being on it lets someone do, when there's a word for it ("Can edit").
  role?: string;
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

function SharingOf({ kind, id, name, title, mine, people, owner = null, role = "", closed = false, willSee, offTip = "", leave, onChange, small = false }: SharingProps) {
  const me = useApp((s) => s.me?.username);
  const everyone = useApp((s) => s.people);
  const [typed, setTyped] = useState("");
  const [ask, setAsk] = useState<{ user: string; text: string } | null>(null);
  const { waiting, cancel } = useAsked(mine && kind !== "thread" ? kind : null, id);
  const inviting = mine && !closed;
  useEffect(() => {
    if (inviting && !everyone) loadPeople();
  }, [inviting, everyone]);
  const it: Shared = { kind, id, name };

  const invite = async (who: string, sure = false) => {
    const user = who.trim().replace(/^@/, "");
    if (!user) return;
    const text = sure || !willSee ? "" : willSeeText(user, kind, willSee());
    if (text) return setAsk({ user, text });
    setAsk(null);
    if (await share(it, user, false, onChange)) setTyped("");
  };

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
  const personRow = (p: OnIt) =>
    row(
      p.user,
      <>
        {p.at ? `Joined ${agoText(p.at)}` : null}
        {p.at && p.says ? " · " : null}
        {p.says}
      </>,
      role ? <span className="role">{role}</span> : null,
      closed ? null : mine && !p.fixed ? (
        <button className="icon-btn" type="button" aria-label={`Take @${p.user} ${kind === "group" ? "out" : "off it"}`} title={`Take @${p.user} ${kind === "group" ? "out" : "off it"}${offTip ? `: ${offTip}` : ""}`} onClick={() => void share(it, p.user, true, onChange)}>
          <Icon name="x" />
        </button>
      ) : !mine && leave && p.user === me ? (
        <button className="btn btn--sm btn--line" type="button" title={leave.tip} onClick={leave.run}>
          Leave
        </button>
      ) : null,
    );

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
      {people.map(personRow)}
      {waiting.length ? (
        <div className="sharing-open">
          <p className="ver-h">Open invites</p>
          {waiting.map((p) => (
            <p key={p.username} className="asked-row">
              <a href={personHref(p.username!)}>@{p.username}</a>
              <span className="muted"> {agoText(p.at)}</span>
              <button className="btn btn--sm btn--line" type="button" onClick={() => void cancel(p)}>
                Cancel
              </button>
            </p>
          ))}
        </div>
      ) : null}
      {!inviting ? null : ask ? (
        <div className="sharing-ask" role="alertdialog" aria-label={`Invite @${ask.user}`}>
          <p>{ask.text}</p>
          <span className="gate-btns">
            <button className="btn btn--dark btn--sm" type="button" onClick={() => void invite(ask.user, true)}>
              Invite @{ask.user}
            </button>
            <button className="btn btn--line btn--sm" type="button" onClick={() => setAsk(null)}>
              Cancel
            </button>
          </span>
        </div>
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
            <button className="btn btn--sm" type="submit">
              Invite
            </button>
          </form>
          {shown.length ? (
            <div className="sharing-sugg">
              {shown.map((u) => (
                <button key={u.username} className="chip chip--add" type="button" title={`Invite @${u.username}`} onClick={() => void invite(u.username)}>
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

// The people you put on a thread of yours: each sees it while it's private, with its steps and changes. Whose it is,
// what's around it says.
export const ThreadPeople = ({ s }: { s: Pick<Thread, "id" | "people"> & { title?: string } }) => <Sharing kind="thread" id={s.id} name="it" title="People" mine people={s.people || []} offTip="it stops showing to them while it's private" small />;
