// Share exactly the visible text. Never send a link to a thread, the
// graph, or its inputs as a side effect of sharing a result.
import { useState } from "react";
import type { reasonsFor } from "../../../plugin/shared/flow-values.ts";
import { useRead } from "../../components/pipelines/data.ts";
import { dayTime } from "../../lib/format.ts";
import { toast } from "../../lib/toast.ts";
import type { RoutineRun } from "../../../plugin/shared/types.ts";

type Why = ReturnType<typeof reasonsFor>;
function Paths({ why }: { why: Why }) {
  return <ol className="flow-paths">{why.visits.map((x, index) =>
    <li key={index}>
      <strong>{x.name}{x.next && " → " + x.next}</strong>
      <small>{[index === 0 && why.version, x.source].filter(Boolean).join(" · ")}</small>
      {x.result && <p>{x.result}</p>}
      {!!x.values.length && <code>{x.values.join(", ")}</code>}
      {x.rule && <p>{x.rule}</p>}
    </li>)}</ol>;
}
function Recorded({ url }: { url: string }) {
  const { data, error } = useRead<{ why: Why }>(url);
  return data?.why ? <Paths why={data.why} /> : <p>{error || "Loading…"}</p>;
}

type Props = {
  name: string; at: string; status: string;
  thread?: string; version?: number; why?: Why; run?: RoutineRun;
  count?: number; summary?: string;
  controls?: ReturnType<typeof useResultPanel>;
};

// A live run moves the buttons between the status and the last report.
// Let the conversation keep the open panel while the buttons move.
export function useResultPanel() {
  const [panel, show] = useState("");
  const [include, setInclude] = useState(false);
  const [fallback, select] = useState(false);
  return { panel, show, include, setInclude, fallback, select };
}

export function ResultActions({ name, at, status, thread, version, why, run, count, summary, controls }: Props) {
  const own = useResultPanel();
  const { panel, show, include, setInclude, fallback, select } = controls ?? own;
  const text = [name, [dayTime(at), status, count && `${count} ${count === 1 ? "step" : "steps"}`].filter(Boolean).join(" · "), include && summary].filter(Boolean).join("\n");
  async function share() {
    try {
      if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); toast("Result copied."); }
      show("");
    } catch (e) {
      if (e.name !== "AbortError") select(true);
    }
  }
  const toggle = (which: string) => {
    setInclude(false);
    select(false);
    show(panel === which ? "" : which);
  };
  return <div className="flow-result-actions">
    <div>
      <button type="button" aria-expanded={panel === "why"} className="btn btn--sm btn--line" onClick={() => toggle("why")}>Why?</button>
      <button type="button" aria-expanded={panel === "share"} className="btn btn--sm btn--line" onClick={() => toggle("share")}>Share result</button>
    </div>
    {panel === "why" && (why ? <Paths why={why} /> :
      thread ? <Recorded url={`/api/sessions/${encodeURIComponent(thread)}/pipeline?why=${version}`} /> :
      run && <p>{[`v${run.v}`, run.skipped || run.error || run.summary || status].join(" · ")}</p>)}
    {panel === "share" && <section className="flow-share">
      <pre>{text}</pre>
      {summary && <label><input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} /> Include summary</label>}
      {fallback ? <textarea readOnly onFocus={(e) => e.currentTarget.select()} value={text} aria-label="Result" /> :
        <button type="button" className="btn btn--sm btn--dark" onClick={share}>{typeof navigator.share === "function" ? "Share" : "Copy result"}</button>}
    </section>}
  </div>;
}
