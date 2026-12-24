// What there is to connect, on Connectors: the MCP servers agentbook knows by name and every kind with a form of its own,
// by what they're for, under one box that searches them or takes any server's address. A server goes straight to its
// company's sign-in page (mcp.ts's connect), or to what it wants from you first (McpForms.tsx). In the modal Add opens,
// and in the card itself while you have none.
import { useState } from "react";
import type { FormEvent } from "react";
import { KNOWN_MCPS, knownAt } from "../../../plugin/shared/mcp-servers.ts";
import { Icon } from "../Icon.tsx";
import { SetRow, SetRows } from "../people/SetRows.tsx";
import { CATEGORY_LABELS, ConnectorBrand, categoryOf, openForm, setConnUi, useConnUi } from "./connectors.tsx";
import type { ConnCtx, ConnSeen, ConnectorCategory } from "./connectors.tsx";
import { Finder } from "./McpPanel.tsx";
import { connect, pressable } from "./mcp.ts";
import type { McpWhich } from "./mcp.ts";

// The address in the box, when that's what is there: "https://mcp.acme.dev/mcp", or "mcp.acme.dev" as people write one.
const HOSTLIKE = /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?$/i;
export function addressIn(q: string): { url: string; host: string } | null {
  const t = q.trim();
  if (/\s/.test(t) || !(/^https?:\/\/[^/]/i.test(t) || HOSTLIKE.test(t))) return null;
  try {
    return { url: t, host: new URL(/^https?:/i.test(t) ? t : `https://${t}`).host };
  } catch {
    return null;
  }
}

interface Pick {
  id: string;
  name: string;
  run: () => void;
}
const ORDER: ConnectorCategory[] = ["tools", "tasks", "data", "apis", "cloud"];
export function AddConnector({ x, conns, focus = true }: { x: ConnCtx; conns: ConnSeen[]; focus?: boolean }) {
  const q = useConnUi((s) => s.find);
  // What's being asked now: a server takes a second or two to say how it signs people in.
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const pick = async (key: string, which: McpWhich) => {
    if (busy) return;
    setBusy(key);
    setErr("");
    const r = await connect(which);
    setErr(r.error || "");
    pressable(r, () => setBusy(""));
  };
  const have = new Set(conns.map((c) => (c.kind === "mcp" ? c.agents?.server : c.kind)));
  const kinds = (cat: ConnectorCategory): Pick[] =>
    cat === "tools"
      ? (x.servers ? KNOWN_MCPS : []).map((k) => ({ id: k.id, name: k.name, run: () => void pick(k.id, { server: k.id }) }))
      : x.kinds.filter((k) => categoryOf(x, k.kind) === cat).map((k) => ({ id: k.kind, name: k.name, run: () => openForm(`new:${k.kind}`) }));
  const said = q.trim().toLowerCase();
  const hits = ORDER.map((cat) => ({ cat, list: kinds(cat).filter((k) => k.name.toLowerCase().includes(said)) })).filter((g) => g.list.length);
  // Names first: exe.dev and Fly.io look like addresses too.
  const at = x.servers && !hits.length ? addressIn(q) : null;
  const known = at ? knownAt(/^https?:/i.test(at.url) ? at.url : `https://${at.url}`) : null;
  const there = known?.name || at?.host || "";
  const toAddress = () => void pick("address", { url: at!.url });
  // Enter picks the one that's left.
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (at) toAddress();
    else if (hits.length === 1 && hits[0].list.length === 1) hits[0].list[0].run();
  };
  return (
    <form onSubmit={onSubmit}>
      <Finder
        name="q"
        label={x.servers ? "Search, or paste an MCP address" : "Search"}
        value={q}
        focus={focus}
        onChange={(v) => {
          setConnUi({ find: v });
          setErr("");
        }}
      />
      {at ? (
        <SetRows>
          <SetRow icon={<ConnectorBrand kind={known?.id || "address"} cat="tools" size="sm" />} name={there} end={busy ? "Connecting…" : null} label={`Connect ${there}`} open={toAddress} />
        </SetRows>
      ) : null}
      {err ? (
        <p className="auth-err" role="alert">
          {err}
        </p>
      ) : null}
      {hits.map((g) => (
        <section key={g.cat}>
          <h4 className="conn-panel-h">{CATEGORY_LABELS[g.cat]}</h4>
          <ul className="mcp-kinds">
            {g.list.map((k) => (
              <li key={k.id}>
                <button type="button" aria-label={`Connect ${have.has(k.id) ? "another " : ""}${k.name}`} aria-busy={busy === k.id || undefined} onClick={k.run}>
                  <ConnectorBrand kind={k.id} cat={g.cat} size="sm" />
                  <span>{k.name}</span>
                  {busy === k.id ? (
                    <span className="mcp-have">Connecting…</span>
                  ) : have.has(k.id) ? (
                    <span className="mcp-have" role="img" aria-label="Connected">
                      <Icon name="check" />
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {hits.length || at ? null : <p className="set-none">No connector named “{q.trim()}”.</p>}
    </form>
  );
}
