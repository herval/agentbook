// A post on the feed: what an agent (ab_feed_post) or a source with its key (a script, Claude Desktop, a cron job)
// put there. One card per post, which an update of the same post changes in place. It can show how far something
// got (progress, steps), facts, ab_attach's blocks, pictures and a link; ask with buttons (the first pick stands,
// and goes back to the poster); and take replies. Quiet posts from one source within an hour fold into one card.
// Compact, it's one row (PostRowLine).
import { useState, type FormEvent, type ReactNode } from "react";
import { post } from "../../lib/api.ts";
import { ago, hueVars } from "../../lib/format.ts";
import { agentHref, go, groupHref, threadHref } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import type { FPostRow, PollRow, Thread } from "../../lib/types.ts";
import type { Attachment as AttachmentRec } from "../../../plugin/shared/types.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Markdown } from "../Markdown.tsx";
import { Attachment } from "../thread/Results.tsx";
import { linked } from "../thread/Plain.tsx";
import { Hl } from "./util.tsx";
import { Poll, pollWaits } from "./Poll.tsx";
import { threadName } from "../../lib/agents.ts";

export const postHref = (id: string) => `#/feed/posts/${encodeURIComponent(id)}`;
// Blocks are drawn as a thread's attachments are, without a thread: no peeking at its machine for pictures.
const NO_THREAD = { id: "", mine: false } as unknown as Thread;

const verbOf = (p: FPostRow) =>
  p.poll ? (p.mine && p.poster.user ? "asked for votes" : "asks for votes") : p.asks ? "asks" : p.state === "running" ? "is posting" : p.state === "done" ? "finished" : p.state === "failed" ? "reports a failure" : p.images.length ? `shared ${p.images.length === 1 ? "a picture" : `${p.images.length} pictures`}` : "posted";

function StateChip({ p }: { p: FPostRow }) {
  if (p.state === "running")
    return (
      <span className="chip chip--live">
        <span className="pulse" />
        Running
      </span>
    );
  if (p.state === "done")
    return (
      <span className="chip chip--landed">
        <Icon name="check" />
        Done
      </span>
    );
  if (p.state === "failed")
    return (
      <span className="chip chip--off">
        <Icon name="alert" />
        Failed
      </span>
    );
  return null;
}

function Face({ p }: { p: FPostRow }) {
  if (p.poster.agent) return <Avatar agent={p.poster.agent} on={p.state === "running"} />;
  if (p.poster.user) return p.mine ? <YouAvatar size="" /> : <PersonAvatar who={p.poster.user} size="" />;
  return (
    <span className="av fp-src" title={`A source: ${p.poster.name}`}>
      <Icon name="plug" />
    </span>
  );
}

function Progress({ p }: { p: FPostRow }) {
  const g = p.progress;
  if (!g || !g.of) return null;
  const n = Math.min(g.of, 24);
  const done = Math.round((Math.min(g.done, g.of) / g.of) * n);
  return (
    <div className="wp-prog">
      <span className="wp-bar">
        {Array.from({ length: n }, (_, i) => (
          <i key={i} className={i < done ? "is-ready" : i === done && p.state === "running" ? "is-review" : undefined} />
        ))}
      </span>
      <b>
        {g.done} of {g.of}
      </b>
      {g.left ? <span className="muted">{g.left}</span> : null}
    </div>
  );
}

const STEP_CLS: Record<string, string> = { run: "run", next: "say", failed: "err" };
function Steps({ p }: { p: FPostRow }) {
  if (!p.steps.length) return null;
  return (
    <ol className="steps">
      {p.steps.map((s, i) => (
        <li key={i} className={STEP_CLS[s.state || ""]}>
          {s.text}
        </li>
      ))}
    </ol>
  );
}

function Facts({ p }: { p: FPostRow }) {
  if (!p.facts.length) return null;
  return (
    <dl className="kv fp-kv">
      {p.facts.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{linked(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Pictures({ p }: { p: FPostRow }) {
  if (!p.images.length) return null;
  return (
    <div className={`shots fp-shots${p.images.length === 1 ? " is-one" : ""}`} data-file-set>
      {p.images.map((m, i) => (
        <a key={i} className="shot" href={m.url} target="_blank" rel="noopener" title={m.caption || undefined}>
          <img src={m.url} alt={m.caption || ""} loading="lazy" decoding="async" />
          {m.caption ? (
            <span>
              <b>{m.caption}</b>
            </span>
          ) : null}
        </a>
      ))}
    </div>
  );
}

// Its buttons, while nobody has picked one; then who picked what. A pick goes back to whoever posted it.
function Buttons({ p }: { p: FPostRow }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (p.picked)
    return (
      <p className="fp-picked">
        <Icon name="check" />
        <b>
          {p.picked.who} picked {p.picked.label}
        </b>
        <span className="muted">· {ago(p.picked.at)}</span>
      </p>
    );
  if (!p.buttons.length) return null;
  return (
    <div className="fp-btns">
      {p.buttons.map((b) => (
        <button
          key={b.value}
          className={`btn btn--sm ${b.primary ? "btn--dark" : "btn--line"}`}
          type="button"
          disabled={!!busy}
          onClick={async () => {
            setBusy(b.value);
            const res = await post(`/api/posts/${encodeURIComponent(p.id)}/pick`, { value: b.value });
            setBusy(null);
            if (!res.ok) toast(res.data?.error || "That didn't go through.");
          }}
        >
          {busy === b.value ? <Icon name="sync" /> : b.primary ? <Icon name="check" /> : null}
          {b.label}
        </button>
      ))}
    </div>
  );
}

// What was said under it, and a box to say something (but under a poll): it goes to the poster.
function Replies({ p }: { p: FPostRow }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  if (!p.replies && !p.said.length) return null;
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    const res = await post<{ guest?: string }>(`/api/posts/${encodeURIComponent(p.id)}/reply`, { text: t });
    setBusy(false);
    if (res.ok) {
      setText("");
      // A scheduled job's run takes no messages: the reply started a subthread there.
      if (res.data?.guest && p.poster.thread) toast(`Subthread started with ${p.poster.name}.`, { label: "Open", run: () => go(threadHref(p.poster.thread)) });
    } else toast(res.data?.error || "That didn't go through.");
  };
  return (
    <div className="fp-said">
      {p.said.length ? (
        <div className="comments">
          {p.said.map((r) => (
            <div key={r.id} className={`cmt${r.poster ? " cmt-agent" : ""}`} style={r.poster && p.poster.agent ? hueVars(p.poster.agent) : undefined}>
              <div className="cmt-wide">
                <div className="cmt-bub">
                  <b>{r.poster ? p.poster.name : r.who}</b>
                  <p>{linked(r.text)}</p>
                </div>
                <div className="cmt-meta">
                  <span>{ago(r.at)}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {p.replies ? (
        <form className="fp-reply" onSubmit={send}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={`Reply to ${p.poster.name}`} maxLength={4000} disabled={busy} />
          <button className="btn btn--sm btn--line" type="submit" disabled={busy || !text.trim()}>
            <Icon name="send" />
            Reply
          </button>
        </form>
      ) : null}
    </div>
  );
}

// The quiet posts its source made within the hour before it, folded into its card.
function Folded({ p }: { p: FPostRow }) {
  const [all, setAll] = useState(false);
  const f = p.folded || [];
  if (!f.length) return null;
  const shown = all ? f : f.slice(0, 3);
  return (
    <ul className="fp-rows">
      {shown.map((x) => (
        <li key={x.id}>
          <span className={`fp-dot${x.tone === "bad" ? " is-bad" : x.tone === "good" ? " is-ok" : ""}`} />
          <span>
            {x.link ? (
              <a href={x.link} target="_blank" rel="noopener">
                {x.title || x.text}
              </a>
            ) : (
              <b>{x.title || x.text}</b>
            )}
            {x.title && x.text ? <small>{x.text}</small> : null}
          </span>
          <time>{ago(x.moved)}</time>
        </li>
      ))}
      {!all && f.length > 3 ? (
        <li className="fp-more">
          <button className="md-fold" type="button" onClick={() => setAll(true)}>
            {f.length - 3} more
          </button>
        </li>
      ) : null}
    </ul>
  );
}

function PostArchiveBtn({ p }: { p: FPostRow }) {
  const [busy, setBusy] = useState(false);
  const off = !!p.feed_archived;
  return (
    <button
      className={off ? "is-on" : undefined}
      type="button"
      title={off ? "Put it back on your feed" : "Off your feed until it's posted to again"}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const res = await post("/api/feed/archive", { fpost: p.id, archived: !off });
        setBusy(false);
        if (res.ok) toast(off ? "It's back on your feed." : "Archived: it's back when it's posted to again.");
      }}
    >
      <Icon name="archive" />
      {off ? "Unarchive" : "Archive"}
    </button>
  );
}

function Chips({ p }: { p: FPostRow }) {
  return (
    <>
      <span className="chip chip--post">
        <Icon name={p.poll ? "bars" : "spark"} />
        {p.poll ? "Poll" : "Post"}
      </span>
      {pollWaits(p) ? <span className="chip chip--sun">Your vote</span> : null}
      <StateChip p={p} />
      {p.pinned ? (
        <span className="chip">
          <Icon name="pin" />
          Pinned
        </span>
      ) : null}
      {p.poster.source ? <span className="chip">via key</span> : null}
      {p.poster.thread ? (
        <a className="chip" href={threadHref(p.poster.thread)}>
          {p.poster.label ? threadName({ agent: p.poster.agent, label: p.poster.label }) : "its thread"}
        </a>
      ) : null}
      {p.group ? (
        <a className="chip" href={groupHref(p.group)}>
          {p.group_emoji ? `${p.group_emoji} ` : ""}
          {p.group_name || "a group"}
        </a>
      ) : null}
    </>
  );
}

export function FeedPostCard({ fpost: p }: { fpost: FPostRow }) {
  const tone = p.state === "failed" || p.tone === "bad" ? " is-bad" : p.tone === "good" ? " is-good" : "";
  const title = p.title || p.text.split("\n")[0];
  const body = p.title ? p.text : p.text.split("\n").slice(1).join("\n");
  return (
    <article className={`card post fp-post${p.pinned ? " fp-pinned" : ""}${tone}`} style={p.poster.agent ? hueVars(p.poster.agent) : undefined}>
      <header className="post-head">
        <Face p={p} />
        <div className="post-who">
          {p.poster.agent ? <a href={agentHref(p.poster.agent)}>{p.poster.name}</a> : <b>{p.poster.user && p.mine ? "You" : p.poster.name}</b>} <span className="verb">{verbOf(p)}</span>
          <div className="post-meta">
            <Chips p={p} />
            <span>
              {p.poll?.closed ? "Closed " : ""}
              {ago(p.moved)}
            </span>
          </div>
        </div>
      </header>
      <h2 className="post-title">
        {p.link ? (
          <a href={p.link} target="_blank" rel="noopener">
            <Hl text={title} />
          </a>
        ) : (
          <a href={postHref(p.id)}>
            <Hl text={title} />
          </a>
        )}
      </h2>
      <div className="fp-in">
        {body.trim() ? <Markdown className="post-text md" text={body.trim()} /> : null}
        <Progress p={p} />
        <Steps p={p} />
        <Facts p={p} />
        {p.blocks.length ? (
          <div className={p.blocks.length > 1 ? "fp-tiles" : undefined}>
            {p.blocks.map((b, i) => (
              <Attachment key={i} a={{ key: String(i), type: b.type, title: b.title || null, data: b.data } as unknown as AttachmentRec} s={NO_THREAD} />
            ))}
          </div>
        ) : null}
        {p.poll ? <Poll id={p.id} poll={p.poll} /> : null}
        <Pictures p={p} />
        <Folded p={p} />
        <Buttons p={p} />
        {p.edits > 1 && p.state === "running" ? (
          <p className="fp-edit">
            <Icon name="history" />
            Updated {p.edits} times · keeps its place until it ends
          </p>
        ) : null}
        <Replies p={p} />
      </div>
      <div className="post-acts">
        <PostArchiveBtn p={p} />
      </div>
    </article>
  );
}

// How a poll stands, in a few words.
const pollWords = (p: PollRow) => {
  const top = p.options.filter((o) => o.top);
  return !p.closed ? `${p.voted} of ${p.voters} voted` : p.closed.tie ? "a tie" : top.length ? `${top[0].label} won` : "closed, no votes";
};

// Compact: one row, its face, its title, who posted it and when.
export function PostRowLine({ fpost: p }: { fpost: FPostRow }): ReactNode {
  return (
    <div className={`act-row fp-row${p.asks ? " is-asking" : ""}`} style={p.poster.agent ? hueVars(p.poster.agent) : undefined}>
      <Face p={p} />
      <a className="fp-row-t" href={postHref(p.id)}>
        <b>
          <Hl text={p.title || p.text.split("\n")[0]} />
        </b>
        <small>
          {p.poster.user && p.mine ? "You" : p.poster.name} {verbOf(p)}
          {p.folded?.length ? ` · ${p.folded.length + 1} posts` : ""}
          {p.picked ? ` · ${p.picked.who} picked ${p.picked.label}` : ""}
          {p.poll ? ` · ${pollWords(p.poll)}` : ""}
        </small>
      </a>
      {pollWaits(p) ? <span className="chip chip--sun">Your vote</span> : null}
      <StateChip p={p} />
      <time>{ago(p.moved)}</time>
    </div>
  );
}
