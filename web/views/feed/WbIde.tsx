// The Workbench's parts that make it an IDE (Workbench.tsx lays them out), as VS Code, Zed and Cursor lay out a
// project (mockups/workbench-ide):
// - the right sidebar's tabs: Details, Changes and Needs you;
// - the editor's tabs: the threads you opened, and a thread's files, commits and preview. A click opens one in the
//   peek tab (its name in italics), which the next click replaces; a double click, on the tab or its row, keeps it, as
//   VS Code's preview tabs do. A new thread has a tab too, which becomes the start and then its thread, in place. The
//   tabs, the one showing and the peek one are kept in this browser (wbTabs, wbEd, wbPeek); the open thread is still
//   the address's, and the tab showing is always one of its. The open thread's subthreads have tabs too, after its
//   own, for as long as it's open: the tabs that were over its conversation (SubTabs.tsx), whose store still says which
//   is open, so a line in the conversation (openInTab) or one that needs you opens its tab here;
// - its Changes tab: the open thread's files and commits, each opening in a tab, with its diff;
// - the panel under the editor: the thread's terminal and its steps.
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { archivedNow } from "../../lib/agents.ts";
import { hueVars } from "../../lib/format.ts";
import { plural } from "../../lib/format.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { readPref, setPref, usePref } from "../../lib/hooks.ts";
import { threadRow, useApp } from "../../lib/store.ts";
import { showsAsLive, showsAsNeeds } from "../../lib/sub-status.ts";
import { pickChanges } from "../../lib/thread.ts";
import type { ChangedFile, LaunchRow as Launch, Step, Thread, ThreadDetail } from "../../lib/types.ts";
import { SUB_KINDS, fullName, runs } from "../../lib/subs.ts";
import { Avatar, PersonAvatar } from "../../components/Avatar.tsx";
import { SubDot } from "../../components/thread/SubTabs.tsx";
import type { TabsOn } from "../../components/thread/SubTabs.tsx";
import { KIND_ICON } from "../../components/thread/Subs.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { IconName } from "../../components/Icon.tsx";
import { ChgNotes, ChgSize, ChgTags, DiffView, PathParts, fetchDiff, useDiffThread, useDiffs, writable } from "../../components/thread/diff-view.tsx";
import { StepsSection } from "../../components/thread/Sections.tsx";
import { TermPane } from "../../components/thread/TermDock.tsx";
import type { ThreadX } from "../../components/thread/types.ts";

/* ---------- how a thread is going ---------- */
export type Lane = "needs" | "live" | "idle" | "done";
export const LANES: [Lane, string][] = [
  ["needs", "Needs you"],
  ["live", "Working"],
  ["idle", "Idle"],
  ["done", "Done"],
];
export const needsYou = (t: Thread) => showsAsNeeds(t) || (t.open_questions || 0) > 0;
export const laneOf = (t: Thread): Lane => (needsYou(t) ? "needs" : showsAsLive(t) ? "live" : t.finished || t.archived || t.effective === "done" ? "done" : "idle");

/* ---------- the editor's tabs ---------- */
// Which start each thread opened here came from (Workbench's WbLaunch), for it to show as that, and its tab to have
// your first line as its name, until its conversation is in.
export const startOf = new Map<string, Launch>();
export const startTitle = (l: Launch) => plainMentions((l.prompt || "").split("\n")[0]) || "New thread";

// A tab: a thread ("t", its id, or "new", or "launch:<id>" while one starts), one of its files ("f", in the changes it
// was opened from), one of its commits ("c"), its preview ("p") or one of its subthreads ("s", by its address under
// it; never kept in the list, which only its thread's tab is).
export interface EdTab {
  k: "t" | "f" | "c" | "p" | "s";
  id: string;
  path?: string;
  sha?: string;
  scope?: string;
  sub?: string;
}
export const edKey = (x: EdTab) => (x.k === "f" ? `f:${x.id}|${x.path}` : x.k === "c" ? `c:${x.id}|${x.sha}` : x.k === "s" ? `s:${x.id}|${x.sub}` : `${x.k}:${x.id}`);
// The tab of a thread a subthread's tab is under, for where the next tab goes and which closes with it.
const listed = (k: string) => (k.startsWith("s:") ? `t:${k.slice(2, k.indexOf("|"))}` : k);
const TABS = "wbTabs";
const ON = "wbEd";
const PEEK = "wbPeek";
// More than this and the oldest ones go, the one showing never.
const MAX_TABS = 12;
const tabsNow = () => readPref<EdTab[]>(TABS, []).filter((x) => x && typeof x.id === "string" && x.k);
const putAt = <T,>(list: T[], i: number, v: T) => list.map((x, j) => (j === i ? v : x));
const starting = (x: EdTab | undefined) => !!x && x.k === "t" && (x.id === "new" || x.id.startsWith("launch:"));

export function useEd(): { tabs: EdTab[]; on: string; peek: string } {
  const [tabs] = usePref<EdTab[]>(TABS, []);
  const [on] = usePref(ON, "");
  const [peek] = usePref(PEEK, "");
  return { tabs: tabs.filter((x) => x && typeof x.id === "string" && x.k), on, peek };
}
// The tab showing, when it's one of the open thread's; else the thread's own.
export function useEdOn(id: string): EdTab {
  const { tabs, on } = useEd();
  if (on.startsWith(`s:${id}|`)) return { k: "s", id, sub: on.slice(id.length + 3) };
  return tabs.find((x) => edKey(x) === on && x.id === id) || { k: "t", id };
}

// Open a tab: the one it's in already, or the peek tab in its place, or a new one after the one showing. `keep`: not as
// the peek tab. A new thread's tab, and a start's, becomes the start or the thread that follows, where it is.
export function openEd(tab: EdTab, keep = false) {
  let tabs = tabsNow();
  const on = listed(readPref(ON, ""));
  let peek = readPref(PEEK, "");
  const k = edKey(tab);
  const at = tabs.findIndex((x) => edKey(x) === on);
  // A thread's file, commit or preview opens beside its conversation, which stays.
  if (tab.k !== "t" && peek === `t:${tab.id}`) peek = "";
  if (tabs.some((x) => edKey(x) === k)) {
    if (keep && peek === k) peek = "";
  } else if (starting(tabs[at]) && tab.k === "t" && tab.id !== "new") {
    tabs = putAt(tabs, at, tab);
    if (peek === on) peek = keep ? "" : k;
  } else {
    const pi = tabs.findIndex((x) => edKey(x) === peek);
    if (pi >= 0 && !keep) tabs = putAt(tabs, pi, tab);
    else tabs = [...tabs.slice(0, at + 1), tab, ...tabs.slice(at + 1)];
    if (!keep) peek = k;
    while (tabs.length > MAX_TABS) tabs.splice(tabs.findIndex((x) => edKey(x) !== k), 1);
  }
  setPref(TABS, tabs);
  setPref(PEEK, peek);
  setPref(ON, k);
}
// The open thread changed (the list, ↑ ↓, the address): its tab shows, unless one of its tabs does already.
export function syncEd(id: string) {
  const on = tabsNow().find((x) => edKey(x) === listed(readPref(ON, "")));
  if (on && on.id === id) return;
  openEd({ k: "t", id }, id === "new");
}
// Tabs of a new thread or a start, other than the one open: they're done with.
export function pruneEd(current: string) {
  const tabs = tabsNow();
  const keep = tabs.filter((x) => !starting(x) || x.id === current);
  if (keep.length !== tabs.length) setPref(TABS, keep);
}
export function keepEd(k: string) {
  if (readPref(PEEK, "") === k) setPref(PEEK, "");
}
export const showEd = (k: string) => setPref(ON, k);
// Which subthread the open thread's store says is open (a line in its conversation, one that needs you), on its tabs:
// that one's tab, or its own again where one of its subthreads' showed.
export function subShown(id: string, sub: string) {
  const on = readPref(ON, "");
  if (sub) {
    const k = edKey({ k: "s", id, sub });
    if (on !== k) setPref(ON, k);
  } else if (on.startsWith(`s:${id}|`)) setPref(ON, `t:${id}`);
}
// Close a tab. The one to show instead, when it was showing (the next, else the one before), or null for none.
export function closeEd(k: string): EdTab | null | undefined {
  const tabs = tabsNow();
  const i = tabs.findIndex((x) => edKey(x) === k);
  if (i < 0) return undefined;
  const rest = tabs.filter((_, j) => j !== i);
  setPref(TABS, rest);
  if (readPref(PEEK, "") === k) setPref(PEEK, "");
  if (listed(readPref(ON, "")) !== k) return undefined;
  const next = rest[i] || rest[i - 1] || null;
  setPref(ON, next ? edKey(next) : "");
  return next;
}

const base = (p = "") => p.split("/").pop() || p;
function TabName({ x, on }: { x: EdTab; on: boolean }) {
  const t = useApp((st) => (x.k === "t" && x.id !== "new" && !x.id.startsWith("launch:") ? threadRow(x.id, st) : undefined));
  const l = useApp((st) => (x.id.startsWith("launch:") ? (st.data?.launches || []).find((y) => y.id === x.id.slice(7)) : undefined));
  const first = startOf.get(x.id);
  const said = useApp((st) => !!(st.open?.id === x.id && st.open.detail?.messages?.length));
  const name = x.k === "f" ? base(x.path) : x.k === "c" ? (x.sha || "").slice(0, 7) : x.k === "p" ? "Preview" : x.id === "new" ? "New thread" : l ? startTitle(l) : first && !said ? startTitle(first) : t?.title || t?.label || "Thread";
  return <span className={on ? "wb-tn wb-title" : "wb-tn"}>{name}</span>;
}
function TabDot({ id }: { id: string }) {
  const lane = useApp((st) => {
    const t = threadRow(id, st);
    return t ? laneOf(t) : "";
  });
  return lane === "needs" || lane === "live" ? <i className={`wb-tdot wb-tdot--${lane}`} role="img" aria-label={lane === "needs" ? "Needs you" : "Working"} /> : null;
}

const TAB_ICON: Record<EdTab["k"], IconName> = { t: "comment", f: "file", c: "commit", p: "globe", s: "comment" };
// The tabs over the editor. `pick`: show one (Workbench opens its thread); `close`: shut one. `subs`: the open thread
// and its subthreads' tabs, which follow its own, have no ×, and say whether each works, needs you or has news.
export function EdTabs({ pick, close, acts, subs }: { pick: (x: EdTab) => void; close: (k: string) => void; acts?: ReactNode; subs?: { s: Thread; on: TabsOn } }) {
  const { tabs, on, peek } = useEd();
  const box = useRef<HTMLDivElement>(null);
  // The tab showing stays in view.
  useEffect(() => {
    box.current?.querySelector<HTMLElement>(".wb-etab.is-on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [on, tabs.length]);
  const kids = subs?.on.tabs || [];
  const parent = kids.length ? subs?.s.id : undefined;
  return (
    <div className="wb-etabs" data-tabs-of={subs?.s.id} data-sub-tabs={parent}>
      <div className="wb-etabs-in" role="tablist" aria-label="Tabs" ref={box}>
        {tabs.map((x) => {
          const k = edKey(x);
          const isOn = k === on;
          const own = x.k === "t" && x.id === parent;
          return [
            <div key={k} className={`wb-etab${isOn ? " is-on" : ""}${k === peek ? " is-peek" : ""}`} data-ed={k} title={x.k === "f" ? x.path : undefined}>
              <button
                className="wb-etab-b"
                type="button"
                role="tab"
                aria-selected={isOn}
                data-sub-tab={own ? "" : undefined}
                onClick={() => {
                  if (own) subs?.on.pick("");
                  pick(x);
                }}
                onDoubleClick={() => keepEd(k)}
              >
                <Icon name={TAB_ICON[x.k]} />
                <TabName x={x} on={isOn} />
              </button>
              {x.k === "t" && !starting(x) ? <TabDot id={x.id} /> : null}
              <button className="wb-etab-x" type="button" aria-label="Close" title="Close" onClick={() => close(k)}>
                <Icon name="x" />
              </button>
            </div>,
            ...(own && subs
              ? kids.map((y) => {
                  const sk = edKey({ k: "s", id: x.id, sub: y.id });
                  const off = !!y.thread && archivedNow(y.thread);
                  const subOn = sk === on;
                  return (
                    <div key={sk} className={`wb-etab wb-etab--sub${subOn ? " is-on" : ""}${off ? " is-archived" : ""}`} data-ed={sk} style={hueVars(y.thread?.agent || subs.s.agent)}>
                      <button className="wb-etab-b" type="button" role="tab" aria-selected={subOn} data-sub-tab={y.id} title={`${SUB_KINDS[y.kind]} · ${fullName(y)}`} onClick={() => {
                          subs.on.pick(y.id);
                          pick({ k: "s", id: x.id, sub: y.id });
                        }}>
                        {y.person ? <PersonAvatar who={y.person.who} size="av--xs" /> : y.thread ? <Avatar agent={y.thread.agent} size="av--xs" /> : <Icon name={KIND_ICON[y.kind]} />}
                        <span className={subOn ? "wb-tn wb-title" : "wb-tn"}>{y.name}</span>
                      </button>
                      {off ? (
                        <i className="stab-off" title="Archived">
                          <Icon name="archive" />
                        </i>
                      ) : (
                        <SubDot needs={y.state === "needs"} on={runs(y)} unread={!subOn && !!y.thread?.unread} />
                      )}
                    </div>
                  );
                })
              : []),
          ];
        })}
      </div>
      {acts}
    </div>
  );
}

/* ---------- the right sidebar's tabs ---------- */
export type WbView = "details" | "changes" | "needs";
// Which is on, kept in this browser. A view of the strip these replaced ("threads") is Details.
export function useWbView(): [WbView, (v: WbView) => void] {
  const [kept, keep] = usePref<string>("wbView", "details");
  return [kept === "changes" || kept === "needs" ? kept : "details", keep];
}
// `files`: how many the open thread changed; `needs`: how many threads need you.
export function WbViews({ view, pick, files, needs, close }: { view: WbView; pick: (v: WbView) => void; files: number; needs: number; close: () => void }) {
  const tabs: [WbView, string, number][] = [
    ["details", "Details", 0],
    ["changes", "Changes", files],
    ["needs", "Needs you", needs],
  ];
  return (
    <div className="wb-ptabs">
      <div className="wb-ptabs-in" role="tablist">
        {tabs.map(([k, label, n]) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} data-wb-view={k} className={view === k ? "is-on" : undefined} onClick={() => pick(k)}>
            {label}
            {n ? <span className={`wb-pn${k === "needs" ? " wb-pn--sun" : ""}`}>{n}</span> : null}
          </button>
        ))}
      </div>
      <span className="wb-pacts">
        <button className="icon-btn" type="button" title="Close" aria-label="Close" onClick={close}>
          <Icon name="x" />
        </button>
      </span>
    </div>
  );
}

/* ---------- the Changes tab ---------- */
const KIND: Record<string, [string, string]> = { create: ["A", "Added"], delete: ["D", "Deleted"] };
const kindOf = (f: ChangedFile): [string, string] => KIND[f.kind] || ["M", "Changed"];
// The open thread's changes as a list: its turn or its whole session, its files (a file's name, then its folder), then
// its commits. Each opens in a tab.
export function WbChanges({ s, picked }: { s: ThreadDetail; picked?: () => void }) {
  const c = useApp((st) => (st.open?.id === s.id ? st.open.chg : null));
  const { on } = useEd();
  if (!c) return <p className="wb-note muted">Loading…</p>;
  const latest = String(c.latest);
  const now = s.effective === "working" ? "Current turn" : "Last turn";
  const seg = c.turns ? (
    <div className="wb-seg" role="group" aria-label="Scope">
      {[
        [latest, now],
        ["all", "Whole session"],
      ].map(([v, label]) => (
        <button key={v} type="button" className={c.scope === v ? "is-on" : undefined} aria-pressed={c.scope === v} data-chg-scope={v} onClick={() => pickChanges(v)}>
          {label}
        </button>
      ))}
    </div>
  ) : null;
  const t = c.totals;
  const open = (tab: EdTab, keep = false) => {
    openEd(tab, keep);
    picked?.();
  };
  const row = (f: ChangedFile) => {
    const tab: EdTab = { k: "f", id: s.id, path: f.path, scope: c.scope };
    const k = edKey(tab);
    const [mark, said] = kindOf(f);
    const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "";
    return (
      <button key={`${f.path}|${f.at}`} type="button" className={`wb-frow${on === k ? " is-on" : ""}`} data-wb-file={f.path} title={f.path} onClick={() => open(tab)} onDoubleClick={() => open(tab, true)}>
        <span className={`wb-fk wb-fk--${mark}`} title={said} aria-label={said}>
          {mark}
        </span>
        <span className="wb-fn">{base(f.path)}</span>
        <span className="wb-fd">{dir}</span>
        {f.nodiff ? null : <ChgSize add={f.add} del={f.del} />}
      </button>
    );
  };
  return (
    <div className="wb-chg">
      {seg}
      {t.files ? (
        <p className="wb-chg-n">
          {plural(t.files, "file")} <ChgSize add={t.add} del={t.del} />
        </p>
      ) : null}
      {!c.files.length && !c.commits.length ? <p className="wb-note muted">Nothing changed.</p> : null}
      {c.files.filter((f) => !f.elsewhere).map(row)}
      {c.files.some((f) => f.elsewhere) ? <p className="wb-chg-sub">Outside the thread's folder</p> : null}
      {c.files.filter((f) => f.elsewhere).map(row)}
      {c.commits.length ? <p className="wb-chg-sub">{c.commits.length === 1 ? "Commit" : "Commits"}</p> : null}
      {c.commits.map((x) => {
        const tab: EdTab = { k: "c", id: s.id, sha: x.sha };
        return (
          <button key={x.sha} type="button" className={`wb-frow${on === edKey(tab) ? " is-on" : ""}`} data-wb-commit={x.sha} onClick={() => open(tab)} onDoubleClick={() => open(tab, true)}>
            <Icon name="commit" />
            <span className="wb-fn">{x.subject}</span>
            <code className="wb-fd">{x.short}</code>
          </button>
        );
      })}
    </div>
  );
}

// A file of the open thread, in a tab: what changed in it, from the changes it was opened from. Its lines take comments
// to the thread, as on its page.
export function WbFile({ s, tab }: { s: ThreadDetail; tab: EdTab }) {
  useDiffThread(s.id);
  const c = useApp((st) => (st.open?.id === s.id ? st.open.chg : null));
  const path = tab.path || "";
  const scope = tab.scope || c?.scope || "all";
  const f = c && c.scope === scope ? c.files.find((x) => x.path === path) || null : null;
  const key = `f:${scope}|${path}|${f?.at ?? ""}|${f?.edits ?? ""}`;
  const d = useDiffs((x) => x.diffs[key]);
  useEffect(() => {
    if (!f?.nodiff) void fetchDiff(s.id, key, `/changes/file?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`);
  }, [key, s.id]);
  const can = writable(s as unknown as ThreadX);
  return (
    <div className="wb-doc wb-file">
      <div className="wb-file-h">
        <span className="chg-path">
          <PathParts p={path} />
        </span>
        {f ? <ChgTags f={f} /> : null}
        {f && !f.nodiff ? <ChgSize add={f.add} del={f.del} /> : null}
      </div>
      {f ? <ChgNotes f={f} /> : null}
      <DiffView f={f?.nodiff ? f : d} at={can ? `f:${path}` : null} thread={s.id} />
    </div>
  );
}
// A commit of the open thread, in a tab: each file it changed, with its diff.
export function WbCommit({ s, tab }: { s: ThreadDetail; tab: EdTab }) {
  useDiffThread(s.id);
  const sha = tab.sha || "";
  const key = `c:${sha}`;
  const d = useDiffs((x) => x.diffs[key]);
  const c = useApp((st) => (st.open?.id === s.id ? st.open.chg?.commits.find((x) => x.sha === sha) : null));
  useEffect(() => {
    void fetchDiff(s.id, key, `/commits/${encodeURIComponent(sha)}`);
  }, [key, s.id]);
  const can = writable(s as unknown as ThreadX);
  return (
    <div className="wb-doc wb-file">
      <div className="wb-file-h">
        <code className="sha">{c?.short || sha.slice(0, 7)}</code>
        <span className="chg-path">{c?.subject}</span>
      </div>
      {!d || d.error ? (
        <DiffView f={d} />
      ) : (
        (d.files || []).map((f) => (
          <div key={f.path}>
            <p className="dv-file">
              <span className="chg-path">
                <PathParts p={f.path} />
              </span>
              <ChgTags f={f} />
              <ChgSize add={f.add} del={f.del} />
            </p>
            <DiffView f={f} at={can ? `c:${sha}|${f.path}` : null} thread={s.id} />
          </div>
        ))
      )}
    </div>
  );
}

/* ---------- the panel under the editor ---------- */
export type PTab = "terminal" | "steps";
// Its terminal (a shell in its folder, its owner's: not one in the cloud or with no folder) and its steps. Dragged
// taller by its top edge, and on a phone a sheet from the bottom with Maximize.
export function WbPanel({ s, local, steps, tab, setTab, close, big, setBig }: { s: ThreadDetail; local: boolean; steps: Step[]; tab: PTab; setTab: (t: PTab) => void; close: () => void; big: boolean; setBig: (on: boolean) => void }) {
  const [h, setH] = usePref("wbPanelH", 240);
  const box = useRef<HTMLElement>(null);
  const tabs: [PTab, string, number][] = [...(local ? ([["terminal", "Terminal", 0]] as [PTab, string, number][]) : []), ["steps", "Steps", steps.filter((x) => x.kind === "tool").length]];
  const on = tabs.some(([k]) => k === tab) ? tab : tabs[0][0];
  const t = s as unknown as ThreadX;
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    const y0 = e.clientY;
    let next = h;
    document.body.classList.add("wb-dragging-y");
    const move = (ev: PointerEvent) => {
      next = Math.round(Math.max(120, Math.min(innerHeight * 0.75, h + y0 - ev.clientY)));
      box.current?.style.setProperty("--wb-panel", `${next}px`);
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      document.body.classList.remove("wb-dragging-y");
      setH(next);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
  };
  return (
    <section className={`wb-panel${big ? " is-big" : ""}`} ref={box} style={{ "--wb-panel": `${h}px` } as React.CSSProperties} aria-label="Panel">
      <div className="wb-grip wb-grip--panel" role="separator" aria-orientation="horizontal" aria-label="Resize the panel" onPointerDown={drag} onDoubleClick={() => setH(240)} />
      <div className="wb-ptabs" role="tablist">
        {tabs.map(([k, label, n]) => (
          <button key={k} type="button" role="tab" aria-selected={on === k} data-wb-ptab={k} className={on === k ? "is-on" : undefined} onClick={() => setTab(k)}>
            {label}
            {n ? <span className="wb-pn">{n}</span> : null}
          </button>
        ))}
        <span className="wb-pacts">
          <button className="icon-btn" type="button" title={big ? "Restore" : "Maximize"} aria-label={big ? "Restore" : "Maximize"} onClick={() => setBig(!big)}>
            <Icon name={big ? "restore" : "maximize"} />
          </button>
          <button className="icon-btn" type="button" title="Close" aria-label="Close the panel" onClick={close}>
            <Icon name="x" />
          </button>
        </span>
      </div>
      <div className={`wb-pbody wb-pbody--${on}`}>{on === "terminal" ? <TermPane s={t} /> : <StepsSection s={s} all={steps} canWrite={writable(t)} cut={200} />}</div>
    </section>
  );
}
