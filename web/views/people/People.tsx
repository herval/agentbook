// People (#/people): a feed of everything the people you follow share with you: from their agentbooks, their threads,
// pages, tasks, groups and notes as their agentbooks sent them, read only (q/feed with people=1:
// server/api/people-things.ts's theirFeed); and threads of others on this page that reach your feed. Nothing of yours.
// The most recently active first; as every feed shows (FeedStream.tsx), its Status menu having their threads by how
// they go, and each kind. Invite, on its head, asks someone to be your contact, as your Contacts does. On the right (on a
// phone, a strip of faces over it), whom you follow, each a link to their profile, whom you invited who hasn't accepted,
// and the way to your Contacts. Your own agents are the sidebar's Agents and your profile's Agents tab, not
// here.
import { useChrome } from "../../lib/chrome.ts";
import { useLoad } from "../../lib/hooks.ts";
import { personHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { agoText } from "../../lib/format.ts";
import type { ConnectionStatus, ContactsList, FeedList } from "../../lib/types.ts";
import { PersonAvatar } from "../../components/Avatar.tsx";
import { Icon } from "../../components/Icon.tsx";
import { AddBox, ConnectionNote, openAdd, useAdding } from "../../components/people/Contacts.tsx";
import { lensOf } from "../../components/bar/scope.ts";
import { FeedStream } from "../../components/FeedStream.tsx";
import { ClearAll, NoMatch } from "../../components/ScopeBar.tsx";
import { Shell } from "../../components/Shell.tsx";

type Contact = ContactsList["contacts"][number];
// Their agentbook didn't answer the last time yours tried: what's here is what it sent before.
const offline = (c: Contact) => {
  const r = c.remote as { reach?: { ok: boolean } | null } | null | undefined;
  return !!r?.reach && !r.reach.ok;
};

// Whom you follow, on the right: a row each, to their profile; your other contacts are counted, on Contacts. Then whom you
// invited who hasn't accepted, each on Contacts, where an invite is canceled.
function Following({ list, me }: { list: ContactsList | null; me: string }) {
  if (!list) return null;
  const { contacts } = list;
  const invited = [...list.asks.filter((a) => a.yours).map((a) => ({ who: a.user, name: a.display_name || a.user, at: a.at, accepted: false })), ...(list.emails || []).map((e) => ({ who: e.email, name: e.email, at: e.accepted || e.at, accepted: !!e.accepted }))].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const on = contacts.filter((c) => c.following);
  const rest = contacts.length - on.length;
  return (
    <section className="card rail-card people-rail" aria-label="Following">
      <h3 className="rail-h">
        Following
        <a href={personHref(me, "contacts")}>Contacts</a>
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
      {invited.length ? (
        <>
          <h3 className="rail-h people-invited">Invited</h3>
          <ul className="people-following">
            {invited.map((i) => (
              <li key={i.who}>
                <a className="act-row" href={personHref(me, "contacts")}>
                  <PersonAvatar who={i.who} size="av--sm av--pending" letter={i.name[0]?.toUpperCase()} />
                  <span>
                    <b>{i.name}</b>
                    {i.at ? <small>{i.accepted ? `Accepted ${agoText(i.at)}` : agoText(i.at)}</small> : null}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </>
      ) : null}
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

// What a status with nothing in it says; a kind says there's none of it.
const NONE: Record<string, string> = { working: "None of their threads is running.", needs: "None of their threads needs them.", idle: "None of their threads is idle.", done: "None of their threads is done." };

// Nothing to show: why, and what to do about it.
function Empty({ contacts, filter, me, feed }: { contacts: Contact[] | null; filter: string; me: string; feed: FeedList | null }) {
  const q = useChrome((c) => c.q);
  if (q) return <NoMatch />;
  const adding = useAdding();
  const contactsHref = personHref(me, "contacts");
  if (contacts && !contacts.length)
    return (
      <section className="card empty-card">
        <h2>No contacts yet</h2>
        {adding ? null : (
          <button className="btn btn--dark" type="button" onClick={() => openAdd(true)}>
            Invite
          </button>
        )}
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
        <p>
          {NONE[filter] || `No ${(lensOf("people", feed, filter).states().find(([k]) => k === filter)?.[1] || filter).toLowerCase()} from the people you follow yet.`} <ClearAll name="people" feed={feed} />
        </p>
      </section>
    );
  return (
    <section className="card empty-card">
      <p>Nothing from the people you follow yet. What they share with you shows here as they share it.</p>
    </section>
  );
}

// Asking someone to be your contact, open under the head: what's on your Contacts, or, where invites can't go from this
// page, where they go from.
function Invite({ list, reload }: { list: ContactsList | null; reload: () => unknown }) {
  const adding = useAdding();
  const connection = useLoad<{ connection: ConnectionStatus }>(adding ? "/api/contacts/connection" : null).data?.connection;
  if (!adding || !list) return null;
  return (
    <section className="card people-add" aria-label="Invite">
      {connection ? <ConnectionNote connection={connection} /> : null}
      <AddBox d={list} reload={reload} />
    </section>
  );
}

export function People() {
  const me = useApp((s) => s.me?.username || "");
  // Your contacts as the bell hears of them, a new one or a yes, on the page already open.
  const heard = useApp((s) => (s.data?.added || []).filter((x) => x.kind === "contact-ask" || x.kind === "contact").map((x) => `${x.kind}:${x.id}:${x.at}`).join("|"));
  // And whom you invited: one more, one who answered, one taken back.
  const invited = useApp((s) => (s.data?.invited || []).map((x) => x.user).join("|"));
  const { data, reload } = useLoad<ContactsList>(me ? "/api/contacts" : null, `${heard} ${invited}`);
  const list = data?.contacts ? data : null;
  const contacts = list?.contacts ?? null;
  const adding = useAdding();
  return (
    <Shell className="shell feed-shell people-shell" right={<Following list={list} me={me} />} wideRight>
      <div className="page-head people-head">
        <h1 className="page-h">People</h1>
        {contacts?.length && !adding ? (
          <button className="btn btn--line btn--sm people-invite" type="button" onClick={() => openAdd(true)}>
            <Icon name="plus" />
            Invite
          </button>
        ) : null}
      </div>
      <Invite list={list} reload={reload} />
      <FollowingStrip contacts={contacts} />
      <div className="posts">
        <FeedStream name="people" empty={(F, filter) => <Empty contacts={contacts} filter={filter} me={me} feed={F} />} />
      </div>
    </Shell>
  );
}
