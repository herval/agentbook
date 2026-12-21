import { useState } from "react";
import { inCloud, postOwner, threadName, whereWords } from "../lib/agents.ts";
import { post } from "../lib/api.ts";
import { ago, pageStyle } from "../lib/format.ts";
import { pageHref, threadHref } from "../lib/route.ts";
import { agentOf, threadRow, useApp } from "../lib/store.ts";
import { showsAsLive, showsAsNeeds } from "../lib/sub-status.ts";
import { toast } from "../lib/toast.ts";
import type { LaunchRow as Launch, PageRow, Thread } from "../lib/types.ts";
import { Avatar, PersonAvatar, ThingFace, YouAvatar } from "./Avatar.tsx";
import { StatusChip } from "./Chips.tsx";
import { FullAccessBox, startAcceptPath, unacceptedStart } from "./FullAccess.tsx";
import { Icon } from "./Icon.tsx";
import { guestHostId, guestsOn } from "./post/PostHead.tsx";
import { Hl } from "./post/util.tsx";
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
// it (views/feed/CompactThread.tsx), which says Needs you for it. `idle`: whether one that's idle says so.
export function ThreadRow({ thread: s, repo = true, agent = true, boxed = false, idle = true }: { thread: Thread; boxed?: boolean; idle?: boolean } & RowOpts) {
  const hostId = guestHostId(s);
  const host = useApp((st) => (hostId ? threadRow(hostId, st) : null));
  const live = useApp((st) => showsAsLive(s, st));
  const isNeeds = useApp((st) => showsAsNeeds(s, st));
  const rowCls = [
    "act-row",
    isNeeds ? "act-row--ask" : "",
    s.unread ? "act-row--unread" : !live && !isNeeds ? "act-row--read" : "",
  ]
    .filter(Boolean)
    .join(" ");
  // A thread of yours: your face, and who's in it.
  if (s.talk) {
    const gs = guestsOn(s);
    const where = [s.mine === false ? `@${s.owner}'s` : "Yours", gs.length ? `with ${gs.map((g) => threadName(g)).join(", ")}` : ""].filter(Boolean).join(" · ");
    return (
      <a className={rowCls} href={threadHref(s.id)}>
        {s.mine === false ? <PersonAvatar who={s.owner} /> : <YouAvatar />}
        <span>
          <b>
            {s.pinned && (
              <span className="row-pin" title="Pinned">
                <Icon name="pin" />
              </span>
            )}
            <Hl text={s.title} />
          </b>
          <small>{where}</small>
        </span>
        {boxed ? null : s.effective === "needs" ? (
          <span className="chip chip--sun">Needs you</span>
        ) : s.effective === "working" ? (
          <span className="chip chip--live">
            <i className="pulse" />
            Working
          </span>
        ) : s.archived ? (
          <span className="chip">Archived</span>
        ) : null}
        <time>{ago(s.updated || s.started)}</time>
      </a>
    );
  }
  // Who and where: "Claude firecrest · laptop · agentbook" (its whole name is its title when it has none).
  const who = agent && s.title ? threadName(s) : "";
  const where = [who, agent && !inCloud(s) ? whereWords(s.agent) : "", guestInText(host), repo && s.repo ? s.repo : "", s.mine === false ? `@${postOwner(s)}'s` : ""].filter(Boolean).join(" · ");
  return (
    <a className={rowCls} href={threadHref(s.id)}>
      <Avatar agent={s.agent} size="av--sm" on={live ? "active" : false} />
      <span>
        <b>
          {s.pinned && (
            <span className="row-pin" title="Pinned">
              <Icon name="pin" />
            </span>
          )}
          <Hl text={s.title || threadName(s)} />
        </b>
        <small>{where}</small>
      </span>
      {boxed && !s.offline ? null : <StatusChip thread={s} idle={idle} />}
      <time>{ago(s.updated || s.started)}</time>
    </a>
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

// A Claude Code session that couldn't start because Claude Code doesn't trust its folder yet: agentbook can
// trust it, as Claude Code's trust prompt there would, and start it again.
export const untrustedStart = (l: Launch) => /^Workspace not trusted\. Run `claude` in /.test(l.error || "") && !!l.named && !l.resume && !l.teleport && !l.archived;
// Trust and retry: agentbook trusts its folder, and it starts again.
export function TrustButton({ launch: l, className = "btn btn--sm btn--dark" }: { launch: Launch; className?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={className}
      type="button"
      data-trust-launch={l.id}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const r = await post(`/api/launches/${encodeURIComponent(l.id)}/trust`, {});
        if (!r.ok) setBusy(false);
      }}
    >
      <Icon name="check" />
      {busy ? "Trusting…" : "Trust and retry"}
    </button>
  );
}
// Retry: one that couldn't start for another reason (no `claude` command, git losing its connection) goes again as it
// went, on the same card (POST /api/launches/:id/retry). Not a side thread's or a message's, which go again from their thread.
export const retriable = (l: Launch) => !!l.error && !l.archived && !l.resume && !l.teleport && !l.side_of && !untrustedStart(l);
export function RetryLaunch({ launch: l, className = "btn btn--sm btn--dark" }: { launch: Launch; className?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={className}
      type="button"
      data-retry-launch={l.id}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const r = await post(`/api/launches/${encodeURIComponent(l.id)}/retry`, {});
        if (!r.ok) setBusy(false);
      }}
    >
      <Icon name="sync" />
      {busy ? "Retrying…" : "Retry"}
    </button>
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

// One starting has no thread to open yet; one that couldn't start says why, with what its card offers. Why Full access
// stopped one is in a box under its row, as what a thread needs is in a compact feed.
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
  const full = unacceptedStart(l);
  const row = (
    <div className="act-row">
      <Avatar agent={l.agent} size="av--sm" on={!l.error} />
      <span>
        <b>{title}</b>
        <small className={l.error && !full ? "err" : undefined}>{l.error && !full ? l.error : [agentOf(l.agent).name, whereWords(l.agent), guestInText(host), l.step || (l.root || "").split("/").pop()].filter(Boolean).join(" · ")}</small>
      </span>
      {chip}
      {untrustedStart(l) && <TrustButton launch={l} className="btn btn--sm btn--dark" />}
      {(l.error || l.waiting) && (
        <ArchiveLaunch launch={l} className="btn btn--sm">
          {l.waiting ? "Take it back" : "Archive"}
        </ArchiveLaunch>
      )}
      <time>{ago(l.at)}</time>
    </div>
  );
  if (!full) return row;
  return (
    <>
      {row}
      <div className="row-box">
        <FullAccessBox agent={l.agent} accept={startAcceptPath(l)} />
      </div>
    </>
  );
}
