// What the chat's channel (Chat.tsx) and its open thread (ChatConvo.tsx) are both drawn with: who speaks, the day, what
// an agent is doing, and a list that stays at its end.
import { useEffect, useLayoutEffect, useRef } from "react";
import { agentName } from "../../lib/agents.ts";
import { birdHue } from "../../lib/chat.ts";
import { nowOf } from "../../lib/feed.ts";
import { plural } from "../../lib/format.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { agentOf, useApp } from "../../lib/store.ts";
import type { Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../../components/Avatar.tsx";
import { Since } from "../../components/Time.tsx";
import { fixedAgent } from "../../components/bar/presets.tsx";
import { StepWords } from "../../components/thread/StepName.tsx";
import type { ThreadX } from "../../components/thread/types.ts";

export const dayOf = (iso: string) => new Date(iso).toDateString();
export function dayName(iso: string): string {
  const now = new Date();
  if (dayOf(iso) === now.toDateString()) return "Today";
  if (dayOf(iso) === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) return "Yesterday";
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

// Who a thread is in the chat: its bird in a colour of its own, so a channel of one agent's threads is told apart; an
// agent with direct messages by its own face; a thread of a person's own, that person.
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
export const hueOf = (t: Pick<Thread, "label">) => ({ "--h": birdHue(t.label) }) as React.CSSProperties;
export const Tag = ({ agent }: { agent: string | null | undefined }) => {
  const a = useApp((s) => agentOf(agent, s.data));
  return (
    <span className="cm-tag" title={agent ? agentName(agent) : undefined}>
      {a.name}
    </span>
  );
};

// Someone is at it.
export const Dots = () => (
  <span className="cm-dots" aria-hidden="true">
    <i />
    <i />
    <i />
  </span>
);
// What it's doing now: its step, and since when. What it's saying is over it already (`said`): then it waits for its
// subagents, or just works.
export function DoingNow({ t, said, subagents }: { t: Thread; said: boolean; subagents: number }) {
  const live = useApp(() => nowOf(t.id));
  const st = live?.step;
  const began = st && !st.done ? st.at : (t as ThreadX & { turn_started?: string }).turn_started;
  return (
    <>
      <span className="cm-cut">{!st || (st.kind === "say" && (said || subagents)) ? subagents ? `Waiting for ${plural(subagents, "subagent")}` : "Working" : st.kind === "say" ? plainMentions((st.text || "").split("\n")[0]) : <StepWords thread={t.id} st={st} plain />}</span>
      {began ? <Since since={began} /> : null}
    </>
  );
}

// A list at its end when you come in (`key`: what it lists), and kept there as it goes on while you're at it; what
// comes in above (older ones, so `first` is another) moves nothing you're reading.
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
