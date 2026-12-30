// People on other agentbooks in a group, task, page or note of yours (server/api/people-spaces.ts): the ones you asked
// who haven't said yes yet (they're in it, as anyone is, only once they do; Cancel withdraws the ask), and the
// threads the ones in it put in it, which stay on their machines and show here as their copies. Who is on it, and the
// invites still open, are Sharing.tsx's to list.
import { useEffect } from "react";
import type { AskedRow } from "../../../plugin/shared/api.ts";
import { post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { theirThingHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { Role } from "../../../plugin/shared/roles.ts";

// `sent: false`: the invite hasn't reached their agentbook, `off` since when, while that doesn't answer.
type Asked = { username: string | null; handle: string | null; name: string | null; state: "asked" | "in"; at: string; role?: Role; sent?: false; off?: string | null };
type Theirs = { key: string; id: string; username: string | null; handle: string | null; title: string; state: string | null; updated: string };
type Kind = "group" | "task" | "page" | "note";
const enc = encodeURIComponent;
const NONE: AskedRow[] = [];
// The ones asked into one of yours who haven't answered, and those you invited who get it once they accept (`invited`), as
// they stand now (data.asked): pending, on whatever shows who's on it.
export const usePending = (kind: Kind | "thread" | "agent" | null, id: string): AskedRow[] => useApp((s) => (kind && s.data?.asked?.[`${kind}:${id}`]) || NONE);

// What putting someone in it answered: someone elsewhere is asked, not in yet. `words`: their role.
export function saidAsked(r: { asked?: boolean; user?: string; off?: string } | null | undefined, words: string): boolean {
  if (!r?.asked) return false;
  toast(r.off ? `@${r.user}'s agentbook is offline. Your invite is sent once back online.` : `Invited @${r.user} as ${words}.`);
  return true;
}
// Where an invite that's waiting stands.
export const askedSays = (p: Pick<Asked, "at" | "sent" | "off">): string => `Pending · ${p.sent !== false ? `invited ${agoText(p.at)}` : p.off ? `not delivered: agentbook offline, last online ${agoText(p.off)}` : "sending…"}`;

// What someone on another agentbook can't do from there yet, though they may: said on their row.
const PAGE = "Only their agents can make changes from another agentbook";
const DOC = "Can comment, not edit, from another agentbook";
export const FROM_THERE: Record<string, Partial<Record<Role, string>>> = { page: { comment: "Can't comment from another agentbook yet", edit: PAGE, own: PAGE }, note: { edit: DOC, own: DOC } };

// The ones asked who haven't answered, and Cancel, for what lists who's on it (Sharing.tsx), and who of those on it is on
// another agentbook (`away`); none without a `kind`.
export function useAsked(kind: Kind | null, id: string) {
  // Asked again as someone is invited, says yes or says no.
  const asks = useLoad<{ people: Asked[]; threads: Theirs[] }>(kind && `/api/spaces/${kind}/${enc(id)}/elsewhere`, usePending(kind, id));
  const waiting = (asks.data?.people || []).filter((p) => p.state === "asked" && p.username);
  const away = new Set((asks.data?.people || []).filter((p) => p.state === "in").map((p) => p.username));
  // One on its way: looked at again until their agentbook has it, or doesn't answer.
  const going = waiting.some((p) => p.sent === false);
  const { reload } = asks;
  useEffect(() => {
    if (!going) return;
    const timer = setInterval(() => void reload(), 4000);
    return () => clearInterval(timer);
  }, [going, reload]);
  const cancel = async (p: Asked) => {
    if ((await post(`/api/spaces/${kind}/${enc(id)}/elsewhere/${enc(p.username!)}/take-back`, {})).ok) toast(`Canceled your invite to @${p.username || p.handle}.`);
    asks.reload();
  };
  return { waiting, away, cancel };
}

// The threads the people in it on other agentbooks put in it: on their machines, and here as their copies, read only.
export function useTheirThreads(kind: "group" | "task" | null, id: string): Theirs[] {
  const got = useLoad<{ people: Asked[]; threads: Theirs[] }>(kind && `/api/spaces/${kind}/${enc(id)}/elsewhere`, usePending(kind, id));
  return (got.data?.threads || []).filter((t) => t.username);
}
// Those of a group, in a card of its rail (a task's are rows of its Links, tasks/Links.tsx).
export function ThreadsElsewhere({ id }: { id: string }) {
  const list = useTheirThreads("group", id);
  if (!list.length) return null;
  return (
    <section className="card rail-card">
      <h3 className="rail-h">From other agentbooks</h3>
      {list.map((t) => (
        <p key={t.key} className="asked-row">
          <a href={theirThingHref(t.username!, t.key)}>{t.title || "A thread"}</a>
          <span className="muted">
            {" "}
            @{t.username || t.handle}'s{t.state ? ` · ${t.state}` : ""} · {agoText(t.updated)}
          </span>
        </p>
      ))}
      <p className="muted rail-note">Their threads stay on their machines: these are their copies, read only.</p>
    </section>
  );
}
