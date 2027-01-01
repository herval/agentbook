// Your Workspaces, Agents and Machines tabs group each by machine, and Routines is one list; other profiles show their
// shared agents.
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { agentName, postOwner, presence, sortAgents, threadName, workspaces } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { useChrome } from "../../lib/chrome.ts";
import { ago, agoText, pageStyle, plural } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { agentHref, pageHref, personHref, pipelinesHref, replaceHash, setupHref, threadHref, useRoute } from "../../lib/route.ts";
import { found, haystack } from "../../lib/search.ts";
import { allRows, getApp, setApp, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { ConnectedApps, ContactsList, Passkeys, Person, PersonView, Sees, TheirThings as TheirThingsView, Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar, ThingFace } from "../../components/Avatar.tsx";
import { StatusChip } from "../../components/Chips.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Loading } from "../../components/Loading.tsx";
import { PersonNow } from "../../components/agents/AgentNow.tsx";
import { AgentGroups } from "../../components/agents/AgentList.tsx";
import { YourAvatarPicker } from "../../components/agents/AvatarPicker.tsx";
import type { AgentRow } from "../../components/agents/types.ts";
import { agentsOf, busyFirst, day, isMe, KINDS, machinesOf } from "../../components/agents/words.ts";
import { byName, inFilter, shelf } from "../../components/pages/pages.ts";
import type { PageRec } from "../../components/pages/pages.ts";
import { ContactsBox, PersonContactActs } from "../../components/people/Contacts.tsx";
import { InvisibleSwitch } from "../../components/people/Invisible.tsx";
import { AccountBox } from "../../components/people/Machines.tsx";
import { MachineAgents, MachineWorkspaces } from "../../components/people/MachineAgents.tsx";
import { RoutinesTab } from "../../components/routines/parts.tsx";
import { MachineDetails } from "../../components/people/MachinesTab.tsx";
import { SettingsCards, SettingsNav } from "../../components/people/Settings.tsx";
import { Pipelines } from "../../components/pipelines/Pipelines.tsx";
import { ConnectorsPanel } from "../tasks/Connectors.tsx";
import { StatsPanel } from "../../components/people/Stats.tsx";
import { VaultPanel } from "../../components/people/Vault.tsx";
import { SeesTab, seesCount } from "../../components/people/Sees.tsx";
import { TheirTab, TheirThing } from "../../components/people/TheirThings.tsx";
import { Hl, searchTerms } from "../../components/post/util.tsx";

const enc = encodeURIComponent;
const PERSON_TABS: [string, string][] = [
  ["about", "About"],
  ["threads", "Threads"],
  ["agents", "Agents"],
  ["pages", "Dashboards & pages"],
];
// On a contact's: what they see of yours (Sees.tsx).
const SEES_TAB: [string, string] = ["sees", "Shared by you"];
// Only on your own profile: workspaces, agents, routines, pipelines, machines and contacts.
const MY_TABS: [string, string][] = [
  ["about", "About"],
  ["threads", "Threads"],
  ["workspaces", "Workspaces"],
  ["agents", "Agents"],
  ["flows", "Flows"],
  ["machines", "Machines"],
  ["contacts", "Contacts"],
];
const PERSON_FILTERS: [string, string][] = [
  ["all", "All"],
  ["working", "Running"],
  ["needs", "Needs you"],
  ["done", "Idle"],
];

// Words in bold, one after another: "<b>a</b>, <b>b</b>", or with `and`, as listText says them: "<b>a</b>, <b>b</b>
// and <b>c</b>".
const Bolds = ({ list, and = false }: { list: string[]; and?: boolean }) => (
  <>
    {list.map((x, i) => (
      <Fragment key={x}>
        {i ? (and && i === list.length - 1 ? " and " : ", ") : ""}
        <b>{x}</b>
      </Fragment>
    ))}
  </>
);

// Your name and line are edited where they show. The form keeps what you type while the rest updates.
function ProfileEdit({ u, handle, done }: { u: Person; handle: ReactNode; done: () => void }) {
  const name = useRef<HTMLInputElement>(null);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const r = await post<{ user: Person }>("/api/me", Object.fromEntries(new FormData(e.currentTarget)));
    if (!r.ok) return;
    const s = getApp();
    setApp({ me: r.data.user, ...(s.people ? { people: s.people.map((x) => (x.id === r.data.user.id ? r.data.user : x)) } : {}) });
    toast("Saved.");
    done();
  };
  return (
    <form className="prof-edit" id="profile-edit" onSubmit={submit}>
      <input ref={name} name="display_name" defaultValue={u.display_name} maxLength={60} aria-label="Your name" autoComplete="name" autoFocus />
      {handle}
      <textarea name="bio" rows={2} maxLength={500} aria-label="About you" placeholder="A line about you, for everyone here" defaultValue={u.bio} />
      <small>Everyone signed in here sees your name and this line.</small>
    </form>
  );
}


export function PersonPage() {
  const route = useRoute();
  const id = route.id;
  const s = useApp();
  const me = isMe(id, s);
  useEffect(() => {
    if (me && route.tab === "agents" && (route.old || route.open === "machine")) location.replace(setupHref(id, route.open, route.machine));
  }, [me, id, route.old, route.tab, route.open, route.machine]);
  useEffect(() => {
    if (me && route.tab === "pipelines" && route.old) replaceHash(pipelinesHref({ workspace: route.workspace, machine: route.machine, ...route.pipeline }));
  }, [me, route]);
  const yours = s.me?.role === "admin";
  const q = useChrome((c) => c.q);
  const [editing, setEditing] = useState(false);
  const [filter, setFilter] = useState("all");
  const [showAll, setShowAll] = useState(false);
  // Recheck after the theme's font loads or the phone rotates. A normal swipe
  // changes no sizes, so the tab strip stays where the reader stopped.
  const tabs = useCallback((nav: HTMLElement | null) => {
    if (!nav) return;
    const showActive = () => {
      const a = nav.querySelector<HTMLElement>("a.is-on");
      if (!a || nav.scrollWidth <= nav.clientWidth) return;
      const link = a.getBoundingClientRect(), strip = nav.getBoundingClientRect();
      if (link.left < strip.left || link.right > strip.right) nav.scrollLeft += link.left - strip.left + (link.width - strip.width) / 2;
    };
    const sizes = new ResizeObserver(showActive);
    sizes.observe(nav);
    const watchLinks = () => {
      for (const link of nav.children) sizes.observe(link);
    };
    watchLinks();
    // A contact's Shared by you comes once their profile has loaded.
    const links = new MutationObserver(watchLinks);
    links.observe(nav, { childList: true });
    return () => {
      sizes.disconnect();
      links.disconnect();
    };
  }, [id, route.tab]);
  // Your Contacts box takes a new ask, or a yes to yours, as the bell hears it, on the page already open.
  const heard = (s.data?.added || []).filter((x) => x.kind === "contact-ask" || x.kind === "contact").map((x) => `${x.kind}:${x.id}:${x.by}:${x.at}`).join("|");
  const person = useLoad<PersonView>(`/api/people/${enc(id)}`, heard);
  // Someone elsewhere: what their agentbook sent you (TheirThings.tsx), in place of what this page has of theirs.
  const remote = !me && !!person.data?.remote;
  const things = useLoad<TheirThingsView>(remote ? `/api/people/${enc(id)}/things` : null, heard);
  // What they see of yours; asked again as one of your threads starts or stops showing to them.
  const contact = !me && !!person.data?.contact?.contact;
  const showing = contact ? allRows(s).filter((x) => x.mine !== false && (x.people?.some((y) => y.user === id) || x.through?.some((y) => y.user === id))).length : 0;
  const sees = useLoad<Sees>(contact ? `/api/people/${enc(id)}/sees` : null, showing);
  const keys = useLoad<Passkeys>(me ? "/api/passkeys" : null, heard);
  const apps = useLoad<ConnectedApps>(me && route.tab === "settings" ? "/api/connected-apps" : null);
  const contacts = useLoad<ContactsList>(me ? "/api/contacts" : null, heard);
  // An invite accepted on the relay's page while their agentbook is off is nothing the bell hears of: asked for while
  // you look at one that's waiting, and as you come back to the page.
  const inviting = me && route.tab === "contacts" && !!contacts.data?.emails?.some((e) => !e.accepted);
  const again = contacts.reload;
  useEffect(() => {
    if (!inviting) return;
    const ask = () => void (document.visibilityState === "visible" && again());
    const t = setInterval(ask, 15e3);
    document.addEventListener("visibilitychange", ask);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [inviting, again]);
  const reload = () => Promise.all([person.reload(), keys.reload(), contacts.reload(), things.reload(), sees.reload()]);
  const p = person.data ? { ...person.data, id } : person.missing ? { id, missing: true } : null;

  const u: Person | undefined = me ? s.me : p?.user || s.people?.find((x) => x.username === id);
  if (!u)
    return p?.missing ? (
      <div className="shell-msg">
        <p>No one called {id} here.</p>
        <a className="btn" href="#/people">
          People
        </a>
      </div>
    ) : (
      <Loading />
    );

  const tab = me ? (["pages", "sees"].includes(route.tab) ? "threads" : route.tab) : route.tab === "sees" && person.data && !contact ? "threads" : ["settings", "contacts", "workspaces", "routines", "pipelines", "machines"].includes(route.tab) ? "threads" : route.tab;
  const agents = sortAgents(agentsOf(id, s)) as AgentRow[];
  // A person's threads: yours, or the ones someone else shares with you.
  const threads = allRows(s).filter((x) => (me ? x.mine !== false : x.mine === false && postOwner(x) === id) && !shelf(x));
  const pages = (s.data?.pages || []).filter((x) => !x.archived && (me ? x.mine : !x.mine && x.owner === id)) as unknown as PageRec[];
  const href = (k: string) => personHref(id, k === "threads" ? "" : k);
  const first = u.display_name.split(" ")[0];

  const handle = (
    <p className="handle">
      <span>@{u.username}</span>
      {p?.remote && p.remote.handle !== u.username ? <span>Goes by @{p.remote.handle}</span> : null}
      {p?.remote ? <span>On their own agentbook</span> : <span>Joined {day(u.created)}</span>}
      {u.deleted ? <span>Account deleted</span> : u.disabled ? <span>Account disabled</span> : null}
    </p>
  );
  const editNow = me && editing;
  const name = editNow ? (
    <ProfileEdit u={u} handle={handle} done={() => (setEditing(false), reload())} />
  ) : (
    <>
      <h1>{u.display_name}</h1>
      {handle}
      {u.bio ? (
        <p className="bio">{u.bio}</p>
      ) : me ? (
        <button className="bio-add" type="button" onClick={() => setEditing(true)}>
          Add a line about you
        </button>
      ) : null}
      <div className="prof-now">
        <PersonNow username={id} />
      </div>
    </>
  );
  const acts = !me ? (
    p?.contact && !u.deleted ? (
      <div className="prof-acts">
        <PersonContactActs u={u} c={p.contact} reload={reload} />
      </div>
    ) : null
  ) : editNow ? (
    <div className="prof-acts">
      <button className="btn" type="button" onClick={() => setEditing(false)}>
        Cancel
      </button>
      <button className="btn btn--dark" type="submit" form="profile-edit">
        Save
      </button>
    </div>
  ) : (
    <div className="prof-acts">
      <InvisibleSwitch />
      <button className="btn btn--line" type="button" onClick={() => setEditing(true)}>
        <Icon name="pencil" />
        Edit profile
      </button>
    </div>
  );
  const routines = (s.data?.routines || []).filter((r) => !r.archived);
  const waiting = me ? routines.filter((r) => r.waiting).length : 0;
  const counts: Record<string, number> = remote
    ? { threads: things.data?.threads.length || 0, agents: things.data?.agents.length || 0, pages: (things.data?.pages.length || 0) + (things.data?.notes.length || 0) }
    : { threads: threads.length, agents: agents.length, pages: pages.length, contacts: contacts.data?.contacts?.length || 0, routines: me ? routines.length : 0, workspaces: me ? workspaces().length : 0, machines: me ? (p?.devices || (s.data?.machines || []).filter((m) => m.mine)).length : 0 };
  const asking = me ? (contacts.data?.asks || []).filter((a) => !a.yours).length : 0;
  // A routine waiting for your OK says so on its tab, as it did on the sidebar's Routines, and so does an ask to be
  // your contact.
  const n = (k: string) =>
    k === "about" || k === "pipelines" || (k === "sees" && !sees.data) ? null : k === "sees" ? (
      <span className="n">{seesCount(sees.data!.counts)}</span>
    ) : k === "routines" && waiting ? (
      <span className="n badge" title={`${plural(waiting, "routine")} waiting for your OK`}>
        {waiting}
      </span>
    ) : k === "contacts" && asking ? (
      <span className="n badge" title={`${plural(asking, "invite")} to answer`}>
        {asking}
      </span>
    ) : (
      <span className="n">{counts[k]}</span>
    );
  const top = (
    <section className="profile-top person-top">
      <div className="profile-in">
        <div className="prof-head">
          {me ? <YourAvatarPicker /> : <PersonAvatar who={u} size="av--hero" />}
          <div className="prof-name">{name}</div>
          {acts}
        </div>
        <nav className="tabs" aria-label="Profile" ref={tabs}>
          {(me ? MY_TABS : contact ? [...PERSON_TABS, SEES_TAB] : PERSON_TABS).map(([k, label]) => (
            <a key={k} className={tab === k ? "is-on" : ""} href={k === "flows" ? "#/flows" : href(k)}>
              {label}
              {k !== "flows" && n(k)}
            </a>
          ))}
          {me && (
            <a className={`tab-end ${tab === "settings" ? "is-on" : ""}`} href={href("settings")}>
              <Icon name="gear" />
              Settings
            </a>
          )}
        </nav>
      </div>
    </section>
  );

  if (tab === "sees")
    return (
      <>
        {top}
        <div className="prof-body person-top" data-tab="sees">
          <div className="prof-col" />
          <div className="prof-col">
            <SeesTab who={u} sees={sees.data} offline={!!p?.remote?.reach && !p.remote.reach.ok} reload={sees.reload} />
          </div>
        </div>
      </>
    );

  // Someone elsewhere: theirs as their agentbook sent it, read only.
  if (remote)
    return (
      <>
        {top}
        <div className="prof-body person-top" data-tab={route.thing ? "threads" : tab}>
          <div className="prof-col" />
          <div className="prof-col">{route.thing && things.data ? <TheirThing who={u} id={route.thing} things={things.data} /> : <TheirTab who={u} tab={tab} things={things.data} reload={reload} />}</div>
        </div>
      </>
    );

  // Each tab is one column of what it shows (agentbook.css), but Settings, its menu beside it.
  if (tab === "settings") {
    const panel = route.sub === "connectors" ? <ConnectorsPanel /> : route.sub === "vault" ? <VaultPanel /> : route.sub === "stats" ? <StatsPanel /> : null;
    const ready = !!panel || (!!person.data && (!me || ((keys.data || keys.error) && (apps.data || apps.error))));
    return (
      <>
        {top}
        <div className="prof-body prof-body--settings person-top">
          <div className="prof-col">{(ready || route.sub) && <SettingsNav username={id} sub={route.sub} keys={keys.data} apps={apps.data} />}</div>
          <div className="prof-col">
            {panel || (ready ? <SettingsCards keys={keys.data} apps={apps} reload={reload} /> : <p className="muted">Loading…</p>)}
          </div>
        </div>
      </>
    );
  }

  // The About tab: who they are, in facts, their agents, each opening its profile.
  const repos = [...new Set(threads.map((x) => x.repo).filter(Boolean))];
  const where = machinesOf(agents);
  const idle = threads.filter((x) => ["done", "idle"].includes(x.effective) && !x.finished).length;
  const done = threads.filter((x) => x.finished).length;
  const about =
    tab !== "about" ? null : (
      <>
        <div>
          <section className="card box">
            <h3>About</h3>
            <ul className="facts">
              <li>
                <Icon name="bot" />
                <span>
                  {agents.length ? (
                    <>
                      {me ? "Runs" : "Shares"} <b>{plural(agents.length, "agent")}</b>
                      {where.length > 0 && (
                        <>
                          {" "}
                          on <Bolds list={where} and />
                        </>
                      )}
                    </>
                  ) : me ? (
                    "No agents yet"
                  ) : (
                    "Shares no agents"
                  )}
                </span>
              </li>
              {repos.length > 0 && (
                <li>
                  <Icon name="folder" />
                  <span>
                    Works in <Bolds list={repos.slice(0, 4)} />
                    {repos.length > 4 ? ` and ${repos.length - 4} more` : ""}
                  </span>
                </li>
              )}
              {threads.length > 0 && (
                <li>
                  <Icon name="steps" />
                  <span>
                    {me ? "" : "Shares "}
                    <b>{plural(threads.length, "thread")}</b>, {idle} idle{done ? `, ${done} done` : ""}
                  </span>
                </li>
              )}
              {pages.length > 0 && (
                <li>
                  <Icon name="page" />
                  <span>
                    {me ? "Keeps" : "Shares"} <b>{plural(pages.length, "page")}</b>
                  </span>
                </li>
              )}
              <li>
                <Icon name="clock" />
                <span>Joined {day(u.created)}</span>
              </li>
            </ul>
          </section>
        </div>
        <div>
          {agents.length > 0 && (
            <section className="card box">
              <h3>
                Agents
                {agents.length > 5 && <a href={href("agents")}>See all</a>}
              </h3>
              <ul className="act-list">
                {agents.slice(0, 5).map((a) => (
                  <li key={a.id}>
                    <a className="act-row" href={agentHref(a.id)}>
                      <Avatar agent={a.id} size="av--sm" on={presence(a)} />
                      <span>
                        <b>{agentName(a.id)}</b>
                        <small>{KINDS[a.kind] || a.kind}</small>
                      </span>
                      {a.offline ? (
                        <span className="chip chip--off">Offline</span>
                      ) : a.working ? (
                        <span className="chip chip--live" title={`${plural(a.working, "thread")} running`}>
                          <i className="pulse" />
                          {a.working}
                        </span>
                      ) : null}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <div>{!me && yours && p?.user ? <AccountBox p={p} reload={reload} /> : null}</div>
      </>
    );

  let main: ReactNode = null;
  if (tab === "contacts") main = !u.deleted ? <ContactsBox contacts={contacts.data?.contacts ? contacts.data : null} connection={p?.connection} reload={reload} /> : null;
  else if (tab === "workspaces" && me) {
    const sorted = [...agents].sort(busyFirst);
    main = <MachineWorkspaces agents={sorted} person={p && !p.missing ? p : null} />;
  } else if (tab === "routines" && me) {
    main = <RoutinesTab />;
  } else if (tab === "pipelines" && me) {
    main = <Pipelines />;
  } else if (tab === "machines" && me) {
    const sorted = [...agents].sort(busyFirst);
    main = <MachineDetails agents={sorted} person={p && !p.missing ? p : null} reload={reload} />;
  } else if (tab === "agents") {
    const sorted = [...agents].sort(busyFirst);
    main = me ? <MachineAgents agents={sorted} person={p && !p.missing ? p : null} /> : (
      <section className="card box">
        <h3>Agents</h3>
        {me || agents.length ? (
          <AgentGroups key={id} agents={sorted} manage={me} profile />
        ) : <p className="list-empty">No agents shared with you yet.</p>}
      </section>
    );
  } else if (tab === "pages")
    main = (
      <section className="card box">
        <h3>Dashboards &amp; pages</h3>
        {pages.length ? (
          <ul className="act-list">
            {pages.map((pg) => (
              <li key={pg.id}>
                <a className="act-row" href={pageHref(pg)} style={pageStyle(pg)}>
                  <ThingFace kind="page" of={pg} className="pg-ico" />
                  <span>
                    <b>{pg.title}</b>
                    <small>
                      v{pg.version}, changed {agoText(pg.updated)} by {byName(pg, pg.last?.by)}
                    </small>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="list-empty">
            {me ? (
              <>
                No dashboards or pages yet. <a href="#/artifacts">Open Artifacts</a>
              </>
            ) : (
              `${first} hasn't shared a dashboard or page yet.`
            )}
          </p>
        )}
      </section>
    );
  else if (tab !== "about") {
    // Their threads, one list, the one worked on last first. The search narrows it, as it does an agent's.
    const filters = PERSON_FILTERS.filter(([k]) => me || k !== "needs");
    const f = filters.some(([k]) => k === filter) ? filter : "all";
    // (A row has its title, its name, its project and its branch, not its messages.)
    const terms = searchTerms(q, s);
    const matched = threads.filter((x) => !q || terms.every((t) => found(haystack([x.title, threadName(x), x.repo, x.branch].filter(Boolean).join(" ")), t)));
    const shown = matched.filter((x) => inFilter(x, f)).sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
    const max = showAll ? Infinity : 40;
    const row = (x: Thread) => (
      <li key={x.id}>
        <a className="act-row" href={threadHref(x.id)}>
          <Avatar agent={x.agent} size="av--sm" on={x.effective === "working" ? "active" : false} />
          <span>
            <b>
              <Hl text={x.title || threadName(x)} />
            </b>
            <small>
              {agentName(x.agent)}
              {x.repo ? ` · ${x.repo}` : ""}
            </small>
          </span>
          <StatusChip thread={x} />
          <time>{ago(x.updated)}</time>
        </a>
      </li>
    );
    const empty = !threads.length ? (me ? "No threads yet. Start one from the feed." : `${first} hasn't shared a thread with you.`) : q ? "Nothing here matches your search." : "None here.";
    main = (
      <section className="card box">
        <div className="list-h">
          <h3>Threads</h3>
          {threads.length > 0 &&
            filters.map(([k, label]) => (
              <a
                key={k}
                className={`pill ${f === k ? "is-on" : ""}`}
                href={href("threads")}
                onClick={(e) => {
                  e.preventDefault();
                  setFilter(f === k ? "all" : k);
                  setShowAll(false);
                }}
              >
                {label} {matched.filter((x) => inFilter(x, k)).length}
              </a>
            ))}
        </div>
        {shown.length ? <ul className="act-list">{shown.slice(0, max).map(row)}</ul> : <p className="list-empty">{empty}</p>}
        {shown.length > max && (
          <button className="btn btn--sm act-more" type="button" onClick={() => setShowAll(true)}>
            Show all {shown.length}
          </button>
        )}
      </section>
    );
  }

  return (
    <>
      {top}
      <div className="prof-body person-top" data-tab={tab}>
        <div className="prof-col">{about}</div>
        <div className="prof-col">{main}</div>
      </div>
    </>
  );
}
