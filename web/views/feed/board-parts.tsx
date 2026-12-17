// What a card on the board (Board.tsx) and the thread it opens over the board (BoardThread.tsx) both say: who, where,
// and the pull request.
import { threadName, workspaces } from "../../lib/agents.ts";
import type { Thread } from "../../lib/types.ts";
import type { PrCard } from "../../../plugin/shared/types.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../../components/Avatar.tsx";
import { Icon } from "../../components/Icon.tsx";
import { prsOf } from "../../components/thread/Results.tsx";
import { CheckDots } from "../../components/visual/CheckDots.tsx";

// Who: the agent (and the thread's name for it), or the person who started a thread of their own.
export function Who({ t }: { t: Thread }) {
  if (t.talk) {
    const mine = t.mine !== false;
    return (
      <>
        {mine ? <YouAvatar size="av--xs" /> : <PersonAvatar who={t.owner} size="av--xs" />}
        <b>{mine ? "You" : t.owner_name || t.owner || "Someone"}</b>
      </>
    );
  }
  return (
    <>
      <Avatar agent={t.agent} size="av--xs" />
      <b>{threadName(t)}</b>
    </>
  );
}
// Where: its workspace and its branch (not main's).
export function whereOf(t: Thread): string {
  const names = new Map(workspaces().map((w) => [w.id, w.name]));
  const ws = (t.workspaces || []).map((id) => names.get(id)).find(Boolean);
  const branch = t.branch && t.branch !== "main" && t.branch !== "master" ? t.branch : "";
  return [ws, branch].filter(Boolean).join(" · ");
}

// Its pull request: its number, where it stands, and a dot a check, beside them or on a line of their own. One that's
// merged or closed has no dots: its checks are history.
export function BoardPr({ t }: { t: Thread }) {
  const p = prsOf(t)[0];
  if (!p) return null;
  const g = (p.gh || null) as Partial<PrCard> | null;
  const n = g?.number || p.url.match(/\/pull\/(\d+)/)?.[1] || "";
  const c = g?.checks;
  const over = g?.state === "merged" || g?.state === "closed";
  const said = !g ? "Pull request" : g.state === "merged" ? "Merged" : g.state === "closed" ? "Closed" : c?.fail ? `${c.fail} failing` : c?.pending ? "Checks running" : g.state === "draft" ? "Draft" : "Open";
  const cls = !g ? "" : g.state === "merged" ? " is-merged" : g.state === "closed" ? " is-closed" : c?.fail ? " is-red" : "";
  return (
    <a className={`fcard-pr${cls}`} href={p.url} target="_blank" rel="noopener" title={g?.title || p.url}>
      <Icon name={g?.state === "merged" ? "merge" : "pr"} />
      <b>{n ? `#${n}` : "PR"}</b>
      <span className="fcard-pr-st">{said}</span>
      {!over && <CheckDots c={c} />}
    </a>
  );
}
