import { type ReactNode, useState } from "react";
import { inCloud, postOwner, threadName, whereWords } from "../lib/agents.ts";
import { post } from "../lib/api.ts";
import { ago, pageStyle } from "../lib/format.ts";
import { pageHref, threadHref } from "../lib/route.ts";
import { agentOf, threadRow, useApp } from "../lib/store.ts";
import { showsAsLive, showsAsNeeds, workingWhileAskedOf } from "../lib/sub-status.ts";
import { toast } from "../lib/toast.ts";
import type { LaunchRow as Launch, PageRow, Thread } from "../lib/types.ts";
import { Avatar, PersonAvatar, ThingFace, YouAvatar } from "./Avatar.tsx";
import { LiveChip, StatusChip } from "./Chips.tsx";
import { Icon } from "./Icon.tsx";
import { guestHostId, guestsOn, PutChips } from "./post/PostHead.tsx";
import { Hl } from "./post/util.tsx";
import { StartError } from "./StartError.tsx";
import { plainMentions } from "../lib/mentions.tsx";

export interface RowOpts {
  // false where every row has the same one (a worktree's project, the agent whose other threads they are).
  repo?: boolean;
  agent?: boolean;
}
function guestInText(host: Thread | null): string {
  if (!host) return "";
  if (host.talk) {
    const t = host.title || "your thread";
    return `in ${t.length > 36 ? `${t.slice(0, 35)}…` : t}`;
  }
  return `guest in ${host.label ? threadName(host) : "a thread"}`;
}
// A thread as a row: its agent, its title, who and where, its status, and when. `boxed`: what it needs is in a box under
// it (views/feed/CompactThread.tsx), which says Needs you for it. `idle`: whether one that's idle says so. `on`: whether
// it says which tasks, page and group it's on.
export function ThreadRow({ thread: s, repo = true, agent = true, boxed = false, idle = true, on = false }: { thread: Thread; boxed?: boolean; idle?: boolean; on?: boolean } & RowOpts) {
  const hostId = guestHostId(s);
  const host = useApp((st) => (hostId ? threadRow(hostId, st) : null));
  const gs = s.talk ? guestsOn(s) : null;
  // With the question in a box, follow the working agent for the Live chip. Other rows have StatusChip.
  const live = useApp((st) => {
    if (boxed && gs) return s.archived ? null : gs.find((g) => g.effective === "working" || g.effective === "starting") || null;
    if (boxed) return workingWhileAskedOf(s, st);
    return showsAsLive(s, st) ? s : null;
  });
  const isNeeds = useApp((st) => boxed || showsAsNeeds(s, st));
  const rowCls = [
    "act-row",
    isNeeds ? "act-row--ask" : "",
    s.unread ? "act-row--unread" : !live && !isNeeds ? "act-row--read" : "",
  ]
    .filter(Boolean)
    .join(" ");
  // A thread of yours: your face, and who's in it.
  if (gs) {
    const where = [s.mine === false ? `@${s.owner}'s` : "Yours", gs.length ? `with ${gs.map((g) => threadName(g)).join(", ")}` : ""].filter(Boolean).join(" · ");
    return (
      <Row s={s} cls={rowCls} face={s.mine === false ? <PersonAvatar who={s.owner} /> : <YouAvatar />} title={s.title} where={where} on={on}>
        {!boxed && s.effective === "needs" ? (
          <span className="chip chip--sun">Needs you</span>
        ) : live ? (
          <span className="chip chip--live">
            <i className="pulse" />
            Working
          </span>
        ) : !boxed && s.archived ? (
          <span className="chip">Archived</span>
        ) : null}
      </Row>
    );
  }
  // Who and where: "Claude firecrest · laptop · agentbook" (its whole name is its title when it has none).
  const who = agent && s.title ? threadName(s) : "";
  const where = [who, agent && !inCloud(s) ? whereWords(s.agent) : "", guestInText(host), repo && s.repo ? s.repo : "", s.mine === false ? `@${postOwner(s)}'s` : ""].filter(Boolean).join(" · ");
  return (
    <Row s={s} cls={rowCls} face={<Avatar agent={s.agent} size="av--sm" on={live ? "active" : false} />} title={s.title || threadName(s)} where={where} on={on}>
      {boxed && !s.offline ? live && <LiveChip sub={live === s ? null : live} /> : <StatusChip thread={s} idle={idle} />}
    </Row>
  );
}
// The row is one link. With what the thread is on, which are links too, the title's covers the row under them, and the
// status and time have the same one, so pointing at the status still says more.
function Row({ s, cls, face, title, where, on, children }: { s: Thread; cls: string; face: ReactNode; title: string | null | undefined; where: string; on: boolean; children: ReactNode }) {
  const href = threadHref(s.id);
  const name = (
    <b>
      {s.pinned && (
        <span className="row-pin" title="Pinned">
          <Icon name="pin" />
        </span>
      )}
      <Hl text={title} />
    </b>
  );
  const time = <time>{ago(s.updated || s.started)}</time>;
  if (!on)
    return (
      <a className={cls} href={href}>
        {face}
        <span>
          {name}
          <small>{where}</small>
        </span>
        {children}
        {time}
      </a>
    );
  return (
    <div className={`${cls} act-row--on`}>
      {face}
      <span>
        <a className="act-row-t" href={href}>
          {name}
        </a>
        <span className="post-meta row-on">
          <small>{where}</small>
          <PutChips thread={s} edit={false} />
        </span>
      </span>
      <a className="act-row-end" href={href} tabIndex={-1}>
        {children}
        {time}
      </a>
    </div>
  );
}
export function ThreadRows({ list, ...opts }: { list: Thread[] } & RowOpts) {
  if (!list.length) return null;
  return (
    <ul className="act-list">
      {list.map((t) => (
        <li key={t.id}>
          <ThreadRow thread={t} {...opts} />
        </li>
      ))}
    </ul>
  );
}
export function PageRowLine({ page: p }: { page: PageRow }) {
  return (
    <a className="act-row" href={pageHref(p)} style={pageStyle(p)}>
      <ThingFace kind="page" of={p} className="pg-ico" />
      <span>
        <b>
          <Hl text={p.title} />
        </b>
        <small>
          v{p.version}
          {p.last?.summary ? `: ${p.last.summary}` : ""}
        </small>
      </span>
      <span className="chip chip--page">
        <Icon name="page" />
        Page
      </span>
      <time>{ago(p.updated)}</time>
    </a>
  );
}

// `label`: the name of one that's only an icon (a board card's corner), as its title and aria-label.
export function ArchiveLaunch({ launch: l, className, label, children }: { launch: Launch; className?: string; label?: string; children: React.ReactNode }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={className}
      type="button"
      title={label}
      aria-label={label}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const r = await post<{ cancelled?: boolean }>(`/api/launches/${encodeURIComponent(l.id)}/archive`, {});
        if (r.ok) toast(r.data.cancelled ? "Taken back: it won't start." : "Archived.");
        else setBusy(false);
      }}
    >
      {children}
    </button>
  );
}

// One starting has no thread to open yet; one that couldn't start says why in a box under its row, with what its card
// offers, as what a thread needs is in a compact feed.
export function LaunchRow({ launch: l }: { launch: Launch }) {
  const host = useApp((st) => (l.guest_of ? threadRow(l.guest_of, st) : null));
  const title = l.teleport ? l.prompt.replace(/^https:\/\//, "") : plainMentions(l.prompt.split("\n")[0]);
  const chip = l.error ? (
    <span className="chip launch-failed">Couldn't start</span>
  ) : l.waiting ? (
    <span className="chip chip--off">Waits for {l.waiting}</span>
  ) : (
    <span className="chip chip--live">
      <i className="pulse" />
      {l.teleport ? "Teleporting" : l.cloning ? "Cloning" : l.progress?.total ? `${Math.floor((l.progress.done / l.progress.total) * 100)}%` : "Starting"}
    </span>
  );
  const row = (
    <div className="act-row">
      <Avatar agent={l.agent} size="av--sm" on={!l.error} />
      <span>
        <b>{title}</b>
        <small>{[agentOf(l.agent).name, whereWords(l.agent), guestInText(host), l.step || (l.root || "").split("/").pop()].filter(Boolean).join(" · ")}</small>
      </span>
      {chip}
      {(l.error || l.waiting) && (
        <ArchiveLaunch launch={l} className="btn btn--sm">
          {l.waiting ? "Take it back" : "Archive"}
        </ArchiveLaunch>
      )}
      <time>{ago(l.at)}</time>
    </div>
  );
  if (!l.error) return row;
  return (
    <>
      {row}
      <div className="row-box">
        <StartError launch={l} />
      </div>
    </>
  );
}
