import { useState } from "react";
import type { RoutineWatch } from "../../../plugin/shared/types.ts";
import { WATCH_HOURLY } from "../../../plugin/shared/watch.ts";
import { useRead, useSend } from "../../components/pipelines/data.ts";

type Catalog = { connectors: { id: string; name: string; kind: string; usable: boolean }[]; decider: boolean };
type Test = { error?: string; total: number; matches: { key: string; title: string }[]; now: number; ask_note?: string; ms: number };

export function Watch({ value, set, rid, batch }: {
  value: RoutineWatch; set: (next: RoutineWatch) => void; rid?: string; batch: boolean;
}) {
  const { data, error } = useRead<Catalog>("/api/watchers/setup");
  const sources = data?.connectors.filter((x) => ["linear", "github"].includes(x.kind)) || [];
  const [result, show] = useState<{ sample: string; reply: Test }>();
  const { busy, send, error: failed } = useSend(false);
  const sample = JSON.stringify([value, batch]);
  const test = result?.sample === sample && result.reply;
  const change = (p: Partial<RoutineWatch>) => set({ ...value, ...p });
  const check = async () => {
    const reply = await send<Test>("/api/watchers/test", { kind: batch ? "code" : "agent", watch: value, rid });
    if (reply) show({ sample, reply });
  };
  const w = value;
  return <section className="flow-watch">
    {w?.check ? <>
      <strong>{w.query || "Code check"} · {w.check.every}s</strong>
      <details><summary>JavaScript</summary><pre className="rt-code">{w.check.code}</pre></details>
    </> : <>
      <div className="flow-where">
        <select aria-label="Watch connector" value={w?.connector || ""} onChange={(e) => {
          const c = sources.find((x) => x.id === e.target.value);
          if (c) set({ source: c.kind, connector: c.id, query: c.kind === w?.source ? w.query : "" });
        }}>
          {!w?.connector && <option value="">{w?.source || "Choose a connector"}</option>}
          {w?.connector && !sources.some((c) => c.id === w.connector) && <option value={w.connector}>{w.connector}</option>}
          {sources.map((c) => <option value={c.id} key={c.id} disabled={!c.usable}>{c.name}{!c.usable && " · Offline"}</option>)}
        </select>
        {!sources.some((x) => x.usable) && data && <a href="#/connectors">Connect GitHub or Linear</a>}
        {w && <input aria-label="Search" placeholder={w.source === "linear" ? "assignee:me" : "is:pr is:open review-requested:@me"} maxLength={400} value={w.query} onChange={(e) => change({ query: e.target.value })} />}
      </div>
      {w?.source === "github" && <label className="pw-f">Changed files
        <input placeholder="src/billing/, README.md" value={w.filter?.files?.join(",") || ""} onChange={(e) => change({ filter: { files: e.target.value.split(",") } })} />
      </label>}
    </>}
    {w && <>
      {(data?.decider || w.ask) && <label className="pw-f">Decide
        <input placeholder="Does the change touch billing?" maxLength={300} value={w.ask || ""} onChange={(e) => change({ ask: e.target.value || null })} />
      </label>}
      <div className="flow-where">
        {!batch && <label>Runs per hour <input type="number" min={1} max={60} value={w.most_an_hour ?? WATCH_HOURLY} onChange={(e) => change({ most_an_hour: Math.max(1, Math.min(60, Math.round(Number(e.target.value)))) })} /></label>}
        <label className="switch switch--sm"><input type="checkbox" checked={!!w.also_now} onChange={(e) => change({ also_now: e.target.checked })} /><span className="track" />Include current matches</label>
        <button type="button" className="btn btn--sm btn--line" onClick={check} disabled={busy || !w.check && !w.query.trim()}>{busy ? "Testing…" : "Test watch"}</button>
      </div>
      {w.ask && <p className="flow-warning">Testing sends matches to the Decide connector.</p>}
    </>}
    {(error || failed || test?.error) && <p role="alert">{error || failed || test?.error}</p>}
    {test && !test.error && <div className="flow-match">
      <strong>{test.matches.length} {test.matches.length === 1 ? "match" : "matches"} · {test.ms} ms</strong>
      {!!test.matches.length && <ul>{test.matches.map(({ key, title }) => <li key={key}>{key} · {title}</li>)}</ul>}
      {test.ask_note && <p>{test.ask_note}</p>}
    </div>}
  </section>;
}
