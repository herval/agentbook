import { useState } from "react";
import type { ReactNode } from "react";
import { post } from "../../lib/api.ts";
import { agoText, PAGE_COLORS, plural } from "../../lib/format.ts";
import { artifactsHref, typeOfPage } from "../../lib/artifacts.ts";
import { pageHref, threadHref } from "../../lib/route.ts";
import { allRows, threadRow, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { PageVersionRow } from "../../lib/types.ts";
import type { PageChange } from "../../../plugin/shared/types.ts";
import { roleOf } from "../../../plugin/shared/roles.ts";
import { Composer } from "../Composer.tsx";
import { RowChanges } from "../post/PageFeedCard.tsx";
import { Icon } from "../Icon.tsx";
import { RoutineItem } from "../routines/parts.tsx";
import { RoutineFormView } from "../routines/RoutineForm.tsx";
import { byRowRank, openRoutineForm, routinesHref, rowOfRoutine, useRoutineUi } from "../routines/routines.ts";
import { DashTab, OldPanelCard } from "./dash.tsx";
import { ArtifactFrame, FileDiff, isArtifact } from "./artifact.tsx";
import { ByAvatar, NarrowBar, useLivePoll, WidgetGrid } from "./grid.tsx";
import { byName, isDash, onPageMachine, pagePost, pageThreadIds, routineName, when } from "./pages.ts";
import type { PageRec } from "./pages.ts";
import { changeEdit, getPageUi, setPageUi, useEdit, usePageDetail, usePageUi } from "./state.ts";
import { AgentsOn } from "../people/AgentsOn.tsx";
import { Sharing } from "../people/Sharing.tsx";
import { threadName } from "../../lib/agents.ts";

// Restoring a version saves the page as it was then, as a new version. Undo in a thread beside the page (`stay`)
// stays there; anywhere else, Versions opens.
export function RestoreBtn({ p, v, stay = false, className, title, children }: { p: PageRec; v: number; stay?: boolean; className: string; title?: string; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const restore = async () => {
    setBusy(true);
    const res = await post<{ changed?: boolean; version: number }>(`/api/pages/${encodeURIComponent(p.id)}/restore`, { v });
    if (!res.ok) return setBusy(false);
    toast(res.data.changed ? `Restored v${v}, as v${res.data.version}. Nothing is lost: what came between stays in its versions.` : `The page is already as it was at v${v}.`);
    if (!stay) location.hash = pageHref(p, "versions");
    setBusy(false);
  };
  return (
    <button className={className} type="button" disabled={busy} title={title} onClick={restore}>
      {children}
    </button>
  );
}

// The page as it is (or was, at a version). With its threads bar, the box to start a thread is in the bar.
export function PageTab({ p, bar = false }: { p: PageRec; bar?: boolean }) {
  const e = useEdit(p);
  const r = useApp((s) => s.route);
  const atV = usePageUi((s) => s.at);
  useLivePoll(p.id);
  const at = r.tab === "at" ? Number(r.v) : null;
  if (at && at !== p.version) {
    const v = atV?.v === at && atV.page === p.id ? atV : null;
    if (!v)
      return (
        <div className="pg-body">
          <p className="muted">Loading v{at}…</p>
        </div>
      );
    if (v.missing)
      return (
        <div className="pg-body">
          <section className="card empty-card">
            <p>v{at} isn't kept any more: a page keeps its newest 300 versions.</p>
            <a className="btn" href={pageHref(p, "versions")}>
              Versions
            </a>
          </section>
        </div>
      );
    const banner = (
      <div className="ver-banner">
        <Icon name="history" />
        <p>
          You're looking at <b>v{v.v}</b>, from {when(v.at)}, by {byName(p, v.by)}.{isDash(p) ? " The panels ask what they asked then, and the answers are from now." : ""}
        </p>
        {p.can_edit ? (
          <RestoreBtn p={p} v={v.v} className="btn btn--dark btn--sm">
            <Icon name="undo" />
            Restore v{v.v}
          </RestoreBtn>
        ) : null}
        <a className="btn btn--sm" href={pageHref(p)}>
          Back to v{p.version}
        </a>
      </div>
    );
    if (isDash(p))
      return (
        <div className="pg-body">
          {banner}
          <WidgetGrid p={p} widgets={v.snapshot.widgets} latest={false} card={OldPanelCard} />
        </div>
      );
    if (isArtifact(p))
      return (
        <div className="pg-body pg-body--art">
          {banner}
          <ArtifactFrame p={p} v={v.v} />
        </div>
      );
    return (
      <div className="pg-body">
        {banner}
        <NarrowBar p={p} filters={r.filters || {}} />
        <WidgetGrid p={p} widgets={v.snapshot.widgets} latest={false} filters={r.filters || {}} />
      </div>
    );
  }
  if (isDash(p)) return <DashTab p={p} bar={bar} />;
  // An artifact is its document, in its frame: threads on it start from its bar or Ask, as on any page.
  if (isArtifact(p)) {
    const frame = (
      <>
        {!bar && p.can_edit && !p.archived ? <Composer page={p.id} /> : null}
        <ArtifactFrame p={p} />
      </>
    );
    return bar ? frame : <div className="pg-body pg-body--art">{frame}</div>;
  }
  const widgets = e ? e.widgets : p.widgets;
  const filters = e ? {} : r.filters || {};
  // What its widgets show comes with the page (lib/side.ts's fullPage), the first time it opens: until then, they wait.
  const waiting = !e && p.lean === true;
  const inner = (
    <>
      {/* The people who keep it (its owner and whoever can edit it) start threads on it, on their own agents. */}
      {!bar && !e && p.can_edit && !p.archived ? <Composer page={p.id} /> : null}
      {e ? (
        <form className="card pe-meta" onSubmit={(x) => x.preventDefault()}>
          <span className="pe-emoji">
            <input value={e.emoji} aria-label="Emoji" title="Emoji" onChange={(x) => changeEdit(() => ({ emoji: x.target.value }))} />
          </span>
          <input className="pe-title" value={e.title} aria-label="Title" onChange={(x) => changeEdit(() => ({ title: x.target.value }))} />
          <input className="pe-about" value={e.about} placeholder="What it keeps track of" aria-label="What it keeps track of" onChange={(x) => changeEdit(() => ({ about: x.target.value }))} />
          <p className="muted">Editing by hand. Saving makes it v{p.version + 1}; what an agent writes meanwhile stays, except on the widgets you change.</p>
        </form>
      ) : null}
      {!widgets.length && !e ? (
        <section className="card empty-card">
          <h2>Nothing on it yet</h2>
          <p>{p.can_edit ? `Ask an agent ${bar ? "in its threads" : "above"} to fill it in, or edit it by hand.` : "The people who keep it haven't added anything yet."}</p>
        </section>
      ) : null}
      <NarrowBar p={p} filters={filters} />
      {waiting && widgets.length ? <p className="muted pg-wait">Opening it…</p> : widgets.length || e ? <WidgetGrid p={p} widgets={widgets} edit={e} filters={filters} /> : null}
    </>
  );
  return bar ? inner : <div className={`pg-body${e ? " is-editing" : ""}`}>{inner}</div>;
}

export function VersionsTab({ p }: { p: PageRec }) {
  const detail = usePageDetail(p);
  const r = useApp((s) => s.route);
  const all = usePageUi((s) => s.allVersions);
  const verOpen = usePageUi((s) => s.verOpen);
  useApp((s) => s.rows);
  const history = detail?.history;
  if (!history)
    return (
      <div className="pg-body">
        <p className="muted">Loading its versions…</p>
      </div>
    );
  const sel = Number(r.v) || p.version;
  const cur = history.find((v) => v.v === sel) || history[0];
  // A restore undid what came between the version it brought back and itself.
  const undone: Record<number, number> = {};
  for (const v of history) if (v.restored) for (const u of history) if (u.v > v.restored && u.v < v.v) undone[u.v] ??= v.v;
  const shown = all ? history : history.slice(0, 40);
  const row = (v: PageVersionRow) => {
    const post = pagePost(p, v.by);
    return (
      <a key={v.v} className={`ver${v.v === cur?.v ? " is-on" : ""}`} href={pageHref(p, `versions/${v.v}`)}>
        <ByAvatar p={p} by={v.by} size="av--sm" />
        <span className="ver-t">
          <b>v{v.v}</b>
          <span>{v.summary}</span>
        </span>
        <span className="ver-m">
          <span>{byName(p, v.by)}</span>
          {post ? <span className="chip">{threadName(post)}</span> : v.hand ? <span>by hand</span> : null}
          <span>{agoText(v.at)}</span>
          {v.v === p.version ? <span className="ver-tag ver-tag--latest">Latest</span> : null}
          {v.restored ? <span className="ver-tag ver-tag--restore">Restored v{v.restored}</span> : null}
          {undone[v.v] ? <span className="ver-tag ver-tag--undone">Undone by v{undone[v.v]}</span> : null}
        </span>
      </a>
    );
  };
  // A routine's refreshes in a row fold into one row, which opens, and so do the changes to an app's rows.
  const same = (v: PageVersionRow) => (v.rows_only ? "rows" : v.by?.routine || "");
  const rows: ReactNode[] = [];
  for (let i = 0; i < shown.length; ) {
    const v = shown[i];
    let j = i;
    while (same(v) && j + 1 < shown.length && same(shown[j + 1]) === same(v)) j++;
    const run = shown.slice(i, j + 1);
    if (run.length >= 3 && !run.some((x) => x.v === cur?.v || x.v === p.version) && !verOpen[v.v])
      rows.push(
        <button key={`fold:${v.v}`} className="ver-fold ver-fold--rt" type="button" onClick={() => setPageUi({ verOpen: { ...getPageUi().verOpen, [v.v]: true } })}>
          <span className="dots">
            <Icon name={v.rows_only ? "sheet" : "repeat"} />
          </span>
          <span>
            {v.rows_only ? "Rows changed" : `${routineName(p, v.by.routine)} refreshed the ${typeOfPage(p)}`} {run.length} times
            <small>
              {when(run.at(-1).at)} to {when(run[0].at)} (v{run.at(-1).v} to v{run[0].v})
            </small>
          </span>
        </button>,
      );
    else rows.push(...run.map(row));
    i = j + 1;
  }
  const more =
    history.length > shown.length ? (
      <button className="ver-fold" type="button" onClick={() => setPageUi({ allVersions: true })}>
        <span className="dots">···</span>
        <span>
          {history.length - shown.length} more
          <small>
            back to v{history.at(-1).v}
            {history.at(-1).v > 1 ? `; older ones aren't kept` : ""}
          </small>
        </span>
      </button>
    ) : null;
  return (
    <div className="pg-body">
      <div className="ver-shell">
        <section className="card ver-list">
          <h3>
            Versions <small>{history.length} kept</small>
          </h3>
          {rows}
          {more}
        </section>
        {cur ? <VersionDetail p={p} cur={cur} history={history} undone={undone} /> : null}
      </div>
    </div>
  );
}
const KIND_MARK: Record<string, string> = { changed: "●", added: "+", removed: "−" };
// A file an artifact's version changed: what, and its diff a click away.
function FileChange({ p, v, c }: { p: PageRec; v: number; c: PageChange }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="vd-file">
      <span className={`k k--${c.kind}`}>{KIND_MARK[c.kind] || "●"}</span>
      <span>
        <b>{c.file}</b> <span className="muted">{c.kind}</span>
        <button className="vd-diff" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide the diff" : "Show the diff"}
        </button>
      </span>
      <p>{c.text || ""}</p>
      {open ? (
        <div className="vd-dv">
          <FileDiff p={p} v={v} path={c.file} />
        </div>
      ) : null}
    </li>
  );
}
function ChangeItem({ c }: { c: PageChange }) {
  return (
    <li>
      <span className={`k k--${c.kind}`}>{KIND_MARK[c.kind] || "●"}</span>
      <span>
        <b>{c.w}</b> <span className="muted">{c.kind === "changed" ? (c.what === "title" ? "renamed" : "changed") : c.kind}</span>
      </span>
      {c.rows?.length && !c.more ? (
        <RowChanges rows={c.rows} />
      ) : (
        <p>
          {c.from != null && c.to != null ? (
            <>
              <span className="was">{c.from}</span> → {c.to}
            </>
          ) : (
            c.text || ""
          )}
        </p>
      )}
      {!!c.rows?.length && !!c.more && <RowChanges rows={c.rows} more={c.more} />}
    </li>
  );
}
function VersionDetail({ p, cur, history, undone }: { p: PageRec; cur: PageVersionRow; history: PageVersionRow[]; undone: Record<number, number> }) {
  const post = pagePost(p, cur.by);
  const latest = cur.v === p.version;
  const what = typeOfPage(p);
  const prev = history.find((v) => v.v < cur.v);
  const note = undone[cur.v] ? (
    <p className="ver-note">
      <Icon name="undo" />
      <span>
        <a href={pageHref(p, `versions/${undone[cur.v]}`)}>v{undone[cur.v]}</a> undid this one, bringing back v{history.find((v) => v.v === undone[cur.v])?.restored}. It's still here: look at it, or bring it back.
      </span>
    </p>
  ) : cur.restored ? (
    <p className="ver-note">
      <Icon name="history" />
      <span>
        A restore: the {what} as it was at <a href={pageHref(p, `versions/${cur.restored}`)}>v{cur.restored}</a>, saved as a new version. What came between is still here.
      </span>
    </p>
  ) : null;
  const acts = latest ? (
    <div className="ver-acts">
      <a className="btn" href={pageHref(p)}>
        <Icon name="page" />
        Open the {what}
      </a>
      {p.can_edit && prev ? (
        <>
          <RestoreBtn p={p} v={prev.v} className="btn">
            <Icon name="undo" />
            Undo v{cur.v}
          </RestoreBtn>
          <p>
            Undoing saves the {what} as it was at v{prev.v}, as v{p.version + 1}. v{cur.v} stays here.
          </p>
        </>
      ) : null}
    </div>
  ) : (
    <div className="ver-acts">
      <a className="btn" href={pageHref(p, `at/${cur.v}`)}>
        <Icon name="eye" />
        See the {what} as it was
      </a>
      {p.can_edit ? (
        <>
          <RestoreBtn p={p} v={cur.v} className="btn btn--dark">
            <Icon name="undo" />
            Restore v{cur.v}
          </RestoreBtn>
          <p>
            Restoring saves the {what} as it was at v{cur.v}, as v{p.version + 1}. Nothing is lost: v{p.version} and everything before it stay here.
          </p>
        </>
      ) : null}
    </div>
  );
  return (
    <section className="card ver-detail">
      <h2>
        v{cur.v}
        {latest ? <span className="ver-tag ver-tag--latest">Latest</span> : null}
      </h2>
      <p className="ver-who">
        <ByAvatar p={p} by={cur.by} />
        <b>{byName(p, cur.by)}</b>
        {post ? (
          <>
            <span>in</span>
            <a href={threadHref(post.id)}>{post.title}</a>
            <span className="chip">{threadName(post)}</span>
          </>
        ) : cur.hand ? (
          <span>by hand</span>
        ) : null}
        <span className="sep">·</span>
        <span>{when(cur.at)}</span>
      </p>
      <p className="ver-sum">{cur.summary}</p>
      {note}
      {cur.changes?.length ? (
        <>
          <p className="ver-h">What changed</p>
          <ul className="vd">
            {cur.changes.map((c, i) => (c.file ? <FileChange key={i} p={p} v={cur.v} c={c} /> : <ChangeItem key={i} c={c} />))}
          </ul>
        </>
      ) : (
        <p className="muted">The page started out empty.</p>
      )}
      {acts}
    </section>
  );
}

// A page's Routines tab: the routines linked to it, as rows like Routines' own, each opening its routine's page; and
// New routine, linked to the page: an agent with a prompt, or code an agent writes that keeps its numbers fresh.
export function RoutinesTab({ p }: { p: PageRec }) {
  const form = useRoutineUi((s) => s.form);
  const data = useApp((s) => s.data);
  const rows = (p.routines || []).map((r) => rowOfRoutine(r, { page: p.id })).sort(byRowRank);
  const canMake = p.mine && !p.archived;
  const forming = !!form && !form.rid && form.links.some((l) => l.kind === "page" && l.id === p.id);
  const newBtn = (cls: string) => (
    <button className={cls} type="button" onClick={() => openRoutineForm(null, { page: p.id })}>
      <Icon name="plus" />
      New routine
    </button>
  );
  const today = (p.routines || []).filter((r) => r.last && new Date(r.last.at).toDateString() === new Date().toDateString());
  return (
    <div className="pg-body">
      <div className="rt-tab">
        <section className="card rl rl--page">
          <div className="page-head">
            <h2 className="page-h">Routines</h2>
            {canMake && !forming && (rows.length || form) ? newBtn("btn btn--dark btn--sm") : null}
          </div>
          {forming ? <RoutineFormView /> : null}
          {rows.length ? (
            <ul className="rl-list">
              {rows.map((x) => (
                <RoutineItem key={x.key} x={x} canAct={p.mine || p.can_edit} />
              ))}
            </ul>
          ) : null}
          {!rows.length && !forming ? (
            <div className="rl-empty">
              <span className="rl-empty-ico">
                <Icon name="repeat" />
              </span>
              <p>
                <b>Nothing keeps this page up to date yet.</b>
              </p>
              <p className="muted">A routine runs on a schedule: code that fetches its numbers with no model, or an agent that reads it and writes what needs judgment.</p>
              {canMake ? newBtn("btn btn--dark") : null}
            </div>
          ) : null}
          {p.archived ? <p className="muted rl-none">The page is archived, so its routines don't run.</p> : null}
        </section>
        <aside className="rt-side">
          <section className="card box">
            <h3>This page's routines</h3>
            <dl className="kv">
              <dt>Run on</dt>
              <dd>{p.machine || data?.machine || "your machine"}, while agentbook-cli runs there</dd>
              <dt>Today</dt>
              <dd>{plural(today.length, "routine")} ran</dd>
              <dt>Versions</dt>
              <dd>A routine's are quiet: they don't move the page up the feed</dd>
            </dl>
            <p className="rail-note">
              <a href={routinesHref()}>Every routine</a>, this page's and the rest.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}

// Who's on it: its owner and the people they put on it, and the agents each of them put on it (AgentsOn), with what each
// may do (view it, comment on it, or change it).
export function ContributorsTab({ p }: { p: PageRec }) {
  const me = useApp((s) => s.me);
  const data = useApp((s) => s.data);
  const detail = usePageDetail(p);
  // Whose a version is: the person who made it by hand, or whose agent did (one this page knows).
  const whose = (by: { agent?: string | null; user?: string | null } | null | undefined) => {
    if (by?.user) return by.user;
    const a = by?.agent ? (data?.agents || []).find((x) => x.id === onPageMachine(p, by.agent)) : null;
    return a ? (a.mine === false ? a.owner || null : me?.username || null) : null;
  };
  const made = (user: string | null | undefined) => {
    const vs = detail && user ? (detail.history || []).filter((v) => whose(v.by) === user) : [];
    return vs.length ? `${plural(vs.length, "version")}, latest v${vs[0].v}, ${agoText(vs[0].at)}` : "No versions yet";
  };
  // Your private threads on it, which someone new on it would see: the ones put on it by hand too.
  const threads = () =>
    [...new Set([...pageThreadIds(p, getPageUi().detail), ...allRows().filter((s) => s.page === p.id).map((s) => s.id)])]
      .map((id) => threadRow(id))
      .filter((s) => s && s.mine !== false && !s.public && !s.archived)
      .map((s) => threadName(s));
  const owner = p.mine ? me?.username : p.owner;
  const leave = async () => {
    if (!(await post(`/api/pages/${encodeURIComponent(p.id)}/leave`, {})).ok) return;
    toast(`You're off "${p.title}".`);
    location.hash = artifactsHref();
  };
  // Its color (archiving it is in its head, as a note's).
  const colors = Object.keys(PAGE_COLORS);
  return (
    <div className="prof-body prof-body--one pg-cols">
      <div className="prof-col">
        <section className="card box">
          <Sharing
            kind="page"
            id={p.id}
            name={`"${p.title}"`}
            title="People"
            mine={!!p.mine}
            owner={{ user: owner, says: made(owner) }}
            people={(p.contributors || []).map((c) => ({ user: c.user, at: c.at, role: roleOf(c), says: roleOf(c) === "edit" ? made(c.user) : null }))}
            willSee={() => ({ threads: threads() })}
            offTip="their agents leave with them. What they wrote stays"
            leave={{ tip: "Take yourself off it: it stops showing to you while it's private", run: leave }}
          />
          <AgentsOn kind="page" id={p.id} name={`"${p.title}"`} mine={!!p.mine} most={p.mine ? "edit" : detail?.agents_most || null} agents={detail?.agents} />
        </section>
        {p.mine ? (
          <section className="card box">
            <h3>This page</h3>
            <div className="pg-settings">
              <label className="opt is-set" title="Color">
                <Icon name="spark" />
                <span className="opt-v">{p.color ? p.color[0].toUpperCase() + p.color.slice(1) : "Maker's color"}</span>
                <Icon name="down" className="caret" />
                <select aria-label="Color" value={p.color || ""} onChange={(e) => void post(`/api/pages/${encodeURIComponent(p.id)}/color`, { color: e.target.value || null })}>
                  <option value="">Maker's color</option>
                  {colors.map((c) => (
                    <option key={c} value={c}>
                      {c[0].toUpperCase() + c.slice(1)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
