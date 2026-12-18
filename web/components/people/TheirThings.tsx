// What someone on another agentbook published to you (server/api/people-things.ts), on their profile: their agents,
// threads (with their work: steps and diffs), pages and tasks, read only. Nothing here steers anything: no reply box,
// no Stop, no answers, no ▶ on their code. While their agentbook is off it's what came last, "as of" then. Their text is
// drawn as markdown with its pictures as links, so nothing loads from an address they picked.
// What you do here goes to their agentbook and waits for their page to take it (server/api/people-comments.ts,
// server/api/people-spaces.ts): a comment on a thread of theirs, yes or no to being in a group, task, page or note of
// theirs, and once in, a note, a comment or one of your threads.
import { useEffect, useState, type ReactNode } from "react";
import { typeOfFiles } from "../../../plugin/shared/artifact-type.ts";
import { post } from "../../lib/api.ts";
import { ago, agoText, plural } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { copyShareLink } from "../../lib/links.ts";
import { personHref, theirThingHref } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import { useApp } from "../../lib/store.ts";
import type { Person, Shown, TheirSpace, TheirThing, TheirThings as Things } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import { FollowMenu } from "../agents/FollowMenu.tsx";
import { Markdown } from "../Markdown.tsx";
import { WIDTH_COLS } from "../pages/pages.ts";
import { widgetColumns } from "../pages/grid.tsx";
import { TheirArtifactFrame } from "./their-frames.tsx";
import { TheirWidget, type TheirWidgetRow } from "./TheirWidget.tsx";
import { rangeLabel } from "../../../plugin/shared/dashboards.ts";
import { unpictured } from "../../lib/their-text.ts";
import { ChgSize, DiffView, PathParts } from "../thread/diff-view.tsx";
import { ThingFace } from "../Avatar.tsx";
import { TheirAgentAvatar } from "./TheirCard.tsx";
import { threadName } from "../../lib/agents.ts";
import { ROLE_WORDS, atLeast, roleOf } from "../../../plugin/shared/roles.ts";
import type { Role } from "../../../plugin/shared/roles.ts";
import type { AgentOnRow } from "../../../plugin/shared/api.ts";
import { Sharing } from "./Sharing.tsx";
import type { ShareKind } from "./Sharing.tsx";

const enc = encodeURIComponent;
// A picture in their text, as a link to it (`![a](u)` and `![a][r]` both).
const Text = ({ text, className = "md" }: { text: unknown; className?: string }) => <Markdown className={className} text={String(unpictured(text) || "")} />;

// How fresh it is: their agentbook answered last time, or "as of" when it last did.
function AsOf({ things }: { things: Things }) {
  const off = things.remote?.reach && !things.remote.reach.ok;
  return off ? <p className="their-asof">Their agentbook is off: this is what it sent {agoText(things.as_of)}.</p> : null;
}
// Whom a thing names that your page knows, each a link to that person (decision 4: a mention shares nothing).
function Names({ t }: { t: TheirThing }) {
  if (!t.mentions?.length) return null;
  return (
    <p className="their-names">
      Names{" "}
      {t.mentions.map((m, i) => (
        <span key={m.username}>
          {i ? ", " : ""}
          <a href={personHref(m.username)}>{m.you ? "you" : `@${m.username}`}</a>
        </span>
      ))}
    </p>
  );
}
// Someone in a group, note or task of theirs: you, @their username here, or the handle they go by.
const shownName = (x: Shown) => (x.you ? "you" : `@${x.username || x.handle || "someone"}`);

// One of their agents, and whether its threads are in your feed (yours alone to say: nobody asks or is told).
function AgentRowOf({ a, owner, reload }: { a: Things["agents"][number]; owner: string; reload: () => unknown }) {
  return (
    <li className="act-row their-agent">
      <TheirAgentAvatar owner={owner} agent={{ name: a.body.name, emoji: a.body.emoji, bird: a.body.bird }} />
      <span>
        <b>{a.body.name || "An agent"}</b>
        <small>
          {a.body.kind || "Agent"}
          {a.body.machine ? ` · on ${a.body.machine}` : ""}
          {a.body.working ? " · working" : ""}
        </small>
      </span>
      <FollowMenu id={a.ref} name={a.body.name || "It"} owner={owner} follow={a.follow} reload={reload} />
    </li>
  );
}

const agentNameIn = (things: Things, id: string | undefined) => things.agents.find((a) => a.id === id)?.body.name || null;

// Something to write and send to their agentbook: a comment, a note.
function SendBox({ to, body, label, placeholder, sent }: { to: string; body: (text: string) => Record<string, unknown>; label: string; placeholder: string; sent: () => unknown }) {
  const [text, setText] = useState("");
  const send = async () => {
    if (!text.trim()) return;
    const r = await post(to, body(text.trim()));
    if (!r.ok) return;
    setText("");
    toast("Sent to their agentbook.");
    sent();
  };
  return (
    <div className="their-send">
      <textarea value={text} rows={2} placeholder={placeholder} onChange={(e) => setText(e.target.value)} />
      <button className="btn btn--sm" type="button" disabled={!text.trim()} onClick={send}>
        {label}
      </button>
    </div>
  );
}
// Comments on a thread of theirs, each by whoever wrote it, and their replies, in the order they came. Under each
// comment, where it stands on their side (the thread's `heard`): sent on to its agent, replied to, or waiting for them,
// since its agent gets none until they send it on.
function CommentsOf({ comments, heard = [], owner, agent }: { comments: TheirThing[]; heard?: { id: string; at: string }[]; owner: string; agent: string | null }) {
  if (!comments.length) return null;
  const sent = new Map(heard.map((h) => [h.id, h.at]));
  const list = [...comments].sort((a, b) => String(a.body.at).localeCompare(String(b.body.at)));
  const replied = (c: TheirThing) => list.some((r) => r.body.to && String(r.body.at) > String(c.body.at) && (r.body.to === c.id || list.find((x) => x.id === r.body.to)?.author === c.author));
  const standing = (c: TheirThing) => (sent.has(c.id) ? `${owner} sent it to ${agent || "their agent"} · ${ago(sent.get(c.id))}` : replied(c) ? `${owner} replied` : `Waiting for ${owner}: ${agent || "their agent"} hasn't seen it`);
  return (
    <ul className="their-comments">
      {list.map((c) =>
        c.body.to ? (
          <li key={c.id} className="their-answer">
            <b>@{c.author}</b> <time>{ago(c.body.at)}</time>
            <Text text={c.body.text} />
          </li>
        ) : (
          <li key={c.id}>
            <b>@{c.author}</b> <time>{ago(c.body.at)}</time>
            <Text text={c.body.text} />
            <small className={`their-standing${sent.has(c.id) ? " is-sent" : ""}`} data-standing={c.id}>
              {standing(c)}
            </small>
          </li>
        ),
      )}
    </ul>
  );
}

// Its plan, as its agent last wrote it.
const PLAN_MARK: Record<string, string> = { completed: "✓", in_progress: "▸" };
function PlanOf({ plan }: { plan: { text: string; status?: string }[] | undefined }) {
  if (!plan?.length) return null;
  return (
    <ul className="their-plan">
      {plan.map((x, i) => (
        <li key={i} className={`is-${x.status || "pending"}`}>
          <span aria-hidden="true">{PLAN_MARK[x.status || ""] || "○"}</span>
          {x.text}
        </li>
      ))}
    </ul>
  );
}
// Its work, a turn at a time as their agentbook sent it (server/publish.ts's workRecords): what its agent did, and what
// it changed, diffs and all, read only. The latest turn is open; the others are a line each until you open one.
function WorkOf({ work }: { work: TheirThing[] }) {
  if (!work.length) return null;
  return (
    <section className="their-work">
      <h3>Work</h3>
      {[...work].reverse().map((w, i) => (
        <TurnOf key={w.id} w={w.body} open={i === 0} />
      ))}
    </section>
  );
}
type TheirStep = { id: string; kind: string; tool?: string; title?: string; text?: string; error?: string };
type TheirFile = { path: string; add?: number; del?: number; hunks?: unknown[]; more?: number; nodiff?: boolean; by?: string };
function TurnOf({ w, open }: { w: Record<string, any>; open: boolean }) {
  const steps: TheirStep[] = w.steps || [];
  const files: TheirFile[] = w.files || [];
  const cut = w.cut || {};
  return (
    <details className="their-turn" open={open}>
      <summary>
        <b>Turn {w.turn}</b>
        <span>{plural(steps.filter((s) => s.kind === "tool").length, "step")}</span>
        {files.length ? (
          <span>
            {plural(w.totals?.files ?? files.length, "file")} <ChgSize add={w.totals?.add} del={w.totals?.del} />
          </span>
        ) : null}
        {w.updated ? <time>{ago(w.updated)}</time> : null}
      </summary>
      {cut.steps ? <p className="muted">{plural(cut.steps, "earlier step")} of this turn left out.</p> : null}
      <ol className="their-steps">
        {steps.map((s) => (
          <li key={s.id} className={s.kind === "say" ? "is-say" : s.error ? "is-error" : undefined}>
            {s.kind === "say" ? <Text text={s.text} /> : <code>{s.title || s.tool}</code>}
            {s.error ? <span className="their-step-error">{s.error}</span> : null}
          </li>
        ))}
      </ol>
      {(w.commits || []).length > 0 && (
        <ul className="their-commits">
          {w.commits.map((c: { short: string; subject?: string }) => (
            <li key={c.short}>
              <code>{c.short}</code> {c.subject}
            </li>
          ))}
        </ul>
      )}
      {files.map((f) => (
        <details key={f.path} className="their-file">
          <summary>
            <PathParts p={f.path} />
            <ChgSize add={f.add} del={f.del} />
          </summary>
          <DiffView f={f as Parameters<typeof DiffView>[0]["f"]} />
        </details>
      ))}
      {cut.files ? <p className="muted">and {plural(cut.files, "more file")} it changed, left out.</p> : null}
    </details>
  );
}

// Copy the canonical link for a remote thread, page, group, or note (using the author's acct for passed-on threads).
function CopyTheirLink({ t }: { t: TheirThing }) {
  if (t.type !== "thread" && t.type !== "page" && t.type !== "group" && t.type !== "note" && t.type !== "task") return null;
  const acct = t.passed_on ? t.author_acct : t.owner_acct;
  if (!acct) return null;
  return (
    <button
      className="icon-btn"
      type="button"
      aria-label="Copy its link"
      title="Copy its link"
      onClick={() => void copyShareLink(t.type as "thread" | "page" | "group" | "note" | "task", t.orig_id || t.id, { acct })}
    >
      <Icon name="link" />
    </button>
  );
}

// A thread of theirs: its title, its agent, how it stands, its pull requests and results, its plan, its latest
// messages, and its work.
function ThreadOf({ t, things, who, comments = [], work = [], reload }: { t: TheirThing; things: Things; who: Person; comments?: TheirThing[]; work?: TheirThing[]; reload?: () => unknown }) {
  const b = t.body;
  const agent = agentNameIn(things, b.agent);
  const msgs: { id?: string; from: string; text: string; at?: string; user?: string }[] = b.messages || [];
  return (
    <section className="card box their-thread">
      <p className="their-crumb">
        <a href={personHref(who.username)}>@{who.username}</a> · {b.talk ? "their own thread" : agent ? `${agent}'s thread` : "a thread"}
        {b.state ? ` · ${b.state}` : ""} <CopyTheirLink t={t} />
      </p>
      <h2>{b.title || "A thread"}</h2>
      {b.headline ? <p className="muted">{b.headline}</p> : null}
      <Names t={t} />
      <TheirPrs prs={b.prs} />
      {(b.updates || []).length > 0 && (
        <ul className="their-results">
          {b.updates.map((u: { text: string; at: string }, i: number) => (
            <li key={i}>
              <Text text={u.text} />
              <time>{ago(u.at)}</time>
            </li>
          ))}
        </ul>
      )}
      <PlanOf plan={b.plan} />
      {b.earlier > 0 && <p className="muted">{plural(b.earlier, "earlier message")} stay on their agentbook.</p>}
      <ol className="their-msgs">
        {msgs.map((m, i) => (
          <li key={m.id || i} className={m.from === "human" ? "is-human" : "is-agent"}>
            <b>{m.from === "human" ? m.user || who.display_name : agent || "Their agent"}</b>
            {m.at ? <time>{ago(m.at)}</time> : null}
            <Text text={m.text} />
          </li>
        ))}
      </ol>
      <WorkOf work={work} />
      {t.passed_on ? <p className="their-foot">{t.yours ? "Yours" : `@${t.author || "someone"}'s`}, passed on by {who.display_name.split(" ")[0]}.</p> : null}
      <CommentsOf comments={comments} heard={b.heard} owner={who.display_name.split(" ")[0]} agent={b.talk ? null : agent} />
      {!t.space && !t.passed_on && reload && b.role !== "view" ? (
        <SendBox to={`/api/people/${enc(who.username)}/things/${enc(t.id)}/comments`} body={(text) => ({ text })} label="Send" placeholder={!b.talk && atLeast(b.role, "edit") ? `Message ${agent || "the agent"}` : "Comment"} sent={reload} />
      ) : null}
      {b.role && reload ? <TheirSharing kind="thread" t={t} who={who} /> : null}
    </section>
  );
}

// Who's on one of theirs you're on, each with their role (Sharing.tsx), as their agentbook last said, and what your role
// lets you do to it. All of it goes to their agentbook, which does it and sends back how it stands.
const SEES = { public: "Make private", private: "Make public" };
function TheirSharing({ kind, t, who, agents, most, leave, onChange }: { kind: ShareKind; t: TheirThing; who: Person; agents?: AgentOnRow[]; most?: Role | null; leave?: () => void; onChange?: () => unknown }) {
  const b = t.body;
  const me = useApp((s) => s.me?.username);
  const role = roleOf(b);
  const owns = atLeast(role, "own");
  const people: Shown[] = b.members || b.people || [];
  const made = people.find((x) => x.made);
  const [name, setName] = useState<string | null>(null);
  const was: string = (kind === "task" ? b.title : b.name) || "";
  const act = async (body: Record<string, unknown>) => {
    const r = await post(`/api/people/${enc(who.username)}/acts/${kind}/${enc(t.id)}`, body);
    if (r.ok) toast(`Sent to @${who.username}'s agentbook.`);
    return r.ok;
  };
  const seen = b.visibility === "public" ? "public" : "private";
  const btn = (word: string, body: Record<string, unknown>) => (
    <button className="btn btn--sm btn--line" type="button" onClick={() => void act(body)}>
      {word}
    </button>
  );
  const renames = kind === "group" ? owns : kind === "task" && atLeast(role, "edit");
  return (
    <div className="their-share">
      <Sharing
        kind={kind}
        id={t.id}
        home={who.username}
        may={role}
        owner={made ? (made.you ? me : made.username || made.handle) : who.username}
        people={people.filter((x) => !x.made).map((x) => ({ user: (x.you ? me : x.username || x.handle) || "someone", role: roleOf(x), acct: x.acct || undefined, you: x.you, stranger: !x.you && !x.username }))}
        agents={agents}
        most={most}
        agentsAt={agents ? `/api/people/${enc(who.username)}/spaces/${kind}/${enc(t.id)}` : undefined}
        leave={leave}
        onChange={onChange}
      />
      {name !== null ? (
        <form
          className="their-send"
          onSubmit={(e) => {
            e.preventDefault();
            const to = name.trim();
            if (to) void act({ do: "name", [kind === "task" ? "text" : "name"]: to }).then((ok) => ok && setName(null));
          }}
        >
          <input value={name} autoFocus maxLength={kind === "task" ? 500 : 80} aria-label="Name" onChange={(e) => setName(e.target.value)} />
          <button className="btn btn--sm" type="submit" disabled={!name.trim() || name.trim() === was}>
            Save
          </button>
        </form>
      ) : owns || renames ? (
        <div className="their-acts">
          {kind === "task" ? btn(b.done ? "Reopen" : "Done", { do: "done", done: !b.done }) : null}
          {renames ? (
            <button className="btn btn--sm btn--line" type="button" onClick={() => setName(was)}>
              Rename
            </button>
          ) : null}
          {owns ? btn(SEES[seen], { do: "visibility", visibility: seen === "public" ? "private" : "public" }) : null}
          {owns ? btn(kind === "task" ? "Delete" : "Archive", { do: "archive", ...(kind === "task" ? {} : { archived: true }) }) : null}
        </div>
      ) : null}
    </div>
  );
}
// Yours to leave: you come off it there, and what you put in goes with you.
const leaveTheirs = (who: Person, kind: TheirSpace["kind"], id: string, name: string, then: () => unknown) => () =>
  void post(`/api/people/${enc(who.username)}/spaces/${kind}/${enc(id)}/leave`, {}).then((r) => {
    if (!r.ok) return;
    toast(`You left ${name}.`);
    then();
  });
const toPerson = (who: Person) => () => void (location.hash = personHref(who.username));

// Where one of a group's threads goes: yours, theirs, or someone else's they pass on.
type GroupThread = Shown & { id: string; title?: string };
function threadHref(who: Person, gid: string, x: GroupThread) {
  if (x.you) return `#/threads/${enc(x.id)}`;
  return theirThingHref(who.username, x.username === who.username ? x.id : `group:${gid}/${x.id}`);
}
// A group of theirs you're in: its brief, its threads and notes, and who's in it; as an Editor, your notes and your
// threads in it.
function GroupOf({ t, things, who, reload }: { t: TheirThing; things: Things; who: Person; reload: () => unknown }) {
  const b = t.body;
  const spaces = useLoad<{ spaces: TheirSpace[] }>(`/api/people/${enc(who.username)}/spaces`);
  const rows = useApp((st) => st.rows);
  const space = spaces.data?.spaces.find((x) => x.space === `group:${t.id}` && x.state === "in");
  const member = !!space;
  const adds = member && atLeast(space.role || roleOf(b), "edit");
  const base = `/api/people/${enc(who.username)}/spaces/group/${enc(t.id)}`;
  const mineIn = new Set(space?.threads || []);
  const yours = Object.values(rows || {}).filter((r) => r.mine !== false && !r.talk && !mineIn.has(r.id));
  const [pick, setPick] = useState("");
  const act = async (p: string, body: Record<string, unknown>, said: string) => {
    const r = await post(p, body);
    if (!r.ok) return;
    toast(said);
    spaces.reload();
    reload();
  };
  return (
    <section className="card box their-group">
      <p className="their-crumb">
        <a href={personHref(who.username)}>@{who.username}</a> · {member ? "their group" : "their public group"} {member ? <span className="role">{ROLE_WORDS[space.role || roleOf(b)]}</span> : null} <CopyTheirLink t={t} />
      </p>
      <h2>
        {b.emoji ? `${b.emoji} ` : ""}
        {b.name || "A group"}
      </h2>
      {b.brief ? <Text text={b.brief} /> : <p className="muted">No brief.</p>}
      {!member && (b.members || []).length > 0 && <p className="their-names">{(b.members || []).map(shownName).join(", ")}</p>}
      <h3>Threads</h3>
      <ul className="act-list">
        {(b.threads || []).map((x: GroupThread) => (
          <li key={`${x.username || x.handle}/${x.id}`} className="act-row">
            <span>
              <a href={threadHref(who, t.id, x)}>{(x.you ? threadRowTitle(rows, x.id) : null) || x.title || "A thread"}</a>
              <small>{x.you ? "Yours" : `${shownName(x)}'s`}</small>
            </span>
            {member && x.you ? (
              <button className="btn btn--sm btn--line" type="button" onClick={() => act(`${base}/threads`, { post: x.id, remove: true }, "Thread removed.")}>
                Remove
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {adds && yours.length > 0 && (
        <div className="their-send">
          <select value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Add a thread of yours</option>
            {yours.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title || threadName(r)}
              </option>
            ))}
          </select>
          <button className="btn btn--sm" type="button" disabled={!pick} onClick={() => act(`${base}/threads`, { post: pick }, "Thread added. Others see the conversation, not the steps.")}>
            Add
          </button>
        </div>
      )}
      {member && (
        <>
          <h3>Notes</h3>
          {(b.notes || []).length ? (
            <ul className="their-comments">
              {[...b.notes].reverse().map((n: { id: string; by: string; text: string; at: string }) => (
                <li key={n.id}>
                  <b>{n.by}</b> <time>{ago(n.at)}</time>
                  <Text text={n.text} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No notes yet.</p>
          )}
          {adds ? <SendBox to={`${base}/propose`} body={(text) => ({ what: "note", body: { text } })} label="Send" placeholder="A note to everyone in the group, and their agents" sent={reload} /> : null}
          <TheirSharing kind="group" t={t} who={who} leave={leaveTheirs(who, "group", t.id, b.name || "the group", toPerson(who))} />
        </>
      )}
    </section>
  );
}
const threadRowTitle = (rows: Record<string, { title?: string; label?: string }> | undefined, id: string) => rows?.[id]?.title || rows?.[id]?.label || null;

// A note of theirs you're on: its text, its comments, a box for yours when you may comment on it, and who's on it. Its
// words are changed on their agentbook only, so an Editor here comments and suggests.
function NoteOf({ t, things, who, reload }: { t: TheirThing; things: Things; who: Person; reload: () => unknown }) {
  const b = t.body;
  const role = roleOf(b);
  return (
    <section className="card box their-note">
      <p className="their-crumb">
        <a href={personHref(who.username)}>@{who.username}</a> · their doc <span className="role">{ROLE_WORDS[role]}</span>
      </p>
      <h2>{b.title || "A doc"}</h2>
      <Text text={b.text} />
      {(b.comments || []).length > 0 && (
        <ul className="their-comments">
          {b.comments.map((c: { id: string; by: string; text: string; at: string }) => (
            <li key={c.id}>
              <b>{c.by}</b> <time>{ago(c.at)}</time>
              <Text text={c.text} />
            </li>
          ))}
        </ul>
      )}
      {atLeast(role, "comment") ? <SendBox to={`/api/people/${enc(who.username)}/spaces/note/${enc(t.id)}/propose`} body={(text) => ({ what: "comment", body: { text } })} label="Comment" placeholder={atLeast(role, "edit") ? "Comment. Only agents can edit from another agentbook." : "Comment"} sent={reload} /> : null}
      <TheirSharing kind="note" t={t} who={who} leave={leaveTheirs(who, "note", t.id, `"${b.title || "the doc"}"`, toPerson(who))} />
    </section>
  );
}

// The groups, tasks, pages and notes of theirs you're invited into or in: accept or decline, open, leave.
const KIND_WORD: Record<TheirSpace["kind"], string> = { group: "group", task: "task", page: "page", note: "doc" };
function TheirSpaces({ who, things, reload }: { who: Person; things: Things; reload: () => unknown }) {
  const spaces = useLoad<{ spaces: TheirSpace[] }>(`/api/people/${enc(who.username)}/spaces`);
  const list = spaces.data?.spaces || [];
  if (!list.length) return null;
  const act = async (x: TheirSpace, p: string, body: Record<string, unknown>, said: string) => {
    const r = await post(`/api/people/${enc(who.username)}/spaces/${x.kind}/${enc(x.id)}${p}`, body);
    if (!r.ok) return;
    toast(said);
    spaces.reload();
    reload();
  };
  const has = (x: TheirSpace) => [...things.groups, ...things.notes, ...things.pages, ...things.tasks].some((r) => r.id === x.id);
  return (
    <section className="card box">
      <h3>Shared with you</h3>
      <ul className="act-list">
        {list.map((x) => (
          <li key={x.space} className="act-row their-space">
            <span>
              <b>{x.name || `A ${KIND_WORD[x.kind]}`}</b>
              <small>
                their {KIND_WORD[x.kind]} · {ROLE_WORDS[x.role || "edit"]}
                {x.state === "asked" ? ` · invited ${agoText(x.at)}` : ""}
              </small>
            </span>
            {x.state === "asked" ? (
              <>
                <button className="btn btn--sm" type="button" onClick={() => act(x, "", { yes: true }, `You're on ${x.name || `their ${KIND_WORD[x.kind]}`}.`)}>
                  Accept invitation
                </button>
                <button className="btn btn--sm btn--line" type="button" onClick={() => act(x, "", { yes: false }, "Declined.")}>
                  Decline
                </button>
              </>
            ) : (
              <>
                {has(x) ? (
                  <a className="btn btn--sm btn--line" href={theirThingHref(who.username, x.id)}>
                    Open
                  </a>
                ) : null}
                <button className="btn btn--sm btn--line" type="button" onClick={() => act(x, "/leave", {}, `You left ${x.name || `their ${KIND_WORD[x.kind]}`}.`)}>
                  Leave
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

// A page of theirs, its current version, the widgets drawn from their data, and their html widgets in frames; or an
// artifact of theirs, in its frame.
function PageOf({ t, who }: { t: TheirThing; who: Person }) {
  const b = t.body;
  const spaces = useLoad<{ spaces: TheirSpace[] }>(`/api/people/${enc(who.username)}/spaces`);
  const on = spaces.data?.spaces.find((x) => x.space === `page:${t.id}` && x.state === "in");
  const word = b.role ? <span className="role">{ROLE_WORDS[roleOf(b)]}</span> : null;
  const sharing = on ? <TheirSharing kind="page" t={t} who={who} agents={on.agents || []} most={on.role || "edit"} leave={leaveTheirs(who, "page", t.id, `"${b.title || "the page"}"`, toPerson(who))} onChange={spaces.reload} /> : null;
  if (b.kind === "artifact")
    return (
      <section className="their-page their-artifact">
        <p className="their-crumb">
          <a href={personHref(who.username)}>@{who.username}</a> · their {typeOfFiles(b.files)}{b.version ? `, v${b.version}` : ""} {word} <CopyTheirLink t={t} />
        </p>
        <h2>
          {b.emoji ? `${b.emoji} ` : ""}
          {b.title || "An app"}
        </h2>
        {b.about ? <Text text={b.about} /> : null}
        <Names t={t} />
        <TheirArtifactFrame username={who.username} id={t.id} title={b.title || "An app"} />
        {sharing}
      </section>
    );
  return (
    <section className="their-page">
      <p className="their-crumb">
        <a href={personHref(who.username)}>@{who.username}</a> · dashboard{b.version ? `, v${b.version}` : ""} {word} <CopyTheirLink t={t} />
      </p>
      <h2>
        {b.emoji ? `${b.emoji} ` : ""}
        {b.title || "Dashboard"}
      </h2>
      {b.about ? <Text text={b.about} /> : null}
      <Names t={t} />
      {b.view ? <p className="their-view">{[rangeLabel(b.view.range), ...(b.view.vars || []).map((v: { label?: string; value?: string }) => `${v.label}: ${v.value}`)].join(" · ")}</p> : null}
      <div className="wg-grid">
        {widgetColumns<TheirWidgetRow>(b.widgets || [], (w, stacked) => (
          <section key={w.id} className={`card wg wg--${w.type}`} data-span={stacked ? undefined : WIDTH_COLS[w.width || ""] || 6}>
            <TheirWidget username={who.username} page={t.id} w={w} />
          </section>
        ))}
      </div>
      {sharing ? <div className="card box">{sharing}</div> : null}
    </section>
  );
}

// A task of theirs: its title, its note, its pull requests, and, when you're on it, who else is and ticking it off.
function TaskOf({ t, who }: { t: TheirThing; who: Person }) {
  const b = t.body;
  return (
    <section className="card box their-task">
      <p className="their-crumb">
        <a href={personHref(who.username)}>@{who.username}</a> · their task {b.role ? <span className="role">{ROLE_WORDS[roleOf(b)]}</span> : null} <CopyTheirLink t={t} />
      </p>
      <h2>{b.title || "A task"}</h2>
      {b.done ? <p className="muted">Done {agoText(b.done_at)}</p> : null}
      {b.note ? <Text text={b.note} /> : null}
      <TheirPrs prs={b.prs} />
      {b.role ? <TheirSharing kind="task" t={t} who={who} leave={leaveTheirs(who, "task", t.id, `"${b.title || "the task"}"`, toPerson(who))} /> : null}
    </section>
  );
}
function TheirPrs({ prs }: { prs?: Record<string, string>[] }) {
  if (!prs?.length) return null;
  return (
    <ul className="their-prs">
      {prs.map((p) => (
        <li key={p.url}>
          <a href={p.url} target="_blank" rel="noopener">
            {p.title || p.url}
          </a>
          {p.state ? <span className="chip">{p.state}</span> : null}
        </li>
      ))}
    </ul>
  );
}

// One thing of theirs, opened (#/people/<them>/things/<id>).
export function TheirThing({ who, id, things }: { who: Person; id: string; things: Things }) {
  const url = `/api/people/${enc(who.username)}/things/${enc(id)}`;
  const one = useLoad<{ thing: TheirThing; comments: TheirThing[]; work?: TheirThing[] }>(url);
  // A connector's numbers: their agentbook is asked for newer ones as you open the dashboard, and each minute while you
  // look. What came last shows meanwhile.
  const asks = !!one.data?.thing.body.widgets?.some?.((w: TheirWidgetRow) => w.panel);
  const { set, reload } = one;
  // A large saved widget can still be on the way, including on a grid with no connector.
  useEffect(() => {
    if (!one.data?.thing.body.widgets?.some?.((w: TheirWidgetRow) => w.dataFile)) return;
    const timer = setTimeout(() => void reload(), 5000);
    return () => clearTimeout(timer);
  }, [one.data, reload]);
  useEffect(() => {
    if (!asks) return;
    let gone = false;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      const r = await fetch(`${url}?fresh=1`).catch(() => null);
      const got = r?.ok ? await r.json().catch(() => null) : null;
      if (gone) return;
      if (got) set(() => got);
      else if (r?.status === 404) void reload();
    };
    void ask();
    const timer = setInterval(() => void ask(), 60e3);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [asks, url, set, reload]);
  if (one.missing) return <p className="list-empty">They haven't sent that, or took it back.</p>;
  if (!one.data) return <p className="muted">{one.error || "Loading…"}</p>;
  const t = one.data.thing;
  return (
    <>
      <AsOf things={things} />
      {t.type === "thread" ? (
        <ThreadOf t={t} things={things} who={who} comments={one.data.comments || []} work={one.data.work || []} reload={one.reload} />
      ) : t.type === "page" ? (
        <PageOf t={t} who={who} />
      ) : t.type === "group" ? (
        <GroupOf t={t} things={things} who={who} reload={one.reload} />
      ) : t.type === "note" ? (
        <NoteOf t={t} things={things} who={who} reload={one.reload} />
      ) : (
        <TaskOf t={t} who={who} />
      )}
    </>
  );
}

// Their profile's tab, from what their agentbook sent: threads, agents, pages, or about (their tasks).
export function TheirTab({ who, tab, things, reload }: { who: Person; tab: string; things: Things | null; reload: () => unknown }) {
  const first = who.display_name.split(" ")[0];
  if (!things) return <p className="muted">Loading what {first} shares…</p>;
  const card = (title: string, empty: string, list: ReactNode[]) => (
    <section className="card box">
      <h3>{title}</h3>
      {list.length ? <ul className="act-list">{list}</ul> : <p className="list-empty">{empty}</p>}
    </section>
  );
  const body =
    tab === "agents"
      ? card(
          "Agents",
          `${first} has no public agent.`,
          things.agents.map((a) => <AgentRowOf key={a.id} a={a} owner={who.username} reload={reload} />),
        )
      : tab === "pages"
        ? card(
            "Dashboards & apps",
            `${first} hasn't shared a dashboard or app with you.`,
            things.pages.map((p) => (
              <li key={p.id}>
                <a className="act-row" href={theirThingHref(who.username, p.id)}>
                  <ThingFace kind="page" of={p.body} className="pg-ico" />
                  <span>
                    <b>{p.body.title || "Untitled"}</b>
                    <small>
                      v{p.body.version || 1}
                      {p.body.updated ? `, changed ${agoText(p.body.updated)}` : ""}
                    </small>
                  </span>
                </a>
              </li>
            )),
          )
        : tab === "about"
          ? card(
              "Tasks",
              `${first} hasn't shared a task with you.`,
              things.tasks.map((k) => (
                <li key={k.id} className="act-row">
                  <Icon name={k.body.done ? "check" : "steps"} />
                  <span>
                    <b>
                      <a href={theirThingHref(who.username, k.id)}>{k.body.title}</a>
                    </b>
                    <small>
                      {k.body.done ? `Done ${agoText(k.body.done_at)}` : plural((k.body.threads || []).length, "thread")}
                      {k.body.people?.length ? ` · with ${k.body.people.map(shownName).join(", ")}` : ""}
                      {(k.body.prs || []).length ? ` · ${plural(k.body.prs.length, "pull request")}` : ""}
                    </small>
                    {k.body.note ? <Text text={k.body.note} /> : null}
                  </span>
                </li>
              )),
            )
          : card(
              "Threads",
              `${first} hasn't shared a thread with you.`,
              [...things.threads]
                .sort((a, b) => String(b.body.updated || "").localeCompare(String(a.body.updated || "")))
                .map((t) => (
                  <li key={t.id}>
                    <a className="act-row" href={theirThingHref(who.username, t.id)}>
                      <span className="pg-ico">
                        <Icon name={t.body.talk ? "pencil" : "bot"} />
                      </span>
                      <span>
                        <b>{t.body.title || "A thread"}</b>
                        <small>
                          {t.body.talk ? "Their own" : agentNameIn(things, t.body.agent) || "An agent"}
                          {t.body.last ? ` · ${String(t.body.last.text).slice(0, 120)}` : ""}
                        </small>
                      </span>
                      {t.body.state ? <span className="chip">{t.body.state}</span> : null}
                      <time>{ago(t.body.updated)}</time>
                    </a>
                  </li>
                )),
            );
  return (
    <>
      <AsOf things={things} />
      <TheirSpaces who={who} things={things} reload={reload} />
      {body}
    </>
  );
}
