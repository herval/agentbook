import type { flowReview } from "../../../plugin/shared/routines.ts";
import { Dialog } from "../../components/Dialog.tsx";
import { Icon } from "../../components/Icon.tsx";

export type Review = ReturnType<typeof flowReview>;
type Props = {
  name: string; action: string; summary: Review; busy: boolean; error?: string;
  close: () => void; save: () => void;
};

export function StartReview({ name, action, summary: r, busy, error, close, save }: Props) {
  const start = r.next === "now" ? "Now" : r.next && new Date(r.next).toLocaleString(undefined, {
    timeZone: r.zone, weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
  return <Dialog open className="pipe-dialog flow-review" label={name} onClose={close}>
    <div className="pipe-form">
      <div className="pipe-tools">
        <h2>{name}</h2>
        <button type="button" className="icon-btn" aria-label="Close" title="Close" disabled={busy} onClick={close}><Icon name="x" /></button>
      </div>
      <dl>
        <dt>Machine</dt><dd>{r.target}</dd>
        {r.folder && <><dt>Folder</dt><dd>{r.folder}</dd></>}
        {r.thread && <>
          <dt>Thread</dt><dd>{r.thread.title}</dd>
          <dt>Agent</dt><dd>{r.thread.agent} · {r.thread.access}</dd>
        </>}
        {r.watch?.machine && r.watch.machine !== r.target && <><dt>Check on</dt><dd>{r.watch.machine}</dd></>}
        {!r.on ? <><dt>Schedule</dt><dd>Paused</dd></> :
          r.watch ? <><dt>Watch</dt><dd>{r.watch.initial ? "Current and new matches" : "New matches"}{r.watch.limit ? ` · Up to ${r.watch.limit} per hour` : ""}</dd></> :
          start ? <>
            <dt>Next run</dt><dd><strong>{start}</strong> · {r.zone}</dd>
            <dt>Next 7 days</dt><dd>{r.starts} {r.starts === "1" ? "start" : "starts"}</dd>
          </> : null}
      </dl>
      {!!r.access.length && <div className="flow-access">
        <strong>New access</strong>
        {r.access.map((s, i) => <dl key={i}>
          <dt>{s.name}</dt>
          <dd>{[
            ...s.changes, ...s.commands.map((c) => `Command · ${c}`),
            ...s.tools.map((t) => `Tool · ${t}`), ...s.widgets.map((w) => `Widget · ${w}`),
          ].map((v, j) => <div key={j}>{v}</div>)}</dd>
        </dl>)}
      </div>}
      {error && <span className="pipe-error" role="alert">{error}</span>}
      <button className="btn btn--dark" type="button" disabled={busy || !!error} onClick={save}>{busy ? "Saving…" : action}</button>
    </div>
  </Dialog>;
}
