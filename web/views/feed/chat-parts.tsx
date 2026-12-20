// What the chat's list (Chat.tsx) and its open thread (ChatConvo.tsx) are both drawn with: a thread's face, what its
// agent is doing, and a conversation that stays at its end.
import { useEffect, useLayoutEffect, useRef } from "react";
import { nowOf } from "../../lib/feed.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { useApp } from "../../lib/store.ts";
import type { LiveLine, Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../../components/Avatar.tsx";
import { StepWords } from "../../components/thread/StepName.tsx";

export const dayOf = (iso: string) => new Date(iso).toDateString();
export function dayName(iso: string): string {
  const now = new Date();
  if (dayOf(iso) === now.toDateString()) return "Today";
  if (dayOf(iso) === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) return "Yesterday";
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

// Who a thread is in the chat: its agent's avatar, as everywhere else; a thread of a person's own, that person's.
export function Face({ t, size = "" }: { t: Pick<Thread, "agent"> & Partial<Pick<Thread, "talk" | "mine" | "owner">>; size?: string }) {
  if (t.talk) return t.mine !== false ? <YouAvatar size={size} /> : <PersonAvatar who={t.owner} size={size} />;
  return <Avatar agent={t.agent} size={size} />;
}

// Someone is typing.
export const Dots = () => (
  <span className="cm-dots" aria-hidden="true">
    <i />
    <i />
    <i />
  </span>
);
// What its agent is doing now, in a few words: what it's saying, or its step. `said`: the message right over this, which
// what it's saying isn't said again under. `live`: what it's doing as its thread's record has it, for one the list
// doesn't have.
const flat = (text: string) => text.replace(/\s+/g, " ").trim();
export function DoingNow({ t, said = "", live = null }: { t: Thread; said?: string; live?: LiveLine | null }) {
  const st = (useApp(() => nowOf(t.id)) || live)?.step;
  const words = st?.kind === "say" ? flat(st.text || "").replace(/…$/, "") : "";
  return <span className="cm-cut">{!st || (st.kind === "say" && (!words || flat(said).includes(words))) ? "Working" : st.kind === "say" ? plainMentions(st.text.trim().split("\n")[0]) : <StepWords thread={t.id} st={st} plain />}</span>;
}

// A conversation at its end when it opens (`key`: whose), and kept there as it goes on while you're at it; what comes
// in above (older messages, so `first` is another) moves nothing you're reading. `last`: the line last said, when that's
// to you. One too long to see whole, with its pictures and all under it, shows from its start. What you say yourself
// (`last` is null) takes you to the end.
export function useKeptAtEnd(key: string, first: string, last: string | null = null) {
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  // Where it's kept: the start of what was last said (or the end, if all of that fits), the end, or where you left it.
  const hold = useRef<"start" | "end" | null>("start");
  // Where it was last put, which isn't you scrolling.
  const put = useRef(0);
  const was = useRef<{ key: string; first: string; last: string | null; height: number }>({ key: "", first: "", last: null, height: 0 });
  const place = (el: HTMLDivElement) => {
    const end = el.scrollHeight - el.clientHeight;
    const at = hold.current === "start" && was.current.last ? el.querySelector(`[data-chat-said="${CSS.escape(was.current.last)}"]`) : null;
    el.scrollTop = at ? Math.min(end, el.scrollTop + at.getBoundingClientRect().top - el.getBoundingClientRect().top - 12) : end;
    put.current = el.scrollTop;
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const before = was.current;
    if (before.key !== key) hold.current = "start";
    else if (before.last !== last && (hold.current || !last)) hold.current = last ? "start" : "end";
    was.current = { key, first, last, height: el.scrollHeight };
    if (hold.current) place(el);
    else if (before.first && before.first !== first) el.scrollTop += el.scrollHeight - before.height;
  });
  useEffect(() => {
    const el = scroller.current;
    if (!el || !inner.current) return;
    // A picture that loads, or a fold that opens, at the end; and the list itself made shorter, by what's under it.
    const ro = new ResizeObserver(() => {
      if (hold.current) place(el);
      was.current.height = el.scrollHeight;
    });
    ro.observe(inner.current);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const onScroll = () => {
    const el = scroller.current;
    if (!el || Math.abs(el.scrollTop - put.current) < 2) return;
    hold.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 ? "end" : null;
  };
  return { scroller, inner, onScroll };
}
