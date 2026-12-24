// An API connector's panel on Connectors (OpenAI, Gemini, Jev: design/api-connectors.md): what it spent today against its
// day limit, with its log, and the workspaces it leaves out; then each API it offers your agents with its switch (Off,
// On, Ask first), its model, its price and its calls today, and Try, for one that can be tried here.
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { getJSON, post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import type { ApiInfo, ApiSwitch } from "../../../plugin/shared/apis.ts";
import { dayLimitOf, leftOut, modelKey, switchKey, switchOf } from "../../../plugin/shared/apis.ts";
import { SetRow, SetRows } from "../people/SetRows.tsx";
import type { RowState } from "../people/SetRows.tsx";
import { ConnPanel } from "./ConnPanel.tsx";
import { kindOf, reloadConnectors } from "./connectors.tsx";
import type { ConnCtx, ConnSeen } from "./connectors.tsx";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const money = (usd: number | null | undefined) => (usd == null ? "$0" : usd >= 0.01 ? `$${usd.toFixed(2)}` : usd > 0 ? `$${usd.toFixed(4)}` : "$0");
export const SWITCH_LABEL: Record<ApiSwitch, string> = { off: "Off", on: "On", ask: "Ask first" };

// A setting of the connector's changed (an API's switch, its model): saved, and the list read again. -> why it wasn't.
async function setSettings(id: string, settings: Record<string, string>): Promise<string> {
  const r = await post(`/api/connectors`, { id, settings }, { quiet: true });
  reloadConnectors();
  return r.ok ? "" : r.data.error || "Couldn't save.";
}

// Off, On or Ask first: an API's, and an MCP server's Reads and Changes (McpPanel.tsx).
export function SwitchSeg({ value, label, onChange }: { value: ApiSwitch; label: string; onChange: (v: ApiSwitch) => void }) {
  return (
    <span className="seg" role="radiogroup" aria-label={label}>
      {(["off", "on", "ask"] as ApiSwitch[]).map((v) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? "is-on" : undefined} onClick={() => value !== v && onChange(v)}>
          {SWITCH_LABEL[v]}
        </button>
      ))}
    </span>
  );
}

// An API's model: the connector's pick, or the kind's default; changed from the models its key can use, as the
// provider lists them (asked for when it's opened).
function ModelPick({ c, a, save }: { c: ConnSeen; a: ApiInfo; save: (settings: Record<string, string>) => void }) {
  const [list, setList] = useState<string[] | null>(null);
  const [open, setOpen] = useState(false);
  const cur = c.settings?.[modelKey(a.id)] || a.model;
  if (!open)
    return (
      <button
        type="button"
        className="cn-api-model"
        aria-label={`Model for ${a.name}: ${cur}`}
        onClick={async () => {
          setOpen(true);
          const r = await getJSON<{ models?: string[] }>(`/api/connectors/${encodeURIComponent(c.id)}/models?api=${encodeURIComponent(a.id)}`);
          setList(r?.models || []);
        }}
      >
        {cur}
      </button>
    );
  const options = [...new Set([cur, a.model, ...(list || [])])];
  return (
    <select
      className="cn-api-model"
      aria-label={`Model for ${a.name}`}
      autoFocus
      defaultValue={cur}
      onBlur={() => setOpen(false)}
      onChange={(e) => {
        setOpen(false);
        save({ [modelKey(a.id)]: e.target.value === a.model ? "" : e.target.value });
      }}
    >
      {options.map((m) => (
        <option key={m} value={m}>
          {m}
          {m === a.model ? " (default)" : ""}
        </option>
      ))}
      {list === null ? <option disabled>Loading…</option> : null}
    </select>
  );
}

type TryReply = { error?: string; text?: string; json?: unknown; files?: { url: string; name: string; type: string; size: number }[]; usd?: number; ms?: number; model?: string; job?: { id: string; state: string } };
// Try an API from its row: a prompt for text and images, a yes/no question about some text for decide.
function TryBox({ c, a }: { c: ConnSeen; a: ApiInfo }) {
  const [busy, setBusy] = useState(false);
  const [got, setGot] = useState<TryReply | null>(null);
  const decide = a.id === "decide";
  const run = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const prompt = String(f.get("prompt") || "").trim();
    if (!prompt) return;
    const input = decide ? { about: String(f.get("about") || ""), questions: { answer: { type: "yes_no", ask: prompt } } } : { prompt };
    setBusy(true);
    setGot(null);
    const r = await post<TryReply>(`/api/connectors/${encodeURIComponent(c.id)}/try`, { api: a.id, input }, { quiet: true });
    setBusy(false);
    setGot(r.ok ? r.data : { error: r.data.error || `No answer from ${c.name}.` });
    reloadConnectors();
  };
  return (
    <form className="cn-try" onSubmit={run}>
      {decide ? <textarea name="about" rows={3} aria-label="Text" placeholder="Text to ask about" /> : null}
      <div className="cn-try-row">
        <input name="prompt" type="text" aria-label="Prompt" placeholder={decide ? "Yes or no question" : a.id === "image" ? "Picture to make" : "Question"} autoFocus autoComplete="off" />
        <button className="btn btn--sm btn--dark" type="submit" disabled={busy}>
          {busy ? "…" : "Run"}
        </button>
      </div>
      {got?.error ? <p className="auth-err">{got.error}</p> : null}
      {got && !got.error ? (
        <div className="cn-try-out">
          {(got.files || []).map((f) =>
            f.type.startsWith("image/") ? (
              <img key={f.url} src={f.url} alt={f.name} />
            ) : f.type.startsWith("audio/") ? (
              <audio key={f.url} src={f.url} controls />
            ) : (
              <a key={f.url} href={f.url} target="_blank" rel="noopener">
                {f.name}
              </a>
            ),
          )}
          {got.json !== undefined ? <pre>{JSON.stringify(got.json, null, 1)}</pre> : got.text ? <pre>{got.text}</pre> : null}
          <small className="muted">
            {[got.model, money(got.usd), got.ms != null ? `${(got.ms / 1000).toFixed(1)} s` : null].filter(Boolean).join(" · ")}
          </small>
        </div>
      ) : null}
    </form>
  );
}

type LogRow = { id: string; at: string; api: string; model: string; via: string; outcome: string; error: string | null; usd: number; ms: number; prompt: string };
function ApiLog({ c }: { c: ConnSeen }) {
  const [rows, setRows] = useState<LogRow[] | null>(null);
  useEffect(() => {
    getJSON<{ calls?: LogRow[] }>(`/api/connectors/${encodeURIComponent(c.id)}/log`).then((r) => setRows(r?.calls || []));
  }, [c.id]);
  if (!rows) return <p className="muted">Loading…</p>;
  if (!rows.length) return <p className="muted">No calls yet.</p>;
  return (
    <ul className="cn-api-log">
      {rows.map((r) => (
        <li key={r.id} title={r.error || r.prompt}>
          <span>{agoText(r.at)}</span>
          <b>{r.api}</b>
          <span className="muted">{r.via === "page" ? "Try" : r.via === "agentbook" ? "agentbook" : "an agent"}</span>
          <span className={r.outcome === "ok" || r.outcome === "job" ? "" : "cn-api-bad"}>{r.outcome === "ok" ? money(r.usd) : r.outcome === "job" ? `job, ${money(r.usd)}` : r.outcome}</span>
        </li>
      ))}
    </ul>
  );
}

export function ApiConnectorPanel({ c, x, state }: { c: ConnSeen; x: ConnCtx; state: RowState }) {
  const [trying, setTrying] = useState<string | null>(null);
  const [log, setLog] = useState(false);
  const [err, setErr] = useState("");
  // The API whose On became Ask first: one call can cost dollars.
  const [asked, setAsked] = useState<string | null>(null);
  const apis = kindOf(x, c.kind)?.apis || [];
  const use = x.usage?.find((u) => u.id === c.id);
  const out = leftOut(c.settings);
  const save = async (settings: Record<string, string>) => setErr(await setSettings(c.id, settings));
  const flip = (a: ApiInfo, v: ApiSwitch) => {
    const first = !!a.ask_first && switchOf(c.settings, a.id) === "off" && v === "on";
    setAsked(first ? a.id : null);
    void save({ [switchKey(a.id)]: first ? "ask" : v });
  };
  return (
    <ConnPanel
      c={c}
      cat="apis"
      state={state}
      sync="Check key"
      after={
        <>
          <h3 className="conn-panel-h">APIs</h3>
          {err ? (
            <p className="auth-err" role="alert">
              {err}
            </p>
          ) : null}
          <SetRows>
            {apis.map((a) => {
              const sw = switchOf(c.settings, a.id);
              const today = use?.apis?.[a.id];
              return (
                <SetRow
                  key={a.id}
                  wide
                  name={a.name}
                  sub={sw === "off" ? null : <ModelPick c={c} a={a} save={(x) => void save(x)} />}
                  note={asked === a.id ? `One call can cost dollars, so ${a.name} starts at Ask first.` : `${cap(a.price)}${today?.n ? ` · ${today.n} today, ${money(today.usd)}` : ""}`}
                  end={
                    <>
                      {a.try && sw !== "off" && !c.off ? (
                        <button className="btn btn--sm" type="button" aria-label={`Try ${a.name}`} aria-expanded={trying === a.id} onClick={() => setTrying(trying === a.id ? null : a.id)}>
                          Try
                        </button>
                      ) : null}
                      <SwitchSeg value={sw} label={`${a.name}: off, on, or ask first`} onChange={(v) => flip(a, v)} />
                    </>
                  }
                >
                  {trying === a.id && sw !== "off" ? <TryBox c={c} a={a} /> : null}
                </SetRow>
              );
            })}
          </SetRows>
        </>
      }
    >
      {c.who ? <SetRow name="Key" end={c.who.replace(/^A key that/, "Can").replace(/^Can can /, "Can ")} /> : null}
      <SetRow
        name="Spent today"
        end={
          <>
            {money(use?.spent || 0)} of {money(use?.limit ?? dayLimitOf(c.settings))}
            <button className="btn btn--sm" type="button" aria-expanded={log} onClick={() => setLog(!log)}>
              Log
            </button>
          </>
        }
      >
        {log ? <ApiLog c={c} /> : null}
      </SetRow>
      {out.length ? (
        <SetRow
          name="Not used in"
          end={
            <>
              {out.join(", ")}
              <button className="btn btn--sm" type="button" onClick={() => void save({ leave_out: "" })}>
                Allow
              </button>
            </>
          }
        />
      ) : null}
    </ConnPanel>
  );
}
