// What reached a thread from elsewhere: a card of what it waited for (ab_when), once that came or can't any more, and
// the face of who pinged it (ab_ping). In its conversation (Bubble.tsx, views/feed/ChatConvo.tsx) and its queue
// (ReplyBox.tsx).
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { WakeItem, Wake } from "../../../plugin/shared/wakes.ts";
import type { HookOn, HookWhat, PingRef } from "../../../plugin/shared/types.ts";
import { briefly, pingFrom, threadName } from "../../lib/agents.ts";
import { clock, dayTime, hhmm, webUrl } from "../../lib/format.ts";
import { taskHref, threadHref } from "../../lib/route.ts";
import { allRows, getApp, useApp, useThreadRow } from "../../lib/store.ts";
import type { Message, Thread, ThreadDetail } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../Icon.tsx";
import { toggleMsgOpen, useMsgOpen } from "./reply-state.ts";

/* ---------- who ---------- */

// An agent of yours by its name, or by a thread's whole one ("Claude rook 2"), for a thread the page doesn't have.
const agentNamed = (name: string): string | null =>
  (getApp().data?.agents || []).filter((a) => a.name && (name === a.name || name.startsWith(`${a.name} `))).sort((a, b) => b.name.length - a.name.length)[0]?.id || null;
// The agent whose thread pinged, or null when the page knows neither.
export const usePinger = (p: PingRef | null | undefined): string | null => {
  const row = useThreadRow(p?.from_post);
  return row?.agent || (p?.from_agent ? agentNamed(p.from_agent) : null);
};
export function PingFace({ ping }: { ping: PingRef }) {
  const agent = usePinger(ping);
  return agent ? (
    <Avatar agent={agent} size="av--sm" />
  ) : (
    <span className="av av--sm av--rt">
      <Icon name="send" />
    </span>
  );
}
// Its name, which opens its thread when the page has that.
export function PingName({ ping }: { ping: PingRef }) {
  const row = useThreadRow(ping.from_post);
  return row ? (
    <a href={threadHref(row.id)} title={row.title || undefined}>
      {pingFrom(ping)}
    </a>
  ) : (
    <>{pingFrom(ping)}</>
  );
}

/* ---------- how each came out ---------- */

type State = [label: string, icon: IconName, chip: string];
const STATES: Record<HookOn, Partial<Record<HookWhat, State>>> = {
  thread: {
    idle: ["Finished", "check", "chip--done"],
    done: ["Done", "check", "chip--done"],
    needs_you: ["Needs you", "hand", "chip--sun"],
    archived: ["Archived", "archive", ""],
    gone: ["Ended", "x", "chip--off"],
    failed: ["Stopped on an error", "x", "chip--off"],
  },
  pr: {
    merged: ["Merged", "merge", "chip--merged"],
    closed: ["Closed, not merged", "x", "chip--off"],
    checks_failed: ["Checks failed", "x", "chip--off"],
    checks_pass: ["Checks pass", "check", "chip--done"],
    approved: ["Approved", "check", "chip--done"],
    changes_requested: ["Changes asked for", "pencil", "chip--off"],
    conflicts: ["Conflicts", "x", "chip--off"],
    commented: ["New comment", "comment", ""],
  },
  task: {
    done: ["Done", "check", "chip--done"],
    sent: ["Sent", "send", "chip--done"],
    removed: ["Removed", "x", "chip--off"],
  },
};
// What didn't happen by its deadline.
const NOT_BY: Record<HookOn, Partial<Record<HookWhat, string>>> = {
  thread: { idle: "Not finished", done: "Not done", needs_you: "No question", archived: "Not archived" },
  pr: { merged: "Not merged", closed: "Not closed", checks_failed: "No failed checks", checks_pass: "Checks not passed", approved: "Not approved", changes_requested: "No changes asked for", conflicts: "No conflicts", commented: "No comment" },
  task: { done: "Not done", sent: "Not sent" },
};
// "15:00" today or on the day it was said, "Dec 20, 15:00" on another.
const byTime = (by: string, at: string) => (new Date(by).toDateString() === new Date(at).toDateString() ? hhmm(by) : `${new Date(by).toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${hhmm(by)}`);
function stateOf(x: WakeItem, w: Wake, at: string): State {
  if (x.what) return STATES[x.on][x.what] || ["Changed", "bell", ""];
  const not = NOT_BY[x.on][w.until] || "Not yet";
  return [w.by ? `${not} by ${byTime(w.by, at)}` : not, "clock", ""];
}
// Words someone else wrote, with the pull requests they name standing out. (The row is a link, so these can't be.)
const refs = (text: string): ReactNode[] =>
  text.split(/((?<![\w&])#\d+\b)/).map((t, i) =>
    i % 2 ? (
      <span className="wake-ref" key={i}>
        {t}
      </span>
    ) : (
      t
    ),
  );

// Where a pull request is: as the wake names it, else the thread's own of that number.
function prHref(x: WakeItem, s: Thread | ThreadDetail): string | null {
  if (x.key) return webUrl(x.key);
  const [, repo, n] = /^(?:(.+))?#(\d+)$/.exec(x.name) || [];
  if (repo) return `https://github.com/${repo}/pull/${n}`;
  const own = Object.values((s as Thread).prs || {}).filter((p) => String(p.number) === n);
  return own.length === 1 ? webUrl(own[0].url) : null;
}
// The thread a wake from before it said which (WakeItem's `key`) names, when only one has that name.
const rowNamed = (name: string): string | null => {
  const hit = allRows().filter((r) => threadName(r) === name);
  return hit.length === 1 ? hit[0].id : null;
};

function Row({ x, w, s, at, more, first }: { x: WakeItem; w: Wake; s: Thread | ThreadDetail; at: string; more: number; first: boolean }) {
  const id = useMemo(() => (x.on === "thread" ? x.key || rowNamed(x.name) : null), [x.on, x.key, x.name]);
  const row = useThreadRow(id);
  const [label, icon, chip] = stateOf(x, w, at);
  const agent = x.on === "thread" ? row?.agent || agentNamed(x.name) : null;
  // One the page doesn't have may still open, if it's yours to see.
  const href = x.on === "thread" ? (id && (row || s.mine !== false) ? threadHref(id) : null) : x.on === "pr" ? prHref(x, s) : x.key && s.mine !== false ? taskHref(x.key) : null;
  const tone = chip === "chip--merged" ? "merged" : chip === "chip--off" ? "bad" : "";
  const what = x.title || (x.on === "thread" && !x.line && row?.title ? briefly(row.title, 120) : "");
  const inside = (
    <>
      {agent ? (
        <Avatar agent={agent} size="av--sm" />
      ) : (
        <span className={`wake-tile ${tone}`}>
          <Icon name={x.on === "pr" ? (x.what === "merged" ? "merge" : "pr") : x.on === "task" ? "tasks" : "comment"} />
        </span>
      )}
      <span className="wake-n">
        <span className="wake-h">
          <b>{x.name}</b>
          <span className={`chip ${chip}`}>
            <Icon name={icon} />
            {label}
          </span>
          {x.who && <span className="wake-who">{x.who}</span>}
          {more > 0 && <span className="wake-who">and {more} more</span>}
        </span>
        {what && <span className="wake-l">{refs(what)}</span>}
        {x.line && <span className="wake-l">{refs(x.line)}</span>}
      </span>
      {first && <time title={dayTime(at)}>{clock(at)}</time>}
    </>
  );
  if (!href) return <div className="wake-row">{inside}</div>;
  return (
    <a className="wake-row" href={href} {...(x.on === "pr" ? { target: "_blank", rel: "noopener" } : {})}>
      {inside}
    </a>
  );
}

// What its agent meant to do then: two lines, and the rest once opened. Under what didn't come, it's only a plan.
function Then({ id, label, text }: { id: string; label: string; text: string }) {
  const open = useMsgOpen(id);
  const words = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = words.current;
    if (!el || open) return;
    const see = () => setCut(el.scrollHeight > el.clientHeight + 1);
    see();
    const seen = new ResizeObserver(see);
    seen.observe(el);
    return () => seen.disconnect();
  }, [open, text, cut]); // (`cut` makes it a button, and its words another element)
  const opens = cut || open;
  const inside = (
    <>
      {opens && <Icon name="next" />}
      <span ref={words}>
        <b>{label}</b> {text}
      </span>
    </>
  );
  return opens ? (
    <button className={`wake-then${open ? " is-open" : ""}`} type="button" aria-expanded={open} onClick={() => toggleMsgOpen(id)}>
      {inside}
    </button>
  ) : (
    <div className="wake-then">{inside}</div>
  );
}

// Its person hasn't written since: while that's so, nothing wakes it again (PING_MAX_HOPS).
const unwritten = (m: Message, s: Thread | ThreadDetail, queue: Message[]) => ![...((s as ThreadDetail).messages || []), ...queue].some((x) => x.from === "human" && x.at > m.at && !x.hook && !x.goal && !x.ping && !x.poll && !x.routine);

// `queue`: what waits with it, in the queue. `compact`: on a card in the feed, the first of what it waited for and how
// many more, without the plan.
export function WakeCard({ m, w, s, queue = [], compact = false }: { m: Message; w: Wake; s: Thread | ThreadDetail; queue?: Message[]; compact?: boolean }) {
  const mine = useApp((st) => !!st.me) && s.mine !== false;
  const items = compact ? w.items.slice(0, 1) : w.items;
  return (
    <div className="wake" data-hook={m.hook.id}>
      {items.map((x, i) => (
        <Row key={i} x={x} w={w} s={s} at={m.at} first={i === 0} more={i === 0 ? w.items.length - items.length : 0} />
      ))}
      {w.say && !compact && <Then id={m.id} label={w.end === "met" ? "Then" : "Planned"} text={w.say} />}
      {w.last && mine && !compact && unwritten(m, s, queue) && (
        <p className="wake-last">
          <Icon name="pause" />
          No more wake-ups until you write here.
        </p>
      )}
    </div>
  );
}
