import { connectorsHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { Icon } from "../Icon.tsx";
import { BrandIcon, ConnectorBrand, SyncBtn, closeForm, goConnect, taskConnectorsOf } from "./connectors.tsx";
import type { ConnSeen } from "./connectors.tsx";
import { agoText } from "../../lib/format.ts";

// Beside the Tasks page: where its tasks come from, when each last synced, and a button to sync it now;
// when no task connectors are active, offers quick setup for Linear, GitHub, and other connectors.
export function ConnectorsCard() {
  const connectors = useApp((s) => s.data?.connectors);
  const on = taskConnectorsOf(connectors);
  if (!on.length) {
    return (
      <section className="card rail-card conn-import">
        <div className="conn-import-top">
          <h3>Import tasks</h3>
          <a href={connectorsHref()} onClick={() => closeForm()}>
            All connectors
          </a>
        </div>
        <p className="conn-import-lede">Sync issues assigned to you so you can dispatch them to agents without copy-pasting.</p>
        <div className="conn-import-list">
          <div className="conn-import-row">
            <ConnectorBrand kind="linear" size="sm" />
            <span>
              <b>Linear</b>
              <small>Issues · closes on tick</small>
            </span>
            <button className="btn" type="button" onClick={() => goConnect("linear")}>
              Connect
            </button>
          </div>
          <div className="conn-import-row">
            <ConnectorBrand kind="github" size="sm" />
            <span>
              <b>GitHub</b>
              <small>Issues &amp; PR reviews</small>
            </span>
            <button className="btn" type="button" onClick={() => goConnect("github")}>
              Connect
            </button>
          </div>
          <div className="conn-import-row">
            <span className="cn-brand cn-brand--sm cn-brand--more">
              <Icon name="plug" />
            </span>
            <span>
              <b>Other tools</b>
              <small>Configure in Settings</small>
            </span>
            <button className="btn" type="button" onClick={() => goConnect()}>
              Open
            </button>
          </div>
        </div>
        <div className="conn-import-foot">
          <Icon name="bot" />
          <span>
            Agents also add tasks via <code>ab_todo</code>.
          </span>
        </div>
      </section>
    );
  }
  return (
    <section className="card rail-card conn-rail">
      <h3 className="rail-h">Connectors</h3>
      {on.map((c) => (
        <ConnLine key={c.id} c={c} />
      ))}
    </section>
  );
}
function ConnLine({ c }: { c: ConnSeen }) {
  const how = c.syncing ? "Syncing…" : c.error ? <span className="task-err">{c.error}</span> : c.synced ? `Synced ${agoText(c.synced)}${c.runs_on ? ` on ${c.runs_on}` : ""}` : c.runs_on ? `Syncs on ${c.runs_on}` : "Not synced yet";
  return (
    <div className="conn-line">
      <span className="ico">
        <BrandIcon kind={c.kind} />
      </span>
      <span>
        <b>{c.name}</b>
        <small>{how}</small>
      </span>
      <SyncBtn className="icon-btn" id={c.id} disabled={c.syncing} title="Sync now" aria-label={`Sync ${c.name} now`}>
        <Icon name="sync" />
      </SyncBtn>
    </div>
  );
}
