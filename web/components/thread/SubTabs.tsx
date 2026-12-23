// The tabs over a thread's conversation, wherever that shows (its page, the board's open card, its feed card, a page's
// threads column): the thread's own, then one for each of its subthreads (tabsOf in lib/subs.ts). The Workbench has them
// among its editor's tabs instead (views/feed/WbIde.tsx), with the same store of which is open. A subthread's own page has
// its parent's (ParentTabs), and under those its own, when it has any.
// One is open at a time, and what's under them is that one's (on its page and its feed card, what the thread is about and
// its buttons too, not only its conversation and box): a subthread's is SubPane.tsx's.
// One that's archived keeps its tab, greyed and after the others, and is a line among the messages too, where that
// happened (SubLines), which opens the tab. A thread with no subthreads has no tabs. Its agent's background tasks never
// have one: BgTasks.tsx has them.
import { useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import { archivedNow, threadName } from "../../lib/agents.ts";
import { NARROW, setChrome } from "../../lib/chrome.ts";
import { hueVars, plural } from "../../lib/format.ts";
import { markRead } from "../../lib/read.ts";
import { threadPageHref } from "../../lib/route.ts";
import { SUB_KINDS, fullName, inBackground, runs, subAt, tabsOf } from "../../lib/subs.ts";
import type { Sub } from "../../lib/subs.ts";
import type { Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { BgBody, useBgOpen } from "./BgTasks.tsx";
import { showsLive } from "./Live.tsx";
import { KIND_ICON, useSubs } from "./Subs.tsx";

// The tab open on each thread, by its id: a subthread's address, or "" for the thread's own.
const useTabs = create<{ at: Record<string, string> }>(() => ({ at: {} }));
export const pickTab = (thread: string, id: string) => useTabs.setState((s) => ({ at: { ...s.at, [thread]: id } }));
export const leaveTabs = (thread: string) =>
  useTabs.setState((s) => {
    const { [thread]: _, ...at } = s.at;
    return { at };
  });

export interface TabsOn {
  tabs: Sub[];
  // The subthread whose tab is open, or null for the thread's own.
  x: Sub | null;
  pick: (id: string) => void;
  // Where each goes, on a subthread's own page: a link, not what shows under them here.
  href?: (id: string) => string;
}
// A thread's tabs, and the one that's open. Until you pick one, that's its own; but one that needs you, if it did when
// this first showed and the thread itself doesn't. What's open never changes under you.
export function useSubTabs(s: Thread, subs: Sub[], has?: (x: Sub) => boolean): TabsOn {
  const picked = useTabs((st) => st.at[s.id]);
  const [first] = useState(() => (s.effective === "needs" || s.open_questions ? "" : subs.find((x) => x.state === "needs")?.id || ""));
  const at = picked ?? first;
  return {
    tabs: tabsOf(subs, at, has),
    x: at ? subAt(subs, at) : null,
    pick: (id) => {
      pickTab(s.id, id);
      const r = id ? subAt(subs, id)?.thread : null;
      if (r?.unread) void markRead(r.id, { silent: true });
    },
  };
}

// Opens a subthread in its tab where its thread's conversation is on screen, from a line in it or a row of the side
// column. False when it isn't, for the row to open the subthread's page instead.
export function openInTab(thread: string, id: string): boolean {
  const el = document.querySelector<HTMLElement>(`[data-tabs-of="${CSS.escape(thread)}"]`);
  if (!el) return false;
  pickTab(thread, id);
  if (matchMedia(NARROW).matches) setChrome({ drawer: null });
  requestAnimationFrame(() => toTabs(el));
  return true;
}
// Scrolled back up to its tabs, where the page is past them (they stick to its top).
const TOP = 60;
function toTabs(el: HTMLElement) {
  const top = el.getBoundingClientRect().top - TOP;
  if (top < 0) window.scrollBy(0, top);
}

const Dot = ({ needs, on, unread }: { needs: boolean; on: boolean; unread: boolean }) => (needs ? <i className="stab-dot is-needs" title="Needs you" /> : on ? <i className="pulse" title="Working" /> : unread ? <i className="stab-dot is-new" title="Unread" /> : null);
export const SubDot = Dot;

// On a subthread's own page, the tabs of the thread it's under, its own open: each of the others is a link to its page,
// and one with no page (an agent still starting, a person) to its tab on the parent's. `s`: the subthread; `parent`:
// useParent's.
export function ParentTabs({ s, parent, className }: { s: Thread; parent: Thread; className?: string }) {
  // One you sent on the side that isn't a thread yet is a line under what you sent, in the parent's conversation.
  const tabs = tabsOf(useSubs(parent), s.id, (x) => x.kind !== "side" || !!x.thread);
  const x = subAt(tabs, s.id);
  if (!x) return null;
  const href = (id: string) => (!id ? threadPageHref(parent.id) : subAt(tabs, id)?.can.open === "thread" ? threadPageHref(id) : threadPageHref(parent.id, id));
  return <SubTabs s={parent} on={{ tabs, x, pick: () => {}, href }} className={className} />;
}

// Where they stick to the top of a page, something over them carries data-tabs-of (the thread's id): what openInTab finds,
// and how far back the page scrolls as one opens, since a stuck strip's own place doesn't say.
export function SubTabs({ s, on: { tabs, x, pick, href }, className = "" }: { s: Thread; on: TabsOn; className?: string }) {
  const strip = useRef<HTMLDivElement>(null);
  const at = x?.id || "";
  // The open one whole in the strip, which scrolls sideways.
  useLayoutEffect(() => {
    const el = strip.current;
    const tab = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!tab) return;
    const a = el.getBoundingClientRect();
    const b = tab.getBoundingClientRect();
    if (b.left < a.left) el.scrollLeft -= a.left - b.left + 24;
    else if (b.right > a.right) el.scrollLeft += b.right - a.right + 24;
  }, [at, tabs.length]);
  if (!tabs.length) return null;
  const open = (id: string) => () => {
    pick(id);
    const mark = strip.current?.parentElement?.querySelector<HTMLElement>(`[data-tabs-of="${CSS.escape(s.id)}"]`);
    if (mark) requestAnimationFrame(() => toTabs(mark));
  };
  const Tab = href ? "a" : "button";
  const to = (id: string) => (href ? { href: href(id) } : { type: "button" as const, onClick: open(id) });
  return (
    <div className={`stabs ${className}`} role="tablist" aria-label="Subthreads" ref={strip} data-sub-tabs={s.id}>
      <Tab className={`stab${x && s.unread ? " is-unread" : ""}`} role="tab" aria-selected={!x} data-sub-tab="" title={href ? s.title : undefined} style={hueVars(s.agent)} {...to("")}>
        <Avatar agent={s.agent} size="av--xs" />
        <span>{s.label || threadName(s)}</span>
        <Dot needs={s.effective === "needs"} on={showsLive(s)} unread={!!x && !!s.unread} />
      </Tab>
      {tabs.map((y) => {
        const off = !!y.thread && archivedNow(y.thread);
        return (
          <Tab key={y.id} className={`stab${off ? " is-archived" : y !== x && y.thread?.unread ? " is-unread" : ""}`} role="tab" aria-selected={y === x} data-sub-tab={y.id} title={`${SUB_KINDS[y.kind]} · ${fullName(y)}`} style={hueVars(y.thread?.agent || s.agent)} {...to(y.id)}>
            {y.person ? <PersonAvatar who={y.person.who} size="av--xs" /> : y.thread ? <Avatar agent={y.thread.agent} size="av--xs" /> : <Icon name={KIND_ICON[y.kind]} />}
            <span>{y.name}</span>
            {off ? (
              <i className="stab-off" title="Archived">
                <Icon name="archive" />
              </i>
            ) : (
              <Dot needs={y.state === "needs"} on={runs(y)} unread={y !== x && !!y.thread?.unread} />
            )}
          </Tab>
        );
      })}
    </div>
  );
}

// Those that are over, a line each in the conversation; many at once, one line that opens to them. A subagent's opens in
// place, where there's something to show; a thread of its own's, in a tab.
const FEW = 3;
const ENDED: Partial<Record<Sub["state"], string>> = { done: "finished", failed: "failed", stopped: "stopped" };
const lineOf = (x: Sub) => `${SUB_KINDS[x.kind]} ${x.thread ? "archived" : ENDED[x.state] || "ended"}: ${x.title}`;
export function SubLines({ s, list }: { s: Thread; list: Sub[] }) {
  const [all, setAll] = useState(false);
  if (list.length > FEW && !all) {
    const agents = list.every((x) => x.kind === "subagent");
    return (
      <button className="sline" type="button" data-sub-lines={list.length} aria-expanded={false} onClick={() => setAll(true)}>
        <Icon name={agents ? KIND_ICON.subagent : KIND_ICON.side} />
        <span>
          {plural(list.length, agents ? "subagent" : "subthread")} {agents && list.every((x) => x.state === "done") ? "finished" : "ended"}
        </span>
        <Icon name="down" />
      </button>
    );
  }
  return (
    <>
      {list.map((x) =>
        inBackground(x) ? (
          <BgLine key={x.id} s={s} x={x} />
        ) : (
          <button key={x.id} className="sline" type="button" data-sub-line={x.id} title={x.title} onClick={() => openInTab(s.id, x.id)}>
            <Icon name={KIND_ICON[x.kind]} />
            <span>{lineOf(x)}</span>
          </button>
        ),
      )}
    </>
  );
}
function BgLine({ s, x }: { s: Thread; x: Sub }) {
  const [open, toggle] = useBgOpen(s.id, x);
  const opens = !!x.can.open || !!x.result;
  const cls = `sline${x.state === "failed" ? " err" : ""}`;
  const line = (
    <>
      <Icon name={KIND_ICON[x.kind]} />
      <span>
        {lineOf(x)}
        {!open && x.state === "failed" && x.result ? ` · ${x.result}` : ""}
      </span>
    </>
  );
  if (!opens)
    return (
      <p className={cls} data-sub-line={x.id} title={x.title}>
        {line}
      </p>
    );
  return (
    <>
      <button className={cls} type="button" aria-expanded={open} data-sub-line={x.id} title={x.title} onClick={toggle}>
        {line}
        <Icon name="down" className="chev" />
      </button>
      {open && (
        <div className="sline-b" data-sub-open={x.id}>
          <BgBody s={s} x={x} />
        </div>
      )}
    </>
  );
}
