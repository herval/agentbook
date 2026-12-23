// A pull request or a branch in a list (the Worktrees page, a workspace's, a group's, an agent's): where it stands in
// a word, its title, who's on it, and what's in its way; and the bits other lists draw of it.
import { listVerb, many, threadName } from "../../lib/agents.ts";
import { ago, plural, webUrl } from "../../lib/format.ts";
import { go } from "../../lib/route.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon, type IconName } from "../Icon.tsx";
import { tasksOfPart } from "./ship.ts";
import { cleanBranch, dropLabel, dropTitle, tilde, wipCleanable, wipHref, wipStatus, wipWhy, wipWs, wipWsName, type Wip, type WipSt } from "./wips.ts";
import { create } from "zustand";
import { useState, type MouseEvent, type ReactNode } from "react";

export function ChgSize({ add = 0, del = 0 }: { add?: number; del?: number }) {
  if (!add && !del) return null;
  return (
    <span className="chg">
      {add ? <b className="chg-add">+{add}</b> : null}
      {del ? <b className="chg-del">−{del}</b> : null}
    </span>
  );
}
export const WipWord = ({ st }: { st: WipSt }) => (
  <span className={`wst wst--${st.k}`}>
    <Icon name={st.icon as IconName} />
    {st.word}
  </span>
);
// Who's on it: its threads that aren't done, one that's working breathing, one that needs you in yellow.
export function WipWho({ x }: { x: Wip }) {
  const on = x.posts.filter((s) => s.effective !== "done").slice(0, 3);
  if (!on.length) return null;
  const cls = (s) => (s.effective === "working" ? " is-working" : s.effective === "needs" ? " is-needs" : "");
  return (
    <span className="wl-who" title={on.map((s) => `${threadName(s)} ${listVerb(s)}`.trim()).join("\n")}>
      {on.map((s) => (
        <Avatar key={s.id} agent={s.agent} size={`av--xs${cls(s)}`} />
      ))}
    </span>
  );
}
// Deleting a branch with nothing left on it, from its row: its machine checks it all again.
export function DropButton({ w, className = "btn btn--line btn--sm wl-drop" }: { w: Wip; className?: string }) {
  const [busy, setBusy] = useState(false);
  const drop = async () => {
    if (!wipCleanable(w)) return;
    setBusy(true);
    if (!(await cleanBranch(w))) setBusy(false);
  };
  return (
    <button className={className || undefined} type="button" title={dropTitle(w)} disabled={busy} onClick={() => void drop()}>
      <Icon name="worktree" />
      {dropLabel(w)}
    </button>
  );
}

// A pull request's #number, straight to GitHub, on a row or a card whose title's link (.wt-go) is stretched over the
// rest of it (.wt-two).
export function PrGh({ url, n, className = "" }: { url: string; n?: number; className?: string }) {
  return (
    <a className={`pr-gh${className ? ` ${className}` : ""}`} href={url} target="_blank" rel="noopener" title="Open on GitHub">
      #{n}
      <Icon name="external" />
    </a>
  );
}
// What says more under the pointer (who's on it, when, its task) sits over that link: a click there follows it too.
export const wtTwoClick = (x: Wip) => (e: MouseEvent) => {
  if (!(e.target as Element).closest("a")) go(wipHref(x));
};

// One pull request or branch in a list: where it stands, its title, and under it its workspace (`ws`), its number or
// branch and the one reason it's where it is; who's on it, when it last changed and how big it is on the right. With
// `task`, the task it's on, after its workspace (the Worktrees page's rows).
export function WipListRow({ x, ws = true, task = false, chip = null }: { x: Wip; ws?: boolean; task?: boolean; chip?: ReactNode }) {
  const st = wipStatus(x);
  const pr = x.kind === "pr";
  const gh = pr ? webUrl(x.pr.url) : null;
  const ref = pr ? (
    <span className="wl-ref">
      {gh ? <PrGh url={gh} n={x.number} /> : `#${x.number}`}
      {x.pr.state === "draft" && st.k !== "draft" ? " draft" : ""}
    </span>
  ) : (
    <span className="wl-ref wl-br" title={x.worktree ? tilde(x.machine, x.worktree) : `${x.branch}, not checked out`}>
      {x.branch.replace(/^worktree-/, "")}
    </span>
  );
  const why = st.why ? <span className={`wl-why${st.tone ? ` is-${st.tone}` : ""}`}>{st.why}</span> : null;
  const at = x.at ? <time title={new Date(x.at).toLocaleString()}>{ago(x.at)}</time> : null;
  // A project that isn't a workspace says which folder it is.
  const where = !ws ? null : wipWs(x) ? (
    <span className="wl-ws">{wipWsName(x)}</span>
  ) : (
    <span className="wl-ws is-loose" title={`Not a workspace${many() ? `, on ${x.machine}` : ""}`}>
      {tilde(x.machine, x.root)}
    </span>
  );
  const on = task && tasksOfPart(x)[0];
  const setChip = on ? (
    <span className="wl-set" title={`On the task ${on.text}`}>
      <Icon name="tasks" />
      <span>{on.text}</span>
    </span>
  ) : null;
  // Nothing left on its branch (a pull request's, once it's merged): deleting it is right there, beside the row.
  // (Never one of someone else's you read: it isn't yours to delete.)
  const drop = x.shared ? null : pr ? (x.local || []).find(wipCleanable) : wipCleanable(x) ? x : null;
  const inner = (title: ReactNode) => (
    <>
      <WipWord st={st} />
      {title}
      <span className="wl-r">
        <WipWho x={x} />
        {at}
      </span>
      <span className="wl-m">
        {where}
        {setChip}
        {ref}
        {why}
        {chip}
      </span>
      {pr && (x.pr.add || x.pr.del) ? (
        <span className="wl-size">
          <ChgSize add={x.pr.add} del={x.pr.del} />
        </span>
      ) : null}
    </>
  );
  return (
    <li className={drop ? "wl-li--drop" : undefined}>
      {gh ? (
        <div className="wl-row wt-two" onClick={wtTwoClick(x)}>
          {inner(
            <a className="wl-t wt-go" href={wipHref(x)} title={wipWhy(x)}>
              {x.title}
            </a>,
          )}
        </div>
      ) : (
        <a className="wl-row" href={wipHref(x)} title={wipWhy(x)}>
          {inner(<span className="wl-t">{x.title}</span>)}
        </a>
      )}
      {drop ? (
        <span className="wl-side">
          <DropButton w={drop} />
        </span>
      ) : null}
    </li>
  );
}

// Which lists have their landed, merged or closed ones showing (the old S.wipClear), by the list's key.
export const useWipClear = create<{ open: Record<string, boolean> }>(() => ({ open: {} }));
// Under a list with Open picked: what's landed, merged or closed, folded away until it's asked for.
export function WipDoneFold({ k, n }: { k: string; n: number }) {
  const open = useWipClear((s) => !!s.open[k]);
  if (!n) return null;
  return (
    <button className="wl-more" type="button" aria-expanded={open} onClick={() => useWipClear.setState((s) => ({ open: { ...s.open, [k]: !s.open[k] } }))}>
      <Icon name={open ? "up" : "down"} />
      {open ? "Fold away" : "Show"} the {n} landed, merged or closed
    </button>
  );
}
export { plural };
