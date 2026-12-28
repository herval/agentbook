// The pieces of the group screens: a group's row in Groups, the New group form, a group's head (its name, who made it,
// who's in it, who sees it, what's going on in it, and its tabs), and the small things they share. Ported from the
// old page's groupListRow, newGroupForm, groupNow, groupVisText and groupHead.
import { artType } from "../../lib/artifacts.ts";
import type { ArtType } from "../../lib/artifacts.ts";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { post } from "../../lib/api.ts";
import { ago, agoText, firstLine, groupStyle, hueVars, plural } from "../../lib/format.ts";
import { setDraft, useDraft } from "../../lib/hooks.ts";
import { groupHref, personHref, theirThingHref } from "../../lib/route.ts";
import { sharedAt, sharedSays } from "../../lib/shared.ts";
import { heardMade } from "../../lib/side.ts";
import { threadRow, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { GroupRow } from "../../lib/types.ts";
import type { SharedRow } from "../../../plugin/shared/api.ts";
import type { By } from "../../../plugin/shared/types.ts";
import { Avatar, PersonAvatar, ThingFace, YouAvatar } from "../Avatar.tsx";
import { CopyLink } from "../CopyLink.tsx";
import { Icon } from "../Icon.tsx";
import { ArchiveBtn } from "../ArchiveBtn.tsx";
import { usePending } from "../people/AskedElsewhere.tsx";
import { RoleWord } from "../people/Sharing.tsx";
import { GroupShare } from "./Share.tsx";
import type { Wip } from "../worktrees/wips.ts";
import { fileBase, groupAt, groupIn, groupMine, groupPeople, groupThreads, loadGroup, useGroupUi, when } from "./groups.ts";
import { isOwner } from "../../lib/may.ts";
import { ThingFacePicker } from "../agents/AvatarPicker.tsx";
import { threadLabelled, threadName } from "../../lib/agents.ts";



export function ByFace({ by, size = "av--xs" }: { by: By | null | undefined; size?: string }) {
  const me = useApp((s) => s.me?.username);
  if (by?.post || by?.agent) return <Avatar agent={by.agent || threadRow(by.post)?.agent} size={size} />;
  if (by?.user) return by.user === me ? <YouAvatar size={size} /> : <PersonAvatar who={by.user} size={size} />;
  return (
    <span className={`av ${size}`}>
      <Icon name="laptop" />
    </span>
  );
}

export function WipDot({ w }: { w: Wip }) {
  if (w.kind === "pr" && w.pr.state === "closed")
    return (
      <span className="wip-dot wip-dot--closed">
        <Icon name="x" />
      </span>
    );
  if (w.state === "clear")
    return (
      <span className={`wip-dot${w.kind === "pr" ? " wip-dot--merged" : ""}`}>
        <Icon name="check" />
      </span>
    );
  return (
    <span className="wip-dot">
      <i className={`dot dot--${w.state}${w.stale ? " dot--stale" : ""}`}></i>
    </span>
  );
}

// Copy something, and say what to do with it (the old page's data-copy).
export const copyIt = (text: string) => navigator.clipboard?.writeText(text).then(
  () => toast("Copied. Paste it in a terminal."),
  () => toast("Copied. Paste it in a terminal."),
);

function GroupNow({ g }: { g: GroupRow }) {
  if (g.archived) return null;
  const ts = groupThreads(g);
  const needs = ts.filter((s) => s.effective === "needs");
  const live = ts.filter((s) => s.effective === "working");
  return (
    <>
      {needs.length ? (
        <span className="st-pill st-pill--needs" title={needs[0].title}>
          <Avatar agent={needs[0].agent} size="av--xs" />
          <span className="st-who">{needs.length === 1 ? `${threadName(needs[0])} needs you` : `${needs.length} need you`}</span>
        </span>
      ) : null}
      {live.length === 1 ? (
        <span className="st-pill" style={hueVars(live[0].agent)} title={live[0].title}>
          <Avatar agent={live[0].agent} size="av--xs" />
          <span className="st-who">{threadName(live[0])}</span>
          <i className="pulse"></i>
        </span>
      ) : live.length ? (
        <span className="st-pill" title={live.map((s) => threadName(s)).join(", ")}>
          {live.length} live<i className="pulse"></i>
        </span>
      ) : null}
    </>
  );
}

// A group in Groups: its icon, name and what's going on; whose it is and its brief's first line; its
// threads and files counted; who's in it; and when anything last happened in it.
export function GroupListRow({ g }: { g: GroupRow }) {
  useApp((s) => s.rows);
  const brief = (String(g.brief || "").split("\n").find((l) => l.trim()) || "").replace(/^[#>\s-]+|[*`_]/g, "");
  const people = groupPeople(g);
  const at = groupAt(g);
  const tip = at ? `Last change ${when(at)}${g.last_file ? `; ${fileBase(g.last_file.path)} ${agoText(g.last_file.at)}` : ""}` : "";
  return (
    <a className={`ls-r${g.archived ? " is-off" : ""}`} href={groupHref(g)} style={groupStyle(g)}>
      <ThingFace kind="group" of={g} className="gr-ico ls-face" />
      <span className="ls-t">
        <b>{g.name}</b>
        <GroupNow g={g} />
      </span>
      <span className="ls-sub">
        {groupMine(g) ? "" : `@${g.owner || "?"}'s · `}
        {brief ? brief : <span className="muted">No brief yet</span>}
      </span>
      <span className="ls-nums ls-counts">
        <span>{plural(g.posts || 0, "thread")}</span>
        <span>{plural(g.files || 0, "file")}</span>
      </span>
      <span className="ls-avs">
        <span className="avs">
          {people.map((u) => (
            <PersonAvatar key={`u:${u}`} who={u} size="av--xs" />
          ))}
        </span>
      </span>
      <span className="ls-when" title={tip}>
        <b>{ago(at) || ""}</b>
      </span>
    </a>
  );
}

// A group of someone on another agentbook that you're in, as their agentbook last sent it.
export function SharedGroupRow({ x }: { x: SharedRow }) {
  return (
    <a className="ls-r" href={theirThingHref(x.by, x.id)} style={groupStyle(x)} data-shared={x.id}>
      <ThingFace kind="group" of={x} className="gr-ico ls-face" />
      <span className="ls-t">
        <b>{x.title || "Untitled"}</b>
      </span>
      <span className="ls-sub">
        @{x.by}'s · {sharedSays(x) || firstLine(x.start || "") || <span className="muted">No brief</span>}
      </span>
      <span className="ls-nums ls-counts">{x.here ? <span>{plural(x.threads || 0, "thread")}</span> : null}</span>
      <span className="ls-avs">
        <span className="avs">
          <PersonAvatar who={x.by} size="av--xs" />
        </span>
      </span>
      <span className="ls-when" title={`Last change ${when(sharedAt(x))}`}>
        <b>{ago(sharedAt(x))}</b>
      </span>
    </a>
  );
}

// Every group, and making one, with nobody in it but you. A thread it starts with (`post`) goes in
// it; its name and brief are drafts while you write them.
export function NewGroupForm({ post: postId = null }: { post?: string | null }) {
  const [name, setName] = useDraft("group-name");
  const [brief, setBrief] = useDraft("group-brief");
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const s = postId ? threadRow(postId) : null;
  useEffect(() => {
    const t = setTimeout(() => nameRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, []);
  // Make it: its page opens.
  const make = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    const res = await post<{ id: string; group?: GroupRow }>("/api/groups", { name: f.get("name"), emoji: f.get("emoji"), brief: f.get("brief"), post: f.get("post") || undefined });
    setBusy(false);
    if (!res.ok) return;
    useGroupUi.setState({ groupNew: false, groupNewPost: null });
    setDraft("group-name", "");
    setDraft("group-brief", "");
    heardMade("group", res.data.group);
    location.hash = `#/groups/${encodeURIComponent(res.data.id)}`;
    toast(f.get("post") ? `${f.get("name")} made, with ${threadLabelled(threadRow(String(f.get("post")))) || "the thread"}.` : `${f.get("name")} made.`);
  };
  return (
    <section className="card box gnf">
      <form onSubmit={make}>
        <h3>New group</h3>
        <div className="gnf-name">
          <input className="gnf-emoji" name="emoji" defaultValue="👥" maxLength={16} aria-label="Emoji" title="Emoji" />
          <input ref={nameRef} name="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Name" required />
        </div>
        <textarea name="brief" rows={3} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="Goal, ground rules, where things go" aria-label="Brief" />
        {s ? <input type="hidden" name="post" value={s.id} /> : null}
        <div className="gnf-acts">
          {s ? <p className="muted">With {threadName(s)}</p> : null}
          <button className="btn" type="button" onClick={() => useGroupUi.setState({ groupNew: false, groupNewPost: null })}>
            Cancel
          </button>
          <button className="btn btn--dark" type="submit" disabled={busy}>
            Create
          </button>
        </div>
      </form>
    </section>
  );
}

// A group's head: its icon and name, who made it and who's in it, what's going on in it (live, needs you, its newest
// file), its link and Share; then its tabs (Group, Members, and Brief for the people in it).
export function GroupHead({ g, tab, about = false }: { g: GroupRow; tab: string; about?: boolean }) {
  useApp((s) => s.rows);
  const ts = groupThreads(g);
  const live = ts.filter((s) => s.effective === "working").length;
  const needs = ts.filter((s) => s.effective === "needs").length;
  const people = groupPeople(g);
  const pending = usePending("group", g.id);
  const last = g.last_file;
  const n = (t: string, label: string, count?: number) => (
    <a className={tab === t ? "is-on" : ""} href={groupHref(g, t === "group" ? "" : t)}>
      {label}
      {count != null ? <span className="n">{count}</span> : null}
    </a>
  );
  const owner = g.owner || "?";
  return (
    <>
      <div className="prof-head gr-head">
        {isOwner(g) && !g.archived ? <ThingFacePicker kind="group" of={g as GroupRow & { id: string }} className="gr-hero" btn="av-btn face-btn face-btn--group" done={loadGroup} /> : <ThingFace kind="group" of={g} className="gr-hero" />}
        <div className="prof-name">
          <div className="pg-title">
            <h1>{g.name}</h1>
            <RoleWord of={g} />
          </div>
          <p className="pg-by">
            {groupMine(g) ? (
              <>
                A group by <YouAvatar size="av--xs" />
                <b>you</b>
              </>
            ) : (
              <>
                A group by <PersonAvatar who={owner} size="av--xs" letter={owner[0].toUpperCase()} />
                <a href={personHref(g.owner)}>
                  <b>@{g.owner}</b>
                </a>
              </>
            )}
            <span className="sep">·</span>
            <span className="avs">
              {people.map((u) => (
                <PersonAvatar key={`u:${u}`} who={u} size="av--xs" />
              ))}
              {pending.map((p) => (
                <PersonAvatar key={`p:${p.user}`} who={p.user} size="av--xs av--pending" />
              ))}
            </span>
            <a href={groupHref(g, "members")}>
              {plural(people.length + 1, "member")}
              {pending.length ? `, ${pending.length} pending` : ""}
            </a>
          </p>
          {g.archived ? <p className="prof-vis">Archived. Threads get no messages from this group.</p> : null}
          <div className="prof-now">
            {live ? (
              <span className="chip chip--live">
                <i className="pulse"></i>
                {live} live
              </span>
            ) : null}
            {needs ? (
              <span className="chip chip--sun">
                {needs} need{needs === 1 ? "s" : ""} you
              </span>
            ) : null}
            {last ? (
              <a className="chip" href={groupHref(g, `files/${last.path}`)}>
                <Icon name="file" />
                {fileBase(last.path)}, {agoText(last.at)}
              </a>
            ) : null}
          </div>
        </div>
        <div className="prof-acts">
          <CopyLink kind="group" id={g.id} />
          {isOwner(g) ? <ArchiveBtn kind="group" id={g.id} archived={!!g.archived} tip="threads keep going, files stay" /> : null}
          <GroupShare g={g} />
        </div>
      </div>
      <nav className="tabs" aria-label="Group">
        {n("group", "Group")}
        {about ? n("about", "About") : null}
        {n("members", "Members", people.length + 1)}
        {groupIn(g) ? n("brief", "Brief") : null}
      </nav>
    </>
  );
}

// An artifact's face in a list of every type: its picture or the emoji someone gave it, else its type's icon (📄 is what
// one gets when nobody picks).
export function ArtFace({ kind, type, of }: { kind: "page" | "note"; type: ArtType; of: { id: string; emoji?: string | null; picture?: { image?: string; type?: string } | null } }) {
  if (of.picture?.image || (of.emoji && of.emoji !== "📄")) return <ThingFace kind={kind} of={of} className="gi-ico" />;
  return (
    <span className="gi-ico" aria-hidden="true">
      <Icon name={artType(type)?.ico || "note"} />
    </span>
  );
}
