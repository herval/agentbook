// Browse and install agents from the official ACP Registry on one machine, and manage env/removal for configured
// generic ACP agents. The browser only ever sends a registry id; the machine resolves downloads and verifies sha256.

import { useCallback, useEffect, useMemo, useState } from "react";
import { getJSON, post } from "../../lib/api.ts";
import { toast } from "../../lib/toast.ts";
import type { AcpRegistryAgent, AcpRegistryResponse, AgentRow } from "../../lib/types.ts";

const enc = encodeURIComponent;

function EnvEditor({ rows, onChange }: { rows: { key: string; value: string }[]; onChange: (next: { key: string; value: string }[]) => void }) {
  return (
    <div className="acp-env-list">
      {rows.map((r, i) => (
        <div key={i} className="acp-env-row">
          <input
            aria-label="Environment variable name"
            placeholder="API_KEY_NAME"
            value={r.key}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))}
          />
          <input
            aria-label="Environment variable value"
            type="password"
            placeholder="value"
            value={r.value}
            autoComplete="off"
            onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
          />
          <button type="button" className="btn btn--sm" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            Remove
          </button>
        </div>
      ))}
      <button type="button" className="btn btn--sm btn--line" onClick={() => onChange([...rows, { key: "", value: "" }])}>
        + Add env var
      </button>
    </div>
  );
}

function buildEnv(rows: { key: string; value: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows) {
    const k = r.key.trim();
    if (k && r.value) out[k] = r.value;
  }
  return out;
}

export function AcpCatalog({ machine, done }: { machine: string; done: () => void }) {
  const [data, setData] = useState<AcpRegistryResponse | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [showNative, setShowNative] = useState(false);
  const [picking, setPicking] = useState<AcpRegistryAgent | null>(null);
  const [name, setName] = useState("");
  const [envRows, setEnvRows] = useState<{ key: string; value: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [installError, setInstallError] = useState("");

  const load = useCallback(
    async (refresh = false) => {
      setLoading(true);
      setError("");
      try {
        const r = await getJSON<AcpRegistryResponse>(`/api/acp/registry?machine=${enc(machine)}${refresh ? "&refresh=1" : ""}`);
        setData(r);
      } catch (e) {
        setError((e as Error).message || "Couldn't load the ACP Registry.");
      } finally {
        setLoading(false);
      }
    },
    [machine],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.agents || []).filter((a) => {
      if (!showNative && a.native) return false;
      if (!q) return true;
      return `${a.name} ${a.id} ${a.description}`.toLowerCase().includes(q);
    });
  }, [data, query, showNative]);

  const nativeCount = useMemo(() => (data?.agents || []).filter((a) => a.native).length, [data]);

  const startInstall = (a: AcpRegistryAgent) => {
    setPicking(a);
    setName(a.name);
    setEnvRows([]);
    setInstallError("");
  };

  const submitInstall = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!picking) return;
    setBusy(true);
    setInstallError("");
    try {
      const env = buildEnv(envRows);
      const r = await post<{ agent?: { name: string; version?: string | null }; probe?: { ok?: boolean; error?: string | null } }>(
        `/api/acp/install?machine=${enc(machine)}`,
        { registry_id: picking.id, name: name.trim() || picking.name, ...(Object.keys(env).length ? { env } : {}) },
      );
      if (!r.ok) {
        if (!r.data?.passkey) setInstallError(r.data?.error || "Couldn't install this ACP agent.");
        return;
      }
      const warn = r.data?.probe && !r.data.probe.ok ? ` Installed, but check sign-in/keys: ${r.data.probe.error}` : "";
      toast(`${r.data?.agent?.name || picking.name} added on ${machine}.${warn}`);
      done();
    } catch (e) {
      setInstallError((e as Error).message || "Couldn't reach this machine.");
    } finally {
      setBusy(false);
    }
  };

  if (picking) {
    return (
      <form className="stack new-agent-form" onSubmit={submitInstall}>
        <div className="new-agent-step">
          <button type="button" className="btn btn--sm btn--line" disabled={busy} onClick={() => setPicking(null)}>
            Back
          </button>
          <h3>
            {picking.name} <small className="muted">v{picking.version}</small>
          </h3>
        </div>
        {picking.description && <p className="muted">{picking.description}</p>}
        {picking.native && (
          <p className="muted">
            Note: agentbook already has a built-in <b>{picking.native.label}</b> runtime with richer local integration. You can still install its ACP version if you prefer.
          </p>
        )}
        <label className="field">
          Name
          <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} required autoComplete="off" />
        </label>
        <div className="field">
          <label>
            Environment variables <span className="muted">(optional, kept on {machine} only)</span>
          </label>
          <EnvEditor rows={envRows} onChange={setEnvRows} />
          <small>API keys stay in {machine}&rsquo;s local acp.json and never sync to agentbook-server.</small>
        </div>
        {installError && (
          <p className="auth-err" role="alert">
            {installError}
          </p>
        )}
        <div className="row-acts">
          <button className="btn btn--dark" disabled={busy}>
            {busy ? "Installing…" : `Install (${picking.dist})`}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => setPicking(null)}>
            Cancel
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="stack acp-catalog">
      <div className="acp-catalog-bar">
        <input
          type="search"
          aria-label="Filter ACP Registry agents"
          placeholder="Search ACP Registry (OpenCode, Goose, Copilot…)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="button" className="btn btn--sm btn--line" disabled={loading} onClick={() => void load(true)}>
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      {error && (
        <p className="auth-err" role="alert">
          {error}
        </p>
      )}
      {!loading && !error && (
        <div className="acp-catalog-list">
          {filtered.map((a) => (
            <div key={a.id} className="acp-row">
              <div className="acp-row-main">
                <div className="acp-row-head">
                  <b>{a.name}</b>
                  <code className="machine-ver">{a.version}</code>
                  {a.dist && <span className="chip">{a.dist}</span>}
                  {a.installed && <span className="chip chip--done">Installed</span>}
                  {a.native && <span className="chip chip--off">Built-in: {a.native.label}</span>}
                </div>
                {a.description && <p className="acp-row-desc">{a.description}</p>}
              </div>
              <div className="acp-row-act">
                <button type="button" className="btn btn--sm btn--line" disabled={!a.supported} onClick={() => startInstall(a)}>
                  {!a.supported ? "Unsupported" : a.installed ? "Reinstall" : "Install"}
                </button>
              </div>
            </div>
          ))}
          {!filtered.length && <p className="list-empty">No matching agents in the ACP Registry.</p>}
        </div>
      )}
      {nativeCount > 0 && (
        <label className="acp-toggle">
          <input type="checkbox" checked={showNative} onChange={(e) => setShowNative(e.target.checked)} />
          <span>Show {nativeCount} agents that already have a built-in agentbook runtime</span>
        </label>
      )}
      <p className="acp-cli-hint muted">
        Custom local ACP harness? Run on {machine}: <code>agentbook-cli acp add &lt;name&gt; -- &lt;cmd&gt; [args…]</code>
      </p>
    </div>
  );
}

export function AcpManageForm({ agent, machine, done }: { agent: AgentRow; machine: string; done: () => void }) {
  const existingKeys = agent.acp?.envKeys || [];
  const [envRows, setEnvRows] = useState<{ key: string; value: string }[]>([]);
  const [unsetKeys, setUnsetKeys] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const env = buildEnv(envRows);
      const r = await post(`/api/acp/configure?machine=${enc(machine)}`, {
        agent: agent.id,
        ...(Object.keys(env).length ? { env } : {}),
        ...(unsetKeys.length ? { unset: unsetKeys } : {}),
      });
      if (!r.ok) {
        if (!r.data?.passkey) setError(r.data?.error || "Couldn't save ACP configuration.");
        return;
      }
      toast(`Updated ${agent.name} on ${machine}.`);
      done();
    } catch (e) {
      setError((e as Error).message || "Couldn't reach this machine.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await post(`/api/acp/configure?machine=${enc(machine)}`, { agent: agent.id, remove: true });
      if (!r.ok) {
        if (!r.data?.passkey) setError(r.data?.error || "Couldn't remove this ACP agent.");
        return;
      }
      toast(`Removed ${agent.name} from ${machine}.`);
      done();
    } catch (e) {
      setError((e as Error).message || "Couldn't reach this machine.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="stack new-agent-form" onSubmit={save}>
      <p className="muted">
        Environment variables stay in {machine}&rsquo;s local <code>acp.json</code>. Changing them restarts {agent.name}&rsquo;s ACP server between turns.
      </p>
      {!!existingKeys.length && (
        <div className="field">
          <label>Saved variables</label>
          <div className="acp-saved-keys">
            {existingKeys.map((k) => {
              const removing = unsetKeys.includes(k);
              return (
                <button
                  key={k}
                  type="button"
                  className={`chip${removing ? " chip--off" : ""}`}
                  title={removing ? "Click to keep" : "Click to remove on save"}
                  onClick={() => setUnsetKeys(removing ? unsetKeys.filter((x) => x !== k) : [...unsetKeys, k])}
                >
                  {k} {removing ? "✕" : "· saved"}
                </button>
              );
            })}
          </div>
          <small>Click a saved variable to mark it for removal, or add its name below to replace its value.</small>
        </div>
      )}
      <div className="field">
        <label>Add or replace variables</label>
        <EnvEditor rows={envRows} onChange={setEnvRows} />
      </div>
      {error && (
        <p className="auth-err" role="alert">
          {error}
        </p>
      )}
      <div className="row-acts">
        <button className="btn btn--dark" disabled={busy || (!Object.keys(buildEnv(envRows)).length && !unsetKeys.length)}>
          {busy ? "Saving…" : "Save env"}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void remove()}>
          Remove agent
        </button>
      </div>
    </form>
  );
}
