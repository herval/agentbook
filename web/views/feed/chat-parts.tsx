// What the chat's list (Chat.tsx) and its open thread (ChatConvo.tsx) are both drawn with: a thread's face, what its
// agent is doing, and a conversation that stays at its end.
import { useEffect, useLayoutEffect, useRef } from "react";
import { birdHue } from "../../lib/chat.ts";
import { nowOf } from "../../lib/feed.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { agentOf, useApp } from "../../lib/store.ts";
import type { Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../../components/Avatar.tsx";
import { fixedAgent } from "../../components/bar/presets.tsx";
import { StepWords } from "../../components/thread/StepName.tsx";

export const dayOf = (iso: string) => new Date(iso).toDateString();
export function dayName(iso: string): string {
  const now = new Date();
  if (dayOf(iso) === now.toDateString()) return "Today";
  if (dayOf(iso) === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) return "Yesterday";
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

// Who a thread is in the chat: its bird in a colour of its own, so a list of one agent's threads is told apart; an
// agent with no workspace to pick by its own face; a thread of a person's own, that person.
export function Face({ t, size = "" }: { t: Pick<Thread, "agent" | "label"> & Partial<Pick<Thread, "talk" | "mine" | "owner">>; size?: string }) {
  const plain = useApp((s) => !t.label || (!!t.agent && fixedAgent(agentOf(t.agent, s.data))));
  if (t.talk) return t.mine !== false ? <YouAvatar size={size} /> : <PersonAvatar who={t.owner} size={size} />;
  if (plain) return <Avatar agent={t.agent} size={size} />;
  return (
    <span className={`av cm-bird ${size}`} style={{ "--h": birdHue(t.label) } as React.CSSProperties} aria-hidden="true">
      {t.label![0].toUpperCase()}
    </span>
  );
}

// Someone is typing.
export const Dots = () => (
  <span className="cm-dots" aria-hidden="true">
    <i />
    <i />
    <i />
  </span>
);
// What its agent is doing now, in a few words: what it's saying, or its step.
export function DoingNow({ t }: { t: Thread }) {
  const st = useApp(() => nowOf(t.id))?.step;
  return <span className="cm-cut">{!st || (st.kind === "say" && !st.text?.trim()) ? "Working" : st.kind === "say" ? plainMentions(st.text.trim().split("\n")[0]) : <StepWords thread={t.id} st={st} plain />}</span>;
}

// A conversation at its end when it opens (`key`: whose), and kept there as it goes on while you're at it; what comes
// in above (older messages, so `first` is another) moves nothing you're reading.
export function useKeptAtEnd(key: string, first: string) {
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const was = useRef({ key: "", first: "", height: 0 });
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (was.current.key !== key) atEnd.current = true;
    if (atEnd.current) el.scrollTop = el.scrollHeight;
    else if (was.current.first && was.current.first !== first) el.scrollTop += el.scrollHeight - was.current.height;
    was.current = { key, first, height: el.scrollHeight };
  });
  useEffect(() => {
    const el = scroller.current;
    if (!el || !inner.current) return;
    // A picture that loads, or a fold that opens, at the end; and the list itself made shorter, by what's under it.
    const ro = new ResizeObserver(() => {
      if (atEnd.current) el.scrollTop = el.scrollHeight;
      was.current.height = el.scrollHeight;
    });
    ro.observe(inner.current);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const onScroll = () => {
    const el = scroller.current;
    if (el) atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  };
  return { scroller, inner, onScroll };
}
