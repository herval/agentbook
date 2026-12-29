// The tabs over a thread's conversation, wherever that shows (its page, the board's open card, its feed card, a page's
// threads column): the thread's own, then one for each of its subthreads (tabsOf in lib/subs.ts). The Workbench has them
// among its editor's tabs instead (views/feed/WbIde.tsx), with the same store of which is open. Subthreads are one level: a
// subthread's own page has its parent's (ParentTabs), and what it starts is among those.
// One is open at a time, and what's under them is that one's (on its page and its feed card, what the thread is about and
// its buttons too, not only its conversation and box): a subthread's is SubPane.tsx's.
// One that's archived keeps its tab, greyed and after the others, and is a line among the messages too, where that
// happened (SubLines), which opens the tab. A thread with no subthreads has no tabs. Its agent's background tasks never
// have one: BgTasks.tsx has them.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { HTMLAttributes, RefObject } from "react";
import { create } from "zustand";
import { archivedNow, threadName } from "../../lib/agents.ts";
import { NARROW, setChrome, useChrome } from "../../lib/chrome.ts";
import { hueVars, plural } from "../../lib/format.ts";
import { getDraft } from "../../lib/hooks.ts";
import { markRead } from "../../lib/read.ts";
import { threadPageHref } from "../../lib/route.ts";
import { toEnd } from "../../lib/scroll.ts";
import { SUB_KINDS, fullName, inBackground, latestOf, latestTab, needsTab, runs, subAt, tabsOf } from "../../lib/subs.ts";
import type { Sub } from "../../lib/subs.ts";
import type { Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { RunBand, isRun } from "../pipelines/RunRow.tsx";
import type { Run } from "../pipelines/RunRow.tsx";
import { keyAt, tabOf } from "../pipelines/row.ts";
import { BgBody, useBgOpen } from "./BgTasks.tsx";
import { showsLive } from "./Live.tsx";
import { useSideRead } from "./side-read.ts";
import { stagedOf } from "./staged.tsx";
import { KIND_ICON, useSubs } from "./Subs.tsx";

// The tab you picked on each thread, by its id: a subthread's address, or "" for the thread's own. Each pick is a new one,
// the same tab's again too, which the Workbench may be showing a file over.
interface Picked {
  id: string;
}
const useTabs = create<{ at: Record<string, Picked> }>(() => ({ at: {} }));
export const pickTab = (thread: string, id: string) => useTabs.setState((s) => ({ at: { ...s.at, [thread]: { id } } }));
export const leaveTabs = (thread: string) =>
  useTabs.setState((s) => {
    const { [thread]: _, ...at } = s.at;
    return { at };
  });

export interface TabsOn {
  tabs: Sub[];
  // The subthread whose tab is open, or null for the thread's own.
  x: Sub | null;
  // The last pick, when you made one: else what's open is so by itself.
  picked?: Picked;
  pick: (id: string) => void;
  // Where each goes, on a subthread's own page: a link, or null for one that shows under them here.
  href?: (id: string) => string | null;
}
// A thread's tabs, and the one that's open. Until you pick one, that's the one that needed you as this first showed, else
// the one with the latest message then (latestTab). What's open never changes under you.
export function useSubTabs(s: Thread, all: Sub[]): TabsOn {
  const subs = all.filter((x) => !x.above);
  // A pipeline's run opens on all of it, whichever step is at work.
  const [first] = useState(() => (s.pipeline ? "" : latestTab(s, subs)));
  return useTabsAt(s, subs, first);
}
// Whether a thread's box has something you haven't sent.
const unsent = (id: string | undefined) => !!id && (!!getDraft(`c:${id}`).trim() || stagedOf(`c:${id}`).length > 0);
// A feed card's, on its `card`: as a thread's, but the one you left something unsent in goes first. The card stays there
// for hours, so a later message opens its tab too, over one you picked before that as well: only while you can't see it
// (the card is below the screen, or the page is hidden) and have nothing unsent in the box it shows. One above the screen
// waits, as what you're reading would move. While you search, the thread's own is open, whose words are what's found,
// unless one needs you. `has`: which have a tab.
export function useCardTabs(s: Thread, all: Sub[], has: (x: Sub) => boolean): TabsOn & { card: RefObject<HTMLElement | null> } {
  const subs = all.filter((x) => !x.above);
  const card = useRef<HTMLElement>(null);
  const searching = useChrome((c) => !!c.q);
  const now = latestOf(s, subs);
  const [first, setFirst] = useState(() => (unsent(s.id) ? "" : (subs.find((x) => unsent(x.thread?.id))?.id ?? now.id)));
  const on = useTabsAt(s, subs, searching ? needsTab(s, subs) : first, has);
  const { picked } = on;
  const box = on.x ? on.x.thread?.id : s.id;
  // The latest message as this tab was opened or picked: only a later one moves the card.
  const latest = `${now.id}|${now.at}`;
  const seen = useRef(latest);
  useEffect(() => void (seen.current = latest), [picked]);
  useEffect(() => {
    if (!picked && first === now.id) seen.current = latest;
    const el = card.current;
    if (!el || seen.current === latest) return;
    const turn = () => {
      const { top } = el.getBoundingClientRect();
      if (top < 0 || (top < innerHeight && !document.hidden) || el.querySelector("form:focus-within") || unsent(box)) return;
      seen.current = latest;
      setFirst(now.id);
      if (picked) leaveTabs(s.id);
    };
    const io = new IntersectionObserver(turn);
    io.observe(el);
    document.addEventListener("visibilitychange", turn);
    // A hidden page's observers wait until it shows.
    if (document.hidden) turn();
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", turn);
    };
  }, [latest, picked, first, box]);
  return { ...on, card };
}
function useTabsAt(s: Thread, subs: Sub[], first: string, has?: (x: Sub) => boolean): TabsOn {
  const picked = useTabs((st) => st.at[s.id]);
  const at = picked ? picked.id : first;
  return {
    tabs: tabsOf(subs, at, has),
    x: at ? subAt(subs, at) : null,
    picked,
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
  atItsEnd(el);
  return true;
}
// A tab opens at its end, where its latest is and its box is under it. On a thread's page that's the window's to scroll;
// the Workbench, the board's open card and a page's threads column scroll their own, and a feed card stays where it is.
function atItsEnd(el: HTMLElement | null) {
  const card = el?.closest<HTMLElement>(".thread-page .post--full");
  if (card) requestAnimationFrame(() => toEnd(card));
}

const Dot = ({ needs, on, unread }: { needs: boolean; on: boolean; unread: boolean }) => (needs ? <i className="stab-dot is-needs" title="Needs you" /> : on ? <i className="pulse" title="Working" /> : unread ? <i className="stab-dot is-new" title="Unread" /> : null);
export const SubDot = Dot;

// On a subthread's own page, the tabs of the thread it's under, its own open: each of the others is a link to its page,
// and one with no page (an agent still starting, a person) to its tab on the parent's. The people who wrote on the
// subthread itself (`on`, its own tabs) come right after it, and open here. `s`: the subthread; `parent`: useParent's.
export function ParentTabs({ s, parent, on, className }: { s: Thread; parent: Thread; on: TabsOn; className?: string }) {
  // One you sent on the side that isn't a thread yet is a line under what you sent, in that conversation.
  const tabs = tabsOf(useSubs(parent), s.id, (x) => x.kind !== "side" || !!x.thread);
  const self = subAt(tabs, s.id);
  // A pipeline's run's row of faces, whose steps its row in the lists doesn't have.
  const run = useSideRead(parent.pipeline ? parent : null, 1)?.rec;
  if (parent.pipeline) return isRun(run) ? <StepOf run={run} step={s.id} /> : null;
  if (!self) return <SubTabs s={s} on={on} className={className} />;
  // Someone may have written on the parent too: this one's go by its id and theirs.
  const here = new Map(on.tabs.map((y) => [`${s.id}/${y.id}`, y]));
  const mine = [...here].map(([id, y]) => ({ ...y, id }));
  const i = tabs.indexOf(self) + 1;
  const href = (id: string) => (!id ? threadPageHref(parent.id, parent.id) : id === self.id || here.has(id) ? null : subAt(tabs, id)?.can.open === "thread" ? threadPageHref(id) : threadPageHref(parent.id, id));
  return <SubTabs s={parent} on={{ tabs: [...tabs.slice(0, i), ...mine, ...tabs.slice(i)], x: mine.find((y) => here.get(y.id) === on.x) || self, pick: (id) => on.pick(here.get(id)?.id || ""), href }} className={className} />;
}

// One of them: a link where it goes to another page, else a button.
const Tab = ({ href, onClick, ...p }: HTMLAttributes<HTMLElement> & { href?: string | null }) => (href ? <a role="tab" href={href} {...p} /> : <button type="button" role="tab" onClick={onClick} {...p} />);

// Where one can open from a line or a row (openInTab), something by them carries data-tabs-of, the thread's id.
export function SubTabs(p: { s: Thread; on: TabsOn; className?: string }) {
  return isRun(p.s) ? <RunTabs s={p.s} on={p.on} /> : <Tabs {...p} />;
}
// A pipeline's run has its row of faces for tabs. `stick`: with the strip that stays as you scroll past that.
export const RunTabs = ({ s, on, stick }: { s: Run; on: TabsOn; stick?: boolean }) => (
  <RunBand s={s} at={keyAt(s.pipeline, on.picked?.id)} stick={stick} pick={(key) => on.pick(key ? tabOf(s.pipeline, key) : "")} />
);
// On a step's own page, that row with its face open: the others with a thread go to that one's page, and the rest to the
// run's, open on them.
function StepOf({ run, step }: { run: Run; step: string }) {
  const c = run.pipeline;
  const at = keyAt(c, step);
  const href = (key: string) => {
    const post = key ? c.visits.findLast((v) => v.stage === key)?.post : null;
    return key === at ? null : post ? threadPageHref(post) : threadPageHref(run.id, key && tabOf(c, key));
  };
  return <RunBand s={run} at={at} href={href} stick />;
}
function Tabs({ s, on: { tabs, x, pick, href }, className = "" }: { s: Thread; on: TabsOn; className?: string }) {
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
    atItsEnd(strip.current);
  };
  return (
    <div className={`stabs ${className}`} role="tablist" aria-label="Subthreads" ref={strip} data-sub-tabs={s.id}>
      <Tab className={`stab${x && s.unread ? " is-unread" : ""}`} aria-selected={!x} data-sub-tab="" title={href ? s.title : undefined} style={hueVars(s.agent)} href={href?.("")} onClick={open("")}>
        <Avatar agent={s.agent} size="av--xs" />
        <span>{threadName(s)}</span>
        <Dot needs={s.effective === "needs"} on={showsLive(s)} unread={!!x && !!s.unread} />
      </Tab>
      {tabs.map((y) => {
        const off = !!y.thread && archivedNow(y.thread);
        return (
          <Tab key={y.id} className={`stab${off ? " is-archived" : y !== x && y.thread?.unread ? " is-unread" : ""}`} aria-selected={y === x} data-sub-tab={y.id} title={`${SUB_KINDS[y.kind]} · ${fullName(y)}${off ? " · Archived" : ""}`} style={hueVars(y.thread?.agent || s.agent)} href={href?.(y.id)} onClick={open(y.id)}>
            {y.person ? <PersonAvatar who={y.person.who} size="av--xs" /> : y.thread ? <Avatar agent={y.thread.agent} size="av--xs" /> : <Icon name={KIND_ICON[y.kind]} />}
            <span>{y.name}</span>
            {!off && <Dot needs={y.state === "needs"} on={runs(y)} unread={y !== x && !!y.thread?.unread} />}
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
