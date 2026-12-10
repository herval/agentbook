// An API connector of yours on Connectors (OpenAI, Gemini, Jev: design/api-connectors.md): each API it offers your
// agents with its switch (Off, On, Ask first), its model, and its calls today; Try, for one that can be tried here;
// what it spent today against its day limit, and the workspaces it leaves out; and its log.
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { getJSON, post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import { toast } from "../../lib/toast.ts";
import type { ApiInfo, ApiSwitch } from "../../../plugin/shared/apis.ts";
import { dayLimitOf, leftOut, modelKey, switchKey, switchOf } from "../../../plugin/shared/apis.ts";
import { Icon } from "../Icon.tsx";
import { Menu } from "../Menu.tsx";
import { ConnectorBrand, SyncBtn, kindOf, openForm, reloadConnectors, removeConnector, setConnUi, useConnUi } from "./connectors.tsx";
import type { ConnCtx, ConnSeen } from "./connectors.tsx";

const money = (usd: number | null | undefined) => (usd == null ? "$0" : usd >= 0.01 ? `$${usd.toFixed(2)}` : usd > 0 ? `$${usd.toFixed(4)}` : "$0");
const SWITCH_LABEL: Record<ApiSwitch, string> = { off: "Off", on: "On", ask: "Ask first" };

// A setting of the connector's changed (an API's switch, its model): saved, and the list read again.
async function setSettings(id: string, settings: Record<string, string>) {
  const r = await post(`/api/connectors`, { id, settings });
  if (!r.ok) toast(r.data.error || "That didn't save. Try again.");
  reloadConnectors();
}

function SwitchSeg({ value, label, onChange }: { value: ApiSwitch; label: string; onChange: (v: ApiSwitch) => void }) {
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
function ModelPick({ c, a }: { c: ConnSeen; a: ApiInfo }) {
  const [list, setList] = useState<string[] | null>(null);
  const [open, setOpen] = useState(false);
  const cur = c.settings?.[modelKey(a.id)] || a.model;
  if (!open)
    return (
      <button
        type="button"
        className="cn-api-model"
        title="Change its model"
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
      autoFocus
      defaultValue={cur}
      onBlur={() => setOpen(false)}
      onChange={(e) => {
        setOpen(false);
        setSettings(c.id, { [modelKey(a.id)]: e.target.value === a.model ? "" : e.target.value });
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
// Try an API from its card: a prompt for text and images, a yes/no question about some text for decide.
function TryBox({ c, a, onClose }: { c: ConnSeen; a: ApiInfo; onClose: () => void }) {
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
    const r = await post<TryReply>(`/api/connectors/${encodeURIComponent(c.id)}/try`, { api: a.id, input });
    setBusy(false);
    setGot(r.ok ? r.data : { error: r.data.error || "It didn't work." });
    reloadConnectors();
  };
  return (
    <form className="cn-try" onSubmit={run}>
      {decide ? <textarea name="about" rows={3} placeholder="What it's about: some text" /> : null}
      <div className="cn-try-row">
        <input name="prompt" type="text" placeholder={decide ? "A yes/no question about it" : a.id === "image" ? "What to make" : "Ask it something"} autoFocus autoComplete="off" />
        <button className="btn btn--sm btn--dark" type="submit" disabled={busy}>
          {busy ? "…" : "Run"}
        </button>
        <button className="btn btn--sm" type="button" onClick={onClose}>
          Close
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

export function ApiConnectorCard({ c, x }: { c: ConnSeen; x: ConnCtx }) {
  const removing = useConnUi((s) => s.removing === c.id);
  const [trying, setTrying] = useState<string | null>(null);
  const [log, setLog] = useState(false);
  const k = kindOf(x, c.kind);
  const apis = k?.apis || [];
  const use = x.usage?.find((u) => u.id === c.id);
  const limit = use?.limit ?? dayLimitOf(c.settings);
  const spent = use?.spent || 0;
  const on = apis.filter((a) => switchOf(c.settings, a.id) !== "off").length;
  const tone: "ok" | "warn" | "err" | "idle" = c.off ? "idle" : c.error ? "err" : spent >= limit ? "warn" : c.who ? "ok" : "idle";
  const status = c.off ? "Off" : c.error ? "Can't reach" : spent >= limit ? "Day limit" : on ? `${on} on` : "All off";
  const out = leftOut(c.settings);
  const flip = (a: ApiInfo, v: ApiSwitch) => {
    // One that can cost dollars a call starts at Ask first.
    if (a.ask_first && switchOf(c.settings, a.id) === "off" && v === "on") {
      toast(`${a.name} starts at Ask first: one call can cost dollars. Pick On again to stop asking.`);
      v = "ask";
    }
    setSettings(c.id, { [switchKey(a.id)]: v });
  };
  return (
    <article className="card cn-card cn-api-card">
      <div className="cn-card-head">
        <ConnectorBrand kind={c.kind} cat="apis" />
        <div className="cn-card-title">
          <div className="cn-card-title-row">
            <b>{c.name}</b>
            <span className="cn-tag cn-tag--apis">APIs</span>
          </div>
          {c.who ? <span className="cn-card-sub" title={c.who}>{c.who}</span> : null}
        </div>
        <span className={`cn-st${tone !== "idle" ? ` cn-st--${tone}` : ""}`}>
          <i className={`cn-dot${tone !== "idle" ? ` cn-dot--${tone}` : ""}`} />
          {status}
        </span>
      </div>
      {c.error ? <p className="auth-err">{c.error}</p> : null}
      <p className="cn-api-lede">Your agents call these with ab_api, and agentbook makes each call with your key, which never reaches them. An API that's on lets them send {c.name} what they're working on.</p>
      <ul className="cn-api-rows">
        {apis.map((a) => {
          const sw = switchOf(c.settings, a.id);
          const today = use?.apis?.[a.id];
          return (
            <li key={a.id} className={`cn-api-row${sw === "off" ? " is-off" : ""}`}>
              <div className="cn-api-name">
                <b>{a.name}</b>
                <small>{a.about}</small>
                <small className="cn-api-meta">
                  {sw !== "off" ? <ModelPick c={c} a={a} /> : <span>{c.settings?.[modelKey(a.id)] || a.model}</span>}
                  <span>{a.price}</span>
                  {today?.n ? (
                    <span>
                      {today.n} today, {money(today.usd)}
                    </span>
                  ) : null}
                </small>
              </div>
              <div className="cn-api-acts">
                <SwitchSeg value={sw} label={`${a.name}: off, on, or ask first`} onChange={(v) => flip(a, v)} />
                {a.try && sw !== "off" && !c.off ? (
                  <button className="btn btn--sm" type="button" onClick={() => setTrying(trying === a.id ? null : a.id)}>
                    Try
                  </button>
                ) : null}
              </div>
              {trying === a.id ? <TryBox c={c} a={a} onClose={() => setTrying(null)} /> : null}
            </li>
          );
        })}
      </ul>
      <div className="cn-kv">
        <div className="cn-kv-item">
          <span className="cn-kv-k">Spent today</span>
          <span className="cn-kv-v">
            {money(spent)} of {money(limit)}
          </span>
        </div>
        <div className="cn-kv-item">
          <span className="cn-kv-k">Who can use it</span>
          <span className="cn-kv-v">{out.length ? `Your agents, but not in ${out.join(", ")}` : "All your agents"}</span>
        </div>
      </div>
      {log ? <ApiLog c={c} /> : null}
      {removing ? (
        <div className="cn-confirm">
          <span>
            <b>Remove {c.name}?</b>
            <small>Your agents can't call its APIs after, and its log goes with it.</small>
          </span>
          <div className="cn-confirm-acts">
            <button className="btn btn--sm btn--red" type="button" onClick={() => removeConnector(c.id)}>
              Remove
            </button>
            <button className="btn btn--sm" type="button" onClick={() => setConnUi({ removing: null })}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="cn-foot">
          <SyncBtn className="btn btn--sm" id={c.id} disabled={c.syncing || c.off}>
            <Icon name="sync" />
            Check key
          </SyncBtn>
          <button className="btn btn--sm" type="button" onClick={() => setLog(!log)}>
            {log ? "Hide log" : "Log"}
          </button>
          <div className="cn-foot-r">
            <button className="btn btn--sm" type="button" onClick={() => openForm(c.id)}>
              <Icon name="pencil" />
              Edit
            </button>
            <Menu className="cn-more" menuClass="fb-menu cn-more-menu" label={`More actions for ${c.name}`} title="More" button={<Icon name="dots" />}>
              {(close) => (
                <button
                  type="button"
                  className="fb-row fb-row--warn"
                  onClick={() => {
                    close();
                    removeConnector(c.id);
                  }}
                >
                  <Icon name="x" />
                  Remove
                </button>
              )}
            </Menu>
          </div>
        </div>
      )}
    </article>
  );
}
