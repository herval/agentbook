// What a contact on another agentbook shares with you, as cards (server/api/people-things.ts's theirCards), as their
// connection sent it: their threads and pages on your Feed, and on People their tasks, groups and notes too. Each says
// whose it is and opens on their profile, where all of it is. Nothing here steers anything of theirs: a comment on a
// thread of theirs goes to their page, for them and everyone who sees it, and never to its agent. Their text is drawn
// as markdown with its pictures as links, so nothing loads from an address they picked.
import { useState, type CSSProperties, type ReactNode } from "react";
import { post } from "../../lib/api.ts";
import { ago, plural } from "../../lib/format.ts";
import { getDraft } from "../../lib/hooks.ts";
import { personHref, theirThingHref } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import type { TheirCard, TheirSaid } from "../../lib/types.ts";
import { AgentPortrait, Avatar } from "../Avatar.tsx";
import { CONVO_PX, Fold } from "../Fold.tsx";
import { Icon } from "../Icon.tsx";
import { Markdown } from "../Markdown.tsx";
import { WordsBox } from "../WordsBox.tsx";
import { unpictured } from "../../lib/their-text.ts";
import { THEIRS_DRAWN, TheirWidget } from "./TheirWidget.tsx";
import { Hl } from "../post/util.tsx";
import { PlanBar } from "../visual/PlanBar.tsx";

const enc = encodeURIComponent;
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
// A picture in their text, as a link to it (`![a](u)` and `![a][r]` both).
const Text = ({ text, className = "post-text md" }: { text: string | null | undefined; className?: string }) => (text ? <Markdown className={className} text={String(unpictured(text))} /> : null);
const firstName = (c: TheirCard) => (c.name || c.username).split(" ")[0];
// People elsewhere are grey, as on their profile: their colour is their own page's to pick.
export const THEIRS = { "--hue": "#4a5462", "--tint": "#eef0f3" } as CSSProperties;

// A contact's feed cards intentionally have no agent IDs. Use the same public
// fields on their profile and in their feed, without looking up local agents.
export function TheirAgentAvatar({ owner, agent, badge = false }: { owner: string; agent?: TheirCard["agent"]; badge?: boolean }) {
  if (!agent) return <Avatar agent={null} size="av--sm" />;
  return <AgentPortrait agent={`r:${owner}:${agent.name || ""}`} pic={{ emoji: agent.emoji, bird: agent.bird }} size={badge ? "their-av-agent" : "av--sm"} title={badge ? agent.name || "Their agent" : undefined} />;
}

// Their avatar: the emoji they picked, or their letter; on a thread of an agent's, that agent's in its corner.
export function TheirAvatar({ c, size = "" }: { c: TheirCard; size?: string }) {
  const face = c.avatar ? EMOJI.test(c.avatar) ? <span className="em">{c.avatar}</span> : c.avatar : (c.name || c.username)[0]?.toUpperCase();
  const agent = c.type === "thread" && !c.talk ? c.agent : null;
  return (
    <span className={`av their-av ${size}`} style={THEIRS} title={`@${c.username}`}>
      {face}
      {agent && <TheirAgentAvatar owner={c.username} agent={agent} badge />}
    </span>
  );
}

// How a thread of theirs is going, as their page said it last; nothing for one that's waiting for a prompt.
function TheirState({ c }: { c: TheirCard }) {
  if (c.type === "task") return c.done ? <span className="chip">Done</span> : null;
  if (c.type !== "thread") return null;
  if (c.state === "needs") return <span className="chip chip--sun">Needs {firstName(c)}</span>;
  if (c.state === "working" || c.state === "waiting" || c.busy)
    return (
      <span className="chip chip--live">
        <i className="pulse" />
        Working
      </span>
    );
  if (c.finished) return <span className="chip">Done</span>;
  return null;
}

// What they did, after their name.
function verbOf(c: TheirCard): ReactNode {
  if (c.type === "page") return c.version === 1 ? "made a page" : "updated a page";
  if (c.type === "task") return c.done ? "finished a task" : "has a task";
  if (c.type === "group") return "has a group";
  if (c.type === "note") return "has a doc";
  if (c.talk || !c.agent?.name) return "has a thread";
  const agent = <b>{c.agent.name}</b>;
  if (c.state === "working" || c.state === "waiting" || c.busy) return <>has {agent} working on a thread</>;
  return <>has {agent} on a thread</>;
}

function TheirHead({ c }: { c: TheirCard }) {
  return (
    <header className="post-head">
      <a href={personHref(c.username)}>
        <TheirAvatar c={c} />
      </a>
      <div className="post-who">
        <a href={personHref(c.username)}>
          <b>{c.name || `@${c.username}`}</b>
        </a>{" "}
        <span className="verb">{verbOf(c)}</span>
        <div className="post-meta">
          <a className="on" href={personHref(c.username)} title="On their agentbook">
            @{c.username}
          </a>
          <TheirState c={c} />
          <span>{ago(c.updated || c.started)}</span>
        </div>
      </div>
    </header>
  );
}

function TheirTitle({ c, children }: { c: TheirCard; children?: ReactNode }) {
  return (
    <h2 className="post-title">
      <a href={theirThingHref(c.username, c.rid)}>
        {children}
        <Hl text={c.title || "Untitled"} />
      </a>
    </h2>
  );
}

// Its pull requests, each to GitHub.
function TheirPrs({ prs }: { prs: TheirCard["prs"] }) {
  if (!prs?.length) return null;
  return (
    <ul className="updates their-pr-list">
      {prs.slice(0, 3).map((p) => (
        <li key={p.url} className={`pr-line${p.state === "merged" ? " merged" : ""}`}>
          <Icon name="pr" />
          <span>
            <a href={p.url} target="_blank" rel="noopener">
              {p.number ? `#${p.number} ` : ""}
              {p.title || p.url}
            </a>
            {p.repo ? <span className="muted"> · {p.repo}</span> : null}
          </span>
          {p.state ? <span className="chip">{p.state}</span> : null}
        </li>
      ))}
    </ul>
  );
}

// One of a thread's latest messages, as the feed draws a message: their agent's tinted, a person's plain.
function Said({ m, c }: { m: TheirSaid; c: TheirCard }) {
  const agent = m.from === "agent";
  return (
    <div className={`cmt${agent ? " cmt-agent" : ""}`}>
      {agent ? <TheirAgentAvatar owner={c.username} agent={c.agent} /> : <TheirAvatar c={{ ...c, type: "note" }} size="av--sm" />}
      <div className="cmt-wide">
        <div className="cmt-bub">
          <b>{m.who}</b>
          <Text text={m.text} className="md" />
        </div>
        {m.at ? (
          <div className="cmt-meta">
            <span>{ago(m.at)}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

// Where a comment on a thread of theirs goes: to their page, for them and everyone who sees the thread, not its agent.
export const commentsAt = (username: string, rid: string) => `/api/people/${enc(username)}/things/${enc(rid)}/comments`;
const draftOf = (to: string) => `their:${to}`;
// The box for a comment on a thread or a doc of theirs, on its card and on its own page: the same draft in both.
export function CommentBox({ to, name, body = (text) => ({ text }), placeholder = "Comment…", sent, ...box }: { to: string; name: string; body?: (text: string) => object; placeholder?: string; sent: () => unknown; autoFocus?: boolean; onClose?: () => void }) {
  const send = async (text: string) => {
    const r = await post(to, body(text));
    if (r.ok) {
      toast(`Sent to ${name}'s agentbook.`);
      sent();
    }
    return r;
  };
  return <WordsBox data-their-box="" draft={draftOf(to)} placeholder={placeholder} label="Comment" to={name} send={send} {...box} />;
}

function CardComment({ c }: { c: TheirCard }) {
  const to = commentsAt(c.username, c.rid);
  // Open with what you had written there; the cursor goes in only when you press Comment.
  const [open, setOpen] = useState<boolean | "pressed">(() => !!getDraft(draftOf(to)));
  const name = firstName(c);
  // A Viewer there writes nothing: they read what others wrote.
  if (c.view_only && !c.comments) return null;
  if (c.view_only || !open)
    return (
      <div className="their-acts">
        {c.view_only ? null : (
          <button className="btn btn--sm btn--line" type="button" onClick={() => setOpen("pressed")}>
            <Icon name="comment" />
            Comment
          </button>
        )}
        {c.comments ? <a href={theirThingHref(c.username, c.rid)}>{plural(c.comments, "comment")}</a> : null}
      </div>
    );
  return <CommentBox to={to} name={name} placeholder={`Comment for ${name} and everyone on this thread${c.talk ? "" : ", not the agent"}…`} autoFocus={open === "pressed"} onClose={() => setOpen(false)} sent={() => setOpen(false)} />;
}

function ThreadOf({ c }: { c: TheirCard }) {
  const href = theirThingHref(c.username, c.rid);
  const convo = c.convo || [];
  const plan = c.plan || [];
  const showPlan = !c.finished && plan.some((t) => t.status !== "completed");
  const more = (c.messages || 0) > convo.length ? (
    <a className="more-c" href={href}>
      View all {c.messages} messages
    </a>
  ) : null;
  return (
    <>
      <TheirTitle c={c} />
      <Fold id={`their:${c.id}`}>
        <Text text={c.text} />
        {c.step ? (
          <p className="their-step">
            <i className="pulse" />
            <span>{c.step}</span>
          </p>
        ) : null}
        {showPlan ? <PlanBar plan={plan.map((t) => ({ text: t.text, status: (t.status || "pending") as "pending" }))} /> : null}
        {c.updates?.length ? (
          <ul className="updates">
            {c.updates.map((u, i) => (
              <li key={i}>
                <Icon name="check" />
                <span>{String(unpictured(u.text))}</span>
                {u.at ? <time>{ago(u.at)}</time> : null}
              </li>
            ))}
          </ul>
        ) : null}
        <TheirPrs prs={c.prs} />
      </Fold>
      <div className="comments">
        {convo.length ? (
          <Fold id={`their:${c.id}:convo`} end max={CONVO_PX} top={more}>
            {convo.map((m, i) => (
              <Said key={m.id || i} m={m} c={c} />
            ))}
          </Fold>
        ) : (
          more
        )}
        <CardComment c={c} />
      </div>
    </>
  );
}

function PageOf({ c }: { c: TheirCard }) {
  const widgets = (c.widgets || []).filter((w) => THEIRS_DRAWN.has(w.type));
  if (c.kind === "artifact")
    return (
      <>
        <TheirTitle c={c}>{c.emoji || "🧩"} </TheirTitle>
        <Fold id={`their:${c.id}`}>
          <Text text={c.text} />
        </Fold>
        <a className="their-card-open" href={theirThingHref(c.username, c.rid)}>
          <Icon name="page" />
          {`Open the page${c.version ? `, v${c.version}` : ""}`}
        </a>
      </>
    );
  return (
    <>
      <TheirTitle c={c}>{c.emoji || "📄"} </TheirTitle>
      <Fold id={`their:${c.id}`}>
        <Text text={c.text} />
        {widgets.length ? (
          <div className="their-widgets">
            {widgets.map((w) => (
              <section key={w.id} className={`their-widget${w.width === "full" || w.width === "two-thirds" || w.type === "table" || w.type === "chart" ? " is-wide" : ""}`}>
                <TheirWidget username={c.username} page={c.rid} w={w} />
              </section>
            ))}
          </div>
        ) : null}
      </Fold>
      <a className="their-card-open" href={theirThingHref(c.username, c.rid)}>
        <Icon name="page" />
        {c.version ? `Version ${c.version}` : "Open it"}
      </a>
    </>
  );
}

// A task's, a group's threads: a row each, to it on their profile.
function ThreadRows({ c, rows }: { c: TheirCard; rows: TheirCard["threads"] }) {
  if (!rows?.length) return null;
  return (
    <ul className="their-rows">
      {rows.map((t) => (
        <li key={t.id}>
          <a className="act-row" href={theirThingHref(c.username, t.id)}>
            <Icon name="steps" />
            <span>
              <b>{t.title || "A thread"}</b>
              {t.by ? <small>{t.by}</small> : null}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function TaskOf({ c }: { c: TheirCard }) {
  const threads = c.threads || [];
  return (
    <>
      <TheirTitle c={c}>
        <Icon name={c.done ? "check" : "tasks"} />{" "}
      </TheirTitle>
      <Fold id={`their:${c.id}`}>
        <Text text={c.text} />
        <TheirPrs prs={c.prs} />
        <ThreadRows c={c} rows={threads.slice(0, 4)} />
      </Fold>
      <p className="their-foot">
        {[c.done && c.done_at ? `Done ${ago(c.done_at)} ago` : null, c.people?.length ? `With ${c.people.join(", ")}` : null, threads.length > 4 ? plural(threads.length, "thread") : null].filter(Boolean).join(" · ")}
      </p>
    </>
  );
}

function GroupOf({ c }: { c: TheirCard }) {
  return (
    <>
      <TheirTitle c={c}>{c.emoji ? `${c.emoji} ` : <Icon name="group" />} </TheirTitle>
      <Fold id={`their:${c.id}`}>
        <Text text={c.text} />
        <ThreadRows c={c} rows={c.threads} />
      </Fold>
      <p className="their-foot">{c.members ? plural(c.members, "person", "people") : null}</p>
    </>
  );
}

function NoteOf({ c }: { c: TheirCard }) {
  return (
    <>
      <TheirTitle c={c}>
        <Icon name="note" />{" "}
      </TheirTitle>
      <Fold id={`their:${c.id}`}>
        <Text text={c.text} />
      </Fold>
      <p className="their-foot">{[c.people?.length ? `On it: ${c.people.join(", ")}` : null, c.comments ? plural(c.comments, "comment") : null].filter(Boolean).join(" · ")}</p>
    </>
  );
}

export function TheirFeedCard({ card: c }: { card: TheirCard }) {
  const body = c.type === "page" ? <PageOf c={c} /> : c.type === "task" ? <TaskOf c={c} /> : c.type === "group" ? <GroupOf c={c} /> : c.type === "note" ? <NoteOf c={c} /> : <ThreadOf c={c} />;
  return (
    <article className={`card post their-card their-card--${c.type}${c.type === "thread" && c.state === "needs" ? " post--ask" : ""}`} style={THEIRS} data-their={c.id}>
      <TheirHead c={c} />
      {body}
    </article>
  );
}

const ICON: Record<TheirCard["type"], string> = { thread: "", page: "📄", task: "☑️", group: "👥", note: "📝" };
// The same, as one row of the compact feed.
export function TheirRowLine({ card: c }: { card: TheirCard }) {
  return (
    <a className="act-row" href={theirThingHref(c.username, c.rid)}>
      <TheirAvatar c={c} />
      <span>
        <b>
          {c.type === "page" ? `${c.emoji || ICON.page} ` : ICON[c.type] ? `${ICON[c.type]} ` : ""}
          <Hl text={c.title || "Untitled"} />
        </b>
        <small>{[c.type === "thread" ? c.agent?.name : null, `@${c.username}, on their agentbook`].filter(Boolean).join(" · ")}</small>
      </span>
      <TheirState c={c} />
      <time>{ago(c.updated || c.started)}</time>
    </a>
  );
}
