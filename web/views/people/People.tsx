// People (#/people): a feed of everything the people you follow share with you: from their agentbooks, their threads,
// pages, tasks, groups and notes as their doors sent them, read only (q/feed with people=1: server/api/people-things.ts's
// theirFeed); and threads of others on this page that reach your feed. Nothing of yours. The most recently active
// first; "N new" over it as more comes in. On the right (on a phone, a strip of faces over it), whom you follow, each a
// link to their profile, and the way to your Contacts. Your own agents are the sidebar's Agents and your profile's
// Agents tab, not here.
import { useRef } from "react";
import { useChrome } from "../../lib/chrome.ts";
import { FEED_N, showFresh, useFeedList } from "../../lib/feed.ts";
import { useLoad, usePref } from "../../lib/hooks.ts";
import { personHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import type { ContactsList } from "../../lib/types.ts";
import { PersonAvatar } from "../../components/Avatar.tsx";
import { Icon } from "../../components/Icon.tsx";
import { NoMatch } from "../../components/ScopeBar.tsx";
import { Shell } from "../../components/Shell.tsx";
import { FeedCards } from "../../components/ThreadCard.tsx";

// The filters, in this order, each once something of theirs is in it: their threads going now, then each kind.
const STATES: [string, string][] = [
  ["all", "Everything"],
  ["working", "Working"],
  ["needs", "Needs them"],
  ["threads", "Threads"],
  ["pages", "Pages"],
  ["tasks", "Tasks"],
  ["groups", "Groups"],
  ["notes", "Notes"],
];
const peopleAsk = (filter: string, q: string) => {
  const p = new URLSearchParams({ people: "1", sort: "activity" });
  if (filter !== "all") p.set("filter", filter);
  if (q) p.set("q", q);
  return p.toString();
};

type Contact = ContactsList["contacts"][number];
// Their door didn't answer the last time yours tried: what's here is what it sent before.
const offline = (c: Contact) => {
  const r = c.remote as { reach?: { ok: boolean } | null } | null | undefined;
  return !!r?.reach && !r.reach.ok;
};

// Whom you follow, on the right: a row each, to their profile; your other contacts are counted, on Contacts.
function Following({ contacts, me }: { contacts: Contact[] | null; me: string }) {
  if (!contacts) return null;
  const on = contacts.filter((c) => c.following);
  const rest = contacts.length - on.length;
  return (
    <section className="card rail-card people-rail" aria-label="Following">
      <h3 className="rail-h">
        Following
        <a href={personHref(me, "contacts")}>{contacts.length ? "Contacts" : "Add a contact"}</a>
      </h3>
      {on.length ? (
        <ul className="people-following">
          {on.map((c) => (
            <li key={c.user}>
              <a className="act-row" href={personHref(c.user)}>
                <PersonAvatar who={c.user} letter={(c.display_name || c.user)[0]?.toUpperCase()} />
                <span>
                  <b>{c.display_name || c.user}</b>
                  <small>
                    @{c.user}
                    {offline(c) ? " · their agentbook is off" : ""}
                  </small>
                </span>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted people-rail-none">{contacts.length ? "Nobody yet." : "No contacts yet."}</p>
      )}
      {on.length && rest ? <p className="muted people-rail-foot">{rest === 1 ? "1 contact you don't follow" : `${rest} contacts you don't follow`}</p> : null}
    </section>
  );
}

// Whom you follow, on a phone, where the rail is a drawer: their faces in a row, each to their profile.
function FollowingStrip({ contacts }: { contacts: Contact[] | null }) {
  const on = (contacts || []).filter((c) => c.following);
  if (!on.length) return null;
  return (
    <nav className="people-strip" aria-label="Following">
      {on.map((c) => (
        <a key={c.user} href={personHref(c.user)} title={`@${c.user}`}>
          <PersonAvatar who={c.user} letter={(c.display_name || c.user)[0]?.toUpperCase()} />
          <span>{(c.display_name || c.user).split(" ")[0]}</span>
        </a>
      ))}
    </nav>
  );
}

// Nothing to show: why, and what to do about it.
function Empty({ contacts, filter, me }: { contacts: Contact[] | null; filter: string; me: string }) {
  const q = useChrome((c) => c.q);
  if (q) return <NoMatch />;
  const contactsHref = personHref(me, "contacts");
  if (contacts && !contacts.length)
    return (
      <section className="card empty-card">
        <h2>No contacts yet</h2>
        <p>The threads, pages, tasks, groups and notes people you follow share with you show here, from their own agentbooks.</p>
        <p className="muted">
          Send someone your invite link from <a href={contactsHref}>Contacts</a> on your profile. Once they say yes, you follow them, and what they share comes in here.
        </p>
      </section>
    );
  if (contacts && !contacts.some((c) => c.following))
    return (
      <section className="card empty-card">
        <h2>You don't follow anyone</h2>
        <p>
          Follow a contact on <a href={contactsHref}>Contacts</a> and what they share with you shows here.
        </p>
      </section>
    );
  if (filter !== "all")
    return (
      <section className="card empty-card">
        <p>Nothing {(STATES.find(([k]) => k === filter)?.[1] || filter).toLowerCase()} from the people you follow right now.</p>
      </section>
    );
  return (
    <section className="card empty-card">
      <p>Nothing from the people you follow yet. What they share with you shows here as they share it.</p>
    </section>
  );
}

export function People() {
  const me = useApp((s) => s.me?.username || "");
  const q = useChrome((c) => c.q);
  const [kept, setKept] = usePref("peopleFilter", "all");
  const filter = STATES.some(([k]) => k === kept) ? kept : "all";
  const ask = peopleAsk(filter, q);
  const nAt = useRef<{ ask: string; n: number } | null>(null);
  if (nAt.current?.ask !== ask) nAt.current = { ask, n: FEED_N };
  const F = useFeedList(ask, nAt.current.n);
  // Your contacts as the bell hears of them, a new one or a yes, on the page already open.
  const heard = useApp((s) => (s.data?.added || []).filter((x) => x.kind === "contact-ask" || x.kind === "contact").map((x) => `${x.kind}:${x.id}:${x.at}`).join("|"));
  const contacts = useLoad<ContactsList>(me ? "/api/contacts" : null, heard).data?.contacts ?? null;
  const following = contacts?.filter((c) => c.following).length ?? 0;
  const states = F?.counts?.states || {};
  // A filter shows once something's in it, and the one picked always.
  const pills = STATES.filter(([k]) => k === "all" || k === filter || (states[k] || 0) > 0);
  const any = !!F && F.list.some((k) => F.records[k]);
  return (
    <Shell className="shell feed-shell people-shell" right={<Following contacts={contacts} me={me} />}>
      <div className="page-head people-head">
        <h1 className="page-h">People</h1>
        {contacts ? <span className="page-sub">{following === 1 ? "What the person you follow shares with you" : following ? `What the ${following} people you follow share with you` : "What people you follow share with you"}</span> : null}
      </div>
      <FollowingStrip contacts={contacts} />
      <div className="posts">
        {pills.length > 1 || F?.fresh.length ? (
          <div className="nl-pills people-pills">
            {pills.length > 1
              ? pills.map(([k, label]) => (
                  <button key={k} type="button" className={filter === k ? "is-on" : ""} onClick={() => setKept(k)}>
                    {label}
                    {k !== "all" ? <span className="n">{states[k] || 0}</span> : null}
                  </button>
                ))
              : null}
            {F?.fresh.length ? (
              <button className="feed-new" type="button" onClick={() => showFresh(nAt.current?.n)}>
                <Icon name="up" />
                {F.fresh.length} new
              </button>
            ) : null}
          </div>
        ) : null}
        {F && !any ? <Empty contacts={contacts} filter={filter} me={me} /> : <FeedCards feed={F} />}
      </div>
    </Shell>
  );
}
