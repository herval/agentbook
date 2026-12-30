// A page's head (app.ts pageHead): its emoji and title, who made it, what it keeps track of, how it stays up to date,
// and its buttons (Follow, its link, Tidy, Edit or Save, Share); then its tabs.
// Folded, it's its emoji, title and buttons on one line; the rest is a click away.
import { useState } from "react";
import { agentName } from "../../lib/agents.ts";
import { ago, agoText, clock, fileSize, PAGE_COLORS, pageStyle, plural } from "../../lib/format.ts";
import { post } from "../../lib/api.ts";
import { usePref } from "../../lib/hooks.ts";
import { artType, CAME_WORDS, cameFrom, typeOfPage } from "../../lib/artifacts.ts";
import { NO_SCOPE, pageHref, personHref, scopeHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { PageRow, TaskRow } from "../../lib/types.ts";
import { PersonAvatar, ThingFace } from "../Avatar.tsx";
import { FullBtn } from "../Full.tsx";
import { CopyLink } from "../CopyLink.tsx";
import { Download } from "../Download.tsx";
import { Icon } from "../Icon.tsx";
import { ArchiveBtn } from "../ArchiveBtn.tsx";
import { FollowBtn } from "../post/PageFeedCard.tsx";
import { taskPageIds } from "../tasks/tasks.ts";
import { PageShare } from "./Share.tsx";
import { RoleWord } from "../people/Sharing.tsx";
import { isOwner } from "../../lib/may.ts";
import { DashChips } from "./dash.tsx";
import { ArtifactActs, artifactSize, isArtifact } from "./artifact.tsx";
import { ByAvatar, saveEdit, startEdit } from "./grid.tsx";
import { ThingFacePicker } from "../agents/AvatarPicker.tsx";
import { byName, hasQueries, launchForPage, pageWriters, routineEvery, routineFailing, tidyPrompt, todayCount } from "./pages.ts";
import type { PageRec } from "./pages.ts";
import { saveArt, startArt } from "./art-copy.ts";
import { artEdit, endEdit, getPageUi, reloadPage, unsaved, useEdit } from "./state.ts";

export function PageAvatars({ p }: { p: PageRec }) {
  const me = useApp((s) => s.me);
  return (
    <span className="avs">
      {p.mine ? <PersonAvatar who={me} size="av--xs" /> : <PersonAvatar who={p.owner || "?"} size="av--xs" letter={(p.owner || "?")[0].toUpperCase()} />}
      {(p.contributors || []).map((c) => (
        <ByAvatar key={c.user} p={p} by={{ user: c.user }} />
      ))}
    </span>
  );
}

function PageRoutineChip({ p }: { p: PageRec }) {
  const rs = p.routines || [];
  const href = pageHref(p, "routines");
  const waits = p.mine && rs.find((r) => r.waiting);
  if (waits)
    return (
      <a className="chip chip--rt-off" href={href}>
        <Icon name="repeat" />
        {waits.live_v ? `A change to ${waits.name} waits for your OK` : `${waits.name} waits for your OK`}
      </a>
    );
  const bad = rs.find(routineFailing);
  if (bad)
    return (
      <a className="chip chip--rt-bad" href={href}>
        <Icon name="alert" />
        {bad.name} is failing since {clock(bad.failing_since || bad.last?.at)}
      </a>
    );
  // Live while it's open: a routine runs as you look.
  if (rs.some((r) => r.live_v && r.on && r.every?.kind === "live"))
    return (
      <a className="chip chip--rt" href={href}>
        <Icon name="repeat" />
        Live while it's open
      </a>
    );
  const live = rs.filter((r) => r.live_v && r.on).sort((a, b) => (a.every?.everyMs || Infinity) - (b.every?.everyMs || Infinity));
  if (live.length)
    return (
      <a className="chip chip--rt" href={href}>
        <Icon name="repeat" />
        {routineEvery(live[0]).replace(/^every/, "Every").replace(/^hourly/, "Hourly").replace(/^daily/, "Daily")}
        {live[0].last_ok ? ` · ${ago(live[0].last_ok) === "now" ? "just now" : `${ago(live[0].last_ok)} ago`}` : ""}
      </a>
    );
  if (rs.some((r) => r.live_v))
    return (
      <a className="chip chip--rt-off" href={href}>
        <Icon name="pause" />
        Routines are off
      </a>
    );
  return null;
}

// Your tasks linked to a page (taskPagesCard), open ones: a chip in its head that opens Tasks narrowed to it.
function PageTasksChip({ p }: { p: PageRec }) {
  const tasks = useApp((s) => s.data?.tasks);
  const n = ((tasks || []) as TaskRow[]).filter((t) => !t.done && taskPageIds(t).includes(p.id)).length;
  if (!n) return null;
  return (
    <a className="chip" href={scopeHref("tasks", { ...NO_SCOPE, page: [p.id] })} title="Your tasks linked to it">
      <Icon name="tasks" />
      {plural(n, "task")}
    </a>
  );
}

// Tidy: a thread on the page, by the agent that last wrote it if it's on, that folds it into one page.
function TidyBtn({ p }: { p: PageRec }) {
  const [busy, setBusy] = useState(false);
  const tidy = async () => {
    const writers = pageWriters();
    const use = writers.find((a) => a.id === p.last?.by?.agent)?.id || writers[0]?.id;
    if (!use) return void toast("No agent that writes pages is online.");
    setBusy(true);
    if (!(await launchForPage(p, use, tidyPrompt(p), `Asked ${agentName(use)} to tidy the dashboard.`))) setBusy(false);
  };
  return (
    <button className="btn pg-tidy" type="button" disabled={busy} title="Tidy: ask an agent to fold what repeats into one place and take off what's done, as one version you can restore" aria-label="Tidy" onClick={tidy}>
      <Icon name="spark" />
      <span className="pg-tidy-t">Tidy</span>
    </button>
  );
}

// Its color, in its picture's menu.
function PageColor({ p }: { p: PageRec }) {
  return (
    <div className="pg-colors" role="group" aria-label="Color">
      {["", ...Object.keys(PAGE_COLORS)].map((c) => {
        const name = c ? c[0].toUpperCase() + c.slice(1) : "Maker's color";
        return <button key={c} type="button" style={c ? pageStyle({ ...p, color: c } as PageRec) : undefined} aria-label={name} title={name} aria-pressed={(p.color || "") === c} onClick={() => void post(`/api/pages/${encodeURIComponent(p.id)}/color`, { color: c || null })} />;
      })}
    </div>
  );
}

// What's edited by hand, saved.
export const save = (p: PageRec) => (isArtifact(p) ? saveArt(p) : saveEdit(p));
// Those with an editor of their own on their page. The rest are changed in their own frame, or by their files, from Source.
const EDITED: Partial<Record<string, "page" | "canvas" | "dashboard">> = { page: "page", canvas: "canvas", dashboard: "dashboard" };

export function PageHead({ p, tab }: { p: PageRec; tab: string }) {
  const e = useEdit(p);
  const [leaves, setLeaves] = useState(false);
  const machines = useApp((s) => s.data?.machines);
  useApp((s) => s.data?.agents);
  const [folded, setFolded] = usePref("headFolded", "0");
  const fold = folded === "1";
  const dash = hasQueries(p);
  const art = isArtifact(p);
  const type = typeOfPage(p);
  const nFiles = Object.keys(p.files || {}).length;
  const edits = art ? EDITED[type] : undefined;
  // Edit opens the copy on the Page tab: an artifact's at the page of it, or the screen, that's shown there.
  const edit = () => {
    const { part, file } = getPageUi();
    if (edits) startArt(p, edits, type === "canvas" ? part : file);
    else startEdit(p);
    if (tab !== "page") location.hash = pageHref(p);
  };
  const saving = !!artEdit(e)?.saving;
  const throws = art && !!e && unsaved(e);
  const acts = e ? (
    <>
      <button className="btn" type="button" disabled={saving} onBlur={() => setLeaves(false)} onClick={() => (throws && !leaves ? setLeaves(true) : (setLeaves(false), endEdit(p.id)))}>
        {throws && leaves ? "Throw away what you changed" : "Cancel"}
      </button>
      <button className="btn btn--dark" type="button" disabled={saving} onClick={() => void save(p)}>
        <Icon name="check" />
        {saving ? "Saving…" : `Save as v${p.version + 1}`}
      </button>
    </>
  ) : (
    <>
      {p.archived ? null : <FollowBtn p={p as unknown as PageRow} cls="btn pg-follow" />}
      <CopyLink kind="page" id={p.id} className="icon-btn pg-act" />
      {art ? (
        <ArtifactActs p={p} />
      ) : (
        <Download at={`/api/pages/${encodeURIComponent(p.id)}/download`} button={<span className="icon-btn pg-act"><Icon name="download" /></span>} />
      )}
      {isOwner(p) ? <ArchiveBtn kind="page" id={p.id} archived={!!p.archived} tip="moves to Archived in Artifacts, and routines stop" className="icon-btn pg-act" /> : null}
      {p.can_edit && !p.archived && !art && p.widgets.length && pageWriters().length ? <TidyBtn p={p} /> : null}
      {p.can_edit && !p.archived && (!art || edits) ? (
        <button className="btn btn--dark pg-edit" type="button" aria-label="Edit" title={p.lean ? "Loading widgets" : undefined} disabled={!!p.lean} onClick={edit}>
          <Icon name="pencil" />
          <span className="pg-edit-t">Edit</span>
        </button>
      ) : null}
    </>
  );
  const tabLink = (t: string, label: string, n?: number | null) => (
    <a className={tab === t ? "is-on" : ""} href={pageHref(p, t === "page" ? "" : t)}>
      {label}
      {n != null ? <span className="n">{n}</span> : null}
    </a>
  );
  const n = todayCount(p);
  return (
    <>
      <div className={`prof-head pg-head${fold ? " is-folded" : ""}`}>
        {p.can_edit && !p.archived ? <ThingFacePicker kind="page" of={p} className="pg-hero" btn="av-btn face-btn" done={reloadPage} more={isOwner(p) ? () => <PageColor p={p} /> : undefined} /> : <ThingFace kind="page" of={p} className="pg-hero" />}
        <div className="prof-name">
          <div className="pg-title">
            <h1>{p.title}</h1>
            <RoleWord of={p} />
            <button className="icon-btn pg-fold" type="button" aria-expanded={!fold} aria-label={`${fold ? "Unfold" : "Fold"} its header`} title={`${fold ? "Unfold" : "Fold"} its header`} onClick={() => setFolded(fold ? "0" : "1")}>
              <Icon name={fold ? "down" : "up"} />
            </button>
          </div>
          {fold ? null : (
            <>
              <p className="pg-by">
                {type === "slides" ? "Slides" : `A ${type}`} by <ByAvatar p={p} by={p.by} />
                <b>{byName(p, p.by)}</b>
                {p.mine === false ? (
                  <span>
                    , <a href={personHref(p.owner)}>@{p.owner}</a>'s
                  </span>
                ) : null}
                {p.machine && (machines?.length || 0) > 1 ? (
                  <>
                    <span className="sep">·</span>
                    <span>on {p.machine}</span>
                  </>
                ) : null}
              </p>
              {p.about ? <p className="pg-about">{p.about}</p> : null}
              {p.archived ? <p className="prof-vis">Archived: off the feed and the sidebar.</p> : null}
              <div className="prof-now">
                {dash ? <DashChips p={p} /> : null}
                {art ? (
                  <a className="chip" href={pageHref(p, "source")} title="Files">
                    <Icon name="code" />
                    {plural(nFiles, "file")}, {fileSize(artifactSize(p))}
                  </a>
                ) : null}
                {art && cameFrom(p.from) ? (
                  <a className="chip" href={p.from} target="_blank" rel="noopener noreferrer" title={`A copy of this ${cameFrom(p.from) === "chatgpt" ? "ChatGPT site" : "claude.ai artifact"}, kept here`}>
                    <Icon name="external" />
                    {CAME_WORDS[cameFrom(p.from) as "claude" | "chatgpt"]}
                  </a>
                ) : null}
                <PageRoutineChip p={p} />
                <PageTasksChip p={p} />
                <a className="chip" href={pageHref(p, "versions")}>
                  <Icon name="history" />v{p.version}, {agoText(p.updated)} by {byName(p, p.last?.by)}
                </a>
                {n > 1 ? (
                  <span className="chip">
                    <Icon name="clock" />
                    Updated {plural(n, "time")} today
                  </span>
                ) : null}
              </div>
            </>
          )}
        </div>
        <div className="prof-acts">
          {acts}
          {e ? null : <PageShare p={p} />}
        </div>
      </div>
      <nav className="tabs" aria-label={artType(type).one}>
        {tabLink("page", artType(type).one)}
        {art ? tabLink("source", "Source", nFiles) : null}
        {(p.routines || []).length || (p.mine && !p.archived && !art) ? tabLink("routines", "Routines", (p.routines || []).length || null) : null}
        {tabLink("versions", "Versions", p.version)}
        {tab === "page" && !e ? <FullBtn className="btn btn--sm tab-end pg-full" /> : null}
      </nav>
    </>
  );
}
