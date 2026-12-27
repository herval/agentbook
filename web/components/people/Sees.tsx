// What a contact sees of yours (server/api/sees.ts), on their profile: each thing they're on, with the threads of yours
// that shows them, then the agents whose new threads start with them, then the threads they're on themselves. Each is taken
// back where it's let: off the group, page, task or doc, off the agent, or off the thread.
import { useState, type ReactNode } from "react";
import { threadLabelled } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { ago, listText, plural } from "../../lib/format.ts";
import { agentHref, groupHref, machineHref, noteHref, pageHref, personHref, taskHref, theirThingHref, threadHref } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import type { Role } from "../../../plugin/shared/roles.ts";
import type { Person, SeenThread, Sees, SeesCounts, Share, Through } from "../../lib/types.ts";
import { Avatar, ThingFace } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { RolePick } from "./RolePick.tsx";
import { rolesFor, share, whoIs, type ShareKind } from "./Sharing.tsx";

// "28 threads, 1 artifact and 1 group".
export const seesWords = (n: SeesCounts): string => listText((["threads", "artifacts", "groups", "tasks", "agents"] as const).filter((k) => n[k]).map((k) => plural(n[k]!, k.slice(0, -1))));
export const seesCount = (n: SeesCounts): number => Object.values(n).reduce((a, b) => a + (b || 0), 0);
// The same in a contact's row of the Contacts box, to the list.
export const SeesLink = ({ user, counts }: { user: string; counts: SeesCounts | undefined }) =>
  counts ? (
    <a className="fl-sees" href={personHref(user, "sees")}>
      Sees {seesWords(counts) || "only your profile"}
    </a>
  ) : null;

// Where who's on something is changed: its people, or the thing itself.
const placeOf = ({ kind, id, name, whose }: Share): string => (whose ? theirThingHref(whose, id) : kind === "group" ? groupHref(id, "members") : kind === "page" ? pageHref(id, "contributors") : kind === "task" ? taskHref(id) : kind === "note" ? noteHref(id) : kind === "machine" ? machineHref(name) : threadHref(id));
// On a thread's People: what lets someone see the thread besides being on it.
export const ThroughWords = ({ by, more = 0 }: { by: Through["by"]; more?: number }) => (
  <>
    Through{" "}
    {by.map((x, i) => (
      <span key={`${x.whose || ""}${x.kind}:${x.id}`}>
        {i ? (i === by.length - 1 ? " and " : ", ") : ""}
        <a href={placeOf(x)}>{x.name}</a>
      </span>
    ))}
    {more ? `, with ${plural(more, "more person", "more people")} there` : null}
  </>
);

const SHOWN = 5;
function Rows({ list, children }: { list: ReactNode[]; children?: ReactNode }) {
  const [all, setAll] = useState(false);
  if (!list.length && !children) return null;
  return (
    <>
      <ul className="act-list">
        {children}
        {all ? list : list.slice(0, SHOWN)}
      </ul>
      {list.length > SHOWN && !all ? (
        <button className="btn btn--sm act-more" type="button" onClick={() => setAll(true)}>
          Show all {list.length}
        </button>
      ) : null}
    </>
  );
}
// What they see since less than a week ago.
const New = ({ of }: { of: { new?: boolean } }) => (of.new ? <span className="chip chip--done">New</span> : null);
function ThreadLine({ t, act }: { t: SeenThread; act?: ReactNode }) {
  const says = [threadLabelled(t), t.files ? plural(t.files, "changed file") : null].filter(Boolean).join(" · ");
  return (
    <li className="sees-row">
      <a className="act-row" href={threadHref(t.id)}>
        {t.agent ? <Avatar agent={t.agent} size="av--sm" /> : <span className="pg-ico"><Icon name="comment" /></span>}
        <span>
          <b>{t.title || "A thread"}</b>
          {says ? <small>{says}</small> : null}
        </span>
        <New of={t} />
        <time>{ago(t.updated)}</time>
      </a>
      {act}
    </li>
  );
}

const KIND_ICON = { group: "group", page: "page", task: "tasks", note: "note", machine: "laptop" } as const;
const Face = ({ kind, of }: { kind: string; of: { id: string; emoji?: string | null; page_kind?: string | null } }) =>
  kind === "group" || kind === "page" || kind === "note" ? <ThingFace kind={kind} of={{ id: of.id, emoji: of.emoji, kind: of.page_kind || undefined }} className="pg-ico" /> : <span className="pg-ico"><Icon name={kind === "agent" ? "bot" : kind === "thread" ? "comment" : KIND_ICON[kind as "task" | "machine"]} /></span>;

// One of yours they see by being on something else, opening where it is.
type Yours = { kind: string; id: string; title: string; emoji?: string | null; page_kind?: string | null };
const openHref = ({ kind, id }: Yours): string => (kind === "page" ? pageHref(id) : kind === "note" ? noteHref(id) : kind === "task" ? taskHref(id) : threadHref(id));
export const YoursLine = ({ x, children }: { x: Yours; children?: ReactNode }) => (
  <li>
    <a className="act-row" href={openHref(x)}>
      <Face kind={x.kind} of={x} />
      <span>
        <b>{x.title || "A doc"}</b>
      </span>
      {children}
    </a>
  </li>
);

// A thread of yours out of someone else's group or task.
function TakeOut({ x, t, reload }: { x: Sees["on"][number]; t: SeenThread; reload: () => unknown }) {
  const out = async () => {
    const r = await post(`/api/people/${encodeURIComponent(x.whose!)}/spaces/${x.kind}/${encodeURIComponent(x.id)}/threads`, { post: t.id, remove: true });
    if (!r.ok) return;
    toast(`"${t.title || "A thread"}" is out of ${x.name}.`);
    reload();
  };
  return (
    <button className="icon-btn" type="button" aria-label={`Take out of ${x.name}`} title={`Take out of ${x.name}`} onClick={() => void out()}>
      <Icon name="x" />
    </button>
  );
}
// Their role on one of yours, and the menu that takes them off it or lets them do less. More is given on the thing itself,
// which says what of yours that would open (Sharing.tsx).
const Their = ({ who, role, of, done }: { who: Person; role: Role; of: { kind: ShareKind; id: string }; done: () => unknown }) => (
  <RolePick who={whoIs(who.username, who)} roles={rolesFor(of.kind)} most={role} on={role} onGive={(to) => void share(of, who.username, to, { was: role, done })} off={{ run: () => void share(of, who.username, null, { was: role, done }) }} />
);
// Something they're on, and what of yours that shows them.
function OnOf({ who, x, reload }: { who: Person; x: Sees["on"][number]; reload: () => unknown }) {
  const it = { kind: x.kind as ShareKind, id: x.id };
  const role = x.role || "edit";
  return (
    <section className="card box sees-on" data-sees={x.whose ? `${x.whose}/${x.kind}:${x.id}` : `${x.kind}:${x.id}`}>
      <div className="sees-h">
        <Face kind={x.kind} of={x} />
        <h3>
          <a href={placeOf(x)}>{x.name}</a>
          {x.threads.length ? <small>{[x.whose ? `@${x.whose}'s ${x.kind}` : "", plural(x.threads.length, "thread")].filter(Boolean).join(" · ")}</small> : null}
        </h3>
        <New of={x} />
        {x.archived ? <span className="chip">Archived</span> : null}
        {x.on ? <Their who={who} role={role} of={it} done={reload} /> : null}
      </div>
      <Rows list={x.threads.map((t) => <ThreadLine key={t.id} t={t} act={x.whose ? <TakeOut x={x} t={t} reload={reload} /> : null} />)}>
        {x.inside?.map((d) => (
          <YoursLine key={`${d.kind}:${d.id}`} x={d}>
            <New of={d} />
          </YoursLine>
        ))}
      </Rows>
    </section>
  );
}

export function SeesTab({ who, sees, offline, reload }: { who: Person; sees: Sees | null; offline: boolean; reload: () => unknown }) {
  if (!sees) return <p className="muted">Loading…</p>;
  const none = !sees.on.length && !sees.threads.length && !sees.agents.length;
  return (
    <div className="sees">
      {offline ? <p className="their-asof">@{who.username}'s agentbook is offline. What you remove stays there until @{who.username} is back online.</p> : null}
      {none ? (
        <section className="card box">
          <p className="list-empty">Nothing shared with @{who.username} yet.</p>
        </section>
      ) : null}
      {sees.on.map((x) => (
        <OnOf key={`${x.whose || ""}${x.kind}:${x.id}`} who={who} x={x} reload={reload} />
      ))}
      {sees.agents.length ? (
        <section className="card box" data-sees="agents">
          <div className="sees-h">
            <span className="pg-ico">
              <Icon name="bot" />
            </span>
            <h3>
              Agents <small>{sees.agents.length}</small>
            </h3>
          </div>
          <Rows
            list={sees.agents.map((a) => (
              <li className="sees-row" key={a.id}>
                <a className="act-row" href={agentHref(a.id)}>
                  <Avatar agent={a.id} size="av--sm" />
                  <span>
                    <b>{a.name}</b>
                  </span>
                  <New of={a} />
                </a>
                <Their who={who} role={a.role || "comment"} of={{ kind: "agent", id: a.id }} done={reload} />
              </li>
            ))}
          />
        </section>
      ) : null}
      {sees.threads.length ? (
        <section className="card box" data-sees="threads">
          <div className="sees-h">
            <span className="pg-ico">
              <Icon name="comment" />
            </span>
            <h3>
              Threads <small>{sees.threads.length}</small>
            </h3>
          </div>
          <Rows
            list={sees.threads.map((t) => (
              <ThreadLine
                key={t.id}
                t={t}
                act={<Their who={who} role={t.role || "comment"} of={{ kind: "thread", id: t.id }} done={reload} />}
              />
            ))}
          />
        </section>
      ) : null}
    </div>
  );
}
