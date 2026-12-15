// In a GitHub connector's form: your workspaces on GitHub, each with which of its issues come into your Tasks (Off,
// Assigned, All). What's picked is the form's to keep, until it's saved.
import { useState } from "react";
import { repoName, workspaces } from "../../lib/agents.ts";
import { useApp } from "../../lib/store.ts";
import type { WorkspaceIssueSync } from "../../../plugin/shared/types.ts";
import { Icon } from "../Icon.tsx";
import { IssueSyncSeg } from "./connectors.tsx";

type Ws = ReturnType<typeof workspaces>[number];
// More than these get a box to filter them in.
const FEW = 6;

export function GhWorkspaces({ all, modeOf, off, onPick }: { all: Ws[]; modeOf: (w: Ws) => WorkspaceIssueSync; off?: boolean; onPick: (id: string, mode: WorkspaceIssueSync) => void }) {
  const tasks = useApp((s) => s.data?.tasks);
  const [query, setQuery] = useState("");
  const [onlyOn, setOnlyOn] = useState(false);
  // The ones synced as it opened come first; they stay where they are as you pick.
  const [order] = useState<string[]>(() => [...all].sort((a, b) => Number(modeOf(a) === "off") - Number(modeOf(b) === "off") || b.used.localeCompare(a.used)).map((w) => w.id));
  const place = (w: Ws) => (order.includes(w.id) ? order.indexOf(w.id) : order.length);

  const open = new Map<string, number>();
  for (const t of tasks || []) {
    if (t.done || t.removed || t.source?.kind !== "github" || t.source.state_id !== "issue" || !t.source.team) continue;
    const key = t.source.team.toLowerCase();
    open.set(key, (open.get(key) || 0) + 1);
  }
  const on = all.filter((w) => modeOf(w) !== "off").length;
  const many = all.length > FEW;
  const needle = query.trim().toLowerCase();
  const onlySynced = many && onlyOn && on > 0;
  const shown = [...all].sort((a, b) => place(a) - place(b)).filter((w) => (!onlySynced || modeOf(w) !== "off") && (!needle || w.name.toLowerCase().includes(needle) || repoName(w.repo).toLowerCase().includes(needle)));

  return (
    <div>
      <p className="sec-t">
        Sync issues from workspaces{" "}
        <small>
          {on} of {all.length} on
        </small>
      </p>
      <div className="cn-repos">
        {many ? (
          <div className="cn-repos-bar">
            <label className="cn-repos-search">
              <Icon name="search" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                // Enter here filters; it doesn't save the form.
                onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                placeholder={`Filter ${all.length} workspaces…`}
                aria-label="Filter GitHub workspaces"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            {on > 0 ? (
              <button type="button" className={`cn-repos-pill${onlySynced ? " is-on" : ""}`} aria-pressed={onlySynced} onClick={() => setOnlyOn((v) => !v)}>
                Synced ({on})
              </button>
            ) : null}
          </div>
        ) : null}
        {shown.length ? (
          <ul className="cn-repos-list">
            {shown.map((w) => {
              const slug = repoName(w.repo);
              const n = open.get(slug.toLowerCase()) || 0;
              const mode = modeOf(w);
              return (
                <li className="cn-repo-row" key={w.id}>
                  <span className="cn-repo-link">
                    <Icon name="repo" />
                    <span className="cn-repo-meta">
                      <b>{w.name}</b>
                      <small>{slug}</small>
                    </span>
                  </span>
                  {n > 0 && mode !== "off" ? <span className="cn-repo-cnt">{n} open</span> : null}
                  <IssueSyncSeg value={mode} compact disabled={off} className="cn-repo-seg" label={`Sync issues for ${w.name}`} onChange={(next) => onPick(w.id, next)} />
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="cn-repos-empty">No matching workspaces.</p>
        )}
      </div>
    </div>
  );
}
