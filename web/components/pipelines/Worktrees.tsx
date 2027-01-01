import { useState } from "react";
import type { KeptTrees } from "../../../plugin/shared/pipelines.ts";
import { dayTime } from "../../lib/format.ts";
import { flowResultHref, threadHref } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { Loading } from "../Loading.tsx";
import { useRead, useSend } from "./data.ts";

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
export function Worktrees({ flow }: { flow: string }) {
  const [review, set] = useState(false);
  const url = "/api/flow-trees/" + encodeURIComponent(flow);
  const { data, error, refresh } = useRead<KeptTrees>(url);
  const total = data?.targets.reduce((n, x) => n + x.trees.length, 0);
  const gaps = error || data?.targets.some((x) => x.error);
  if (!total && !gaps && !review) return null;
  return <>
    <button type="button" className="btn btn--line btn--sm" onClick={() => set(true)}>
      <Icon name="worktree" />{total ? count(total, "worktree") : "Worktrees"}
    </button>
    {review && <Review url={url} flow={flow} close={() => { set(false); refresh(); }} />}
  </>;
}

function Review({ url, flow, close }: { url: string; flow: string; close: () => void }) {
  const { data, error, refresh } = useRead<KeptTrees>(url + "?preview");
  const { send, busy, error: failed } = useSend(false);
  const [selected, choose] = useState<string[]>([]);
  const skipped = data?.targets.flatMap((t) => t.error || []).join(" ");
  const active = data?.targets.find((t) => t.trees.some((r) => selected.includes(r.snapshot)));
  const trees = active?.trees.filter((r) => selected.includes(r.snapshot)).map(({ id, branch, snapshot }) => ({ id, branch, snapshot })) || [];
  async function discard() {
    if (!active || !trees.length) return;
    const x = await send<{ removed: string[] }>(url, { machine: active.machine, folder: active.folder, trees });
    if (x) {
      const left = trees.length - (x.removed?.length || 0);
      toast(left ? `Kept ${count(left, "worktree")} after rechecking.` : `Discarded ${count(trees.length, "worktree")}.`);
      close();
    }
  }
  return <Dialog className="pipe-dialog" label="Worktrees" open onClose={busy ? () => {} : close}>
    <div className="pipe-form flow-trees">
      <div className="pipe-tools">
        <h2>Worktrees</h2>
        <button type="button" className="icon-btn" title="Close" aria-label="Close" disabled={busy} onClick={close}><Icon name="x" /></button>
      </div>
      {!data && !error && <Loading />}
      {data?.targets.map((t) => !t.trees.length ? null : <fieldset key={t.machine + t.folder} disabled={busy || !!active && t !== active}>
        <legend>{t.machine}</legend>
        {t.trees.map((r) => {
          const key = r.snapshot;
          const href = r.thread ? threadHref(r.thread) : flowResultHref(flow.slice(8), r.id);
          return <div key={r.id}>
            <label>
              <input type="checkbox" checked={selected.includes(key)} disabled={!key || selected.length >= 50 && !selected.includes(key)}
                onChange={(e) => choose(e.target.checked ? [...selected, key] : selected.filter((k) => k !== key))} />
              <span><b>{r.branch}</b><br />{r.reason || [count(r.files, "changed file"), count(r.commits, "commit")].join(" · ")}</span>
            </label>
            <a href={href} onClick={close}>{dayTime(r.at)}</a>
          </div>;
        })}
      </fieldset>)}
      {data && !skipped && !data.targets.some((t) => t.trees.length) && <p>No worktrees left.</p>}
      {(error || skipped || failed) && <div className="pipe-error" role="alert">{failed || error || skipped}
        <button type="button" disabled={busy} className="btn btn--line" onClick={() => { choose([]); refresh(); }}>Retry</button>
      </div>}
      {!!trees.length && <div className="pw-foot"><span>Deletes the selected branches and files, including ignored files. No undo.</span>
        <button type="button" disabled={busy} className="btn btn--dark" onClick={discard}>Discard {count(trees.length, "worktree")}</button>
      </div>}
    </div>
  </Dialog>;
}
