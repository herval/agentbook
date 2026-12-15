// People on other agentbooks in a group, task, page or note of yours (server/api/people-spaces.ts): the ones you asked
// who haven't said yes yet (they're in it, as anyone is, only once they do; Cancel withdraws the ask), and the
// threads the ones in it put in it, which stay on their machines and show here as their copies. Who is on it, and the
// invites still open, are Sharing.tsx's to list.
import { create } from "zustand";
import { post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { theirThingHref } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import type { Role } from "../../../plugin/shared/roles.ts";

type Asked = { username: string | null; handle: string | null; name: string | null; state: "asked" | "in"; at: string; role?: Role };
type Theirs = { key: string; id: string; username: string | null; handle: string | null; title: string; state: string | null; updated: string };
const useAsks = create<{ n: number }>(() => ({ n: 0 }));
const enc = encodeURIComponent;

// What putting someone in it answered: someone elsewhere is asked, not in yet.
export function saidAsked(r: { asked?: boolean; user?: string } | null | undefined, words: string): boolean {
  if (!r?.asked) return false;
  useAsks.setState((s) => ({ n: s.n + 1 }));
  toast(`Invited @${r.user} to ${words}.`);
  return true;
}

// What someone on another agentbook can't do from there yet, though they may: said on their row, on yours, and on theirs.
export const FROM_THERE: Record<string, Partial<Record<Role, string>>> = { page: { comment: "On another agentbook, where pages don't take comments yet", edit: "On another agentbook: their agents change it from there" }, note: { edit: "On another agentbook, where they can comment and suggest changes for now" } };
export const FROM_HERE: Record<string, Record<Role, string>> = { page: { view: "you can view it", comment: "you can comment on it, though not from here yet", edit: "your agents can change it" }, note: { view: "you can view it", comment: "you can comment on it", edit: "you can edit it, though from here only comment for now" } };

// The ones asked who haven't answered, and Cancel, for what lists who's on it (Sharing.tsx), and who of those on it is on
// another agentbook (`away`); none without a `kind`.
export function useAsked(kind: "group" | "task" | "page" | "note" | null, id: string) {
  const n = useAsks((s) => s.n);
  const asks = useLoad<{ people: Asked[]; threads: Theirs[] }>(kind && `/api/spaces/${kind}/${enc(id)}/elsewhere`, n);
  const waiting = (asks.data?.people || []).filter((p) => p.state === "asked" && p.username);
  const away = new Set((asks.data?.people || []).filter((p) => p.state === "in").map((p) => p.username));
  const cancel = async (p: Asked) => {
    if ((await post(`/api/spaces/${kind}/${enc(id)}/elsewhere/${enc(p.username!)}/take-back`, {})).ok) toast(`Canceled your invite to @${p.username || p.handle}.`);
    asks.reload();
  };
  return { waiting, away, cancel };
}

// Their threads in it, for its rail (a group's) or under its threads (a task's).
export function ThreadsElsewhere({ kind, id, card = false }: { kind: "group" | "task"; id: string; card?: boolean }) {
  const n = useAsks((s) => s.n);
  const got = useLoad<{ people: Asked[]; threads: Theirs[] }>(`/api/spaces/${kind}/${enc(id)}/elsewhere`, n);
  const list = (got.data?.threads || []).filter((t) => t.username);
  if (!list.length) return null;
  const rows = list.map((t) => (
    <p key={t.key} className="asked-row">
      <a href={theirThingHref(t.username!, t.key)}>{t.title || "A thread"}</a>
      <span className="muted">
        {" "}
        @{t.username || t.handle}'s{t.state ? ` · ${t.state}` : ""} · {agoText(t.updated)}
      </span>
    </p>
  ));
  return card ? (
    <section className="card rail-card">
      <h3 className="rail-h">From other agentbooks</h3>
      {rows}
      <p className="muted rail-note">Their threads stay on their machines: these are their copies, read only.</p>
    </section>
  ) : (
    <div className="asked-elsewhere">
      <p className="ver-h">From other agentbooks</p>
      {rows}
    </div>
  );
}
