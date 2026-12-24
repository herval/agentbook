// Connectors, inside your profile's Settings (#/people/<you>/settings/connectors): a row each, with how it's doing, and
// Add, which lists everything there is to connect (AddConnector.tsx: so does the card itself while you have none).
// Pressing a row opens its panel, and what's done from there (Edit, Remove, a new machine or image, an MCP server's
// tools) is a step of the same modal, with a way back.
// Legacy #/connectors links redirect straight into your profile's Settings › Connectors.
import { useEffect, useState } from "react";
import { useLoad } from "../../lib/hooks.ts";
import type { Loaded } from "../../lib/hooks.ts";
import { personHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import type { ConnectorsView, GhApp, GhInstalls } from "../../lib/types.ts";
import { Dialog } from "../../components/Dialog.tsx";
import { MODAL_FORM, ModalHead } from "../../components/ModalForm.tsx";
import { NewImage } from "../../components/machines/ImagesList.tsx";
import { NewMachine } from "../../components/machines/NewMachine.tsx";
import { BrowsersBox } from "../../components/people/Browsers.tsx";
import { SetAct, SetCard, SetRow, SetRows, StateText } from "../../components/people/SetRows.tsx";
import { AddConnector } from "../../components/tasks/AddConnector.tsx";
import { ConnectorPanel, stateOf } from "../../components/tasks/ConnectorPanel.tsx";
import { ConnectorForm } from "../../components/tasks/ConnectorForm.tsx";
import type { FormFor } from "../../components/tasks/ConnectorForm.tsx";
import { GithubAppBox } from "../../components/tasks/GitHubApp.tsx";
import { McpEdit, McpWantsForm } from "../../components/tasks/McpForms.tsx";
import { McpPart, partTitle } from "../../components/tasks/McpPanel.tsx";
import { RemoveConnector } from "../../components/tasks/RemoveConnector.tsx";
import { toast } from "../../lib/toast.ts";
import { ConnectorBrand, backToPanel, brandOf, categoryOf, closeForm, kindOf, openPanel, setConnUi, useConnUi } from "../../components/tasks/connectors.tsx";
import type { ConnCtx, ConnSeen, ConnectorCategory, McpWants } from "../../components/tasks/connectors.tsx";
import { connect } from "../../components/tasks/mcp.ts";
import { KNOWN_MCPS, knownAt } from "../../../plugin/shared/mcp-servers.ts";

// The order they come in: what brings work in, then what your agents use, numbers, APIs and clouds.
const CAT_ORDER: ConnectorCategory[] = ["tasks", "tools", "data", "apis", "cloud"];
// (Among the servers agents use, as Add has them, the ones you gave an address last.)
const serverAt = (c: ConnSeen) => (c.kind === "mcp" ? KNOWN_MCPS.findIndex((k) => k.id === c.agents?.server) >>> 0 : 0);
const inOrder = (x: ConnCtx) => (a: ConnSeen, b: ConnSeen) => CAT_ORDER.indexOf(categoryOf(x, a.kind)) - CAT_ORDER.indexOf(categoryOf(x, b.kind)) || serverAt(a) - serverAt(b);

function failedOf(L: Loaded<ConnectorsView>): string | null {
  if (L.missing) return "agentbook's server is older than this page. Restart agentbook, then reload this page.";
  if (!L.error) return null;
  if (L.error === "Couldn't reach agentbook.") return "agentbook didn't answer. Reload this page.";
  const http = L.error.match(/^Couldn't get it \(HTTP (\d+)\)$/);
  return http ? `agentbook couldn't list your connectors (HTTP ${http[1]}).` : L.error;
}

// Legacy route (#/connectors): send straight to #/people/<you>/settings/connectors inside your profile.
export function Connectors() {
  const me = useApp((s) => s.me?.username);
  useEffect(() => {
    if (me) location.replace(personHref(me, "settings/connectors"));
  }, [me]);
  if (me) return null;
  return (
    <div className="person-page">
      <ConnectorsPanel />
    </div>
  );
}

// Sign in again, on the row of an MCP server whose sign-in ended.
function SignIn({ c }: { c: ConnSeen }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    const r = await connect({ id: c.id });
    if (r.error) toast(r.error);
    setBusy(false);
  };
  return (
    <button className="btn btn--sm" type="button" aria-label={`Sign in to ${c.name}`} disabled={busy} onClick={() => void run()}>
      Sign in
    </button>
  );
}

export function ConnectorsPanel() {
  const seen = useApp((s) => s.data?.connectors);
  const machines = useApp((s) => s.data?.machines);
  const { seq, open, making, edit, removing, part, wants, coming } = useConnUi();

  const again = [seen || [], seq];
  const L = useLoad<ConnectorsView>("/api/connectors", again);
  const A = useLoad<GhApp>("/api/github/app", again);
  // Back from signing in with Linear, or with an MCP server's company: what came of it, and a new server's panel.
  const N = useLoad<{ note?: string | null }>("/api/linear/note");
  const M = useLoad<{ note?: string | null; id?: string | null }>("/api/connect/note");
  const viaApp = !!L.data?.connectors?.some((c) => c.kind === "github" && c.via === "app");
  const I = useLoad<GhInstalls>(viaApp ? "/api/github/installations" : null, again);

  useEffect(() => {
    if (A.data?.note) setConnUi({ note: A.data.note });
  }, [A.data]);
  useEffect(() => {
    if (N.data?.note) toast(N.data.note);
  }, [N.data]);
  useEffect(() => {
    if (M.data?.note) toast(M.data.note);
    if (M.data?.id) openPanel(M.data.id);
  }, [M.data]);
  // What's open doesn't wait for you to come back to the page. A code to enter on GitHub does: it's being waited for.
  useEffect(
    () => () => {
      if (!useConnUi.getState().signin) closeForm();
    },
    [],
  );

  const d = L.data;
  const failed = failedOf(L);
  const ready = !!(d || failed) && !!(A.data || A.error || A.missing || !A.loading);
  const x: ConnCtx = {
    kinds: d?.kinds || [],
    app: A.data || null,
    installs: viaApp ? I.data || (I.error || I.missing ? { error: "agentbook couldn't ask GitHub where the app is installed." } : null) : null,
    usage: d?.api_usage || [],
    servers: !!d?.mcps,
  };
  const conns = ((d?.connectors || []) as ConnSeen[]).map((c) => ({ ...c, agents: d?.mcps?.find((m) => m.id === c.id) })).sort(inOrder(x));
  const byId = (id: string | null) => conns.find((c) => c.id === id) || null;

  // What's in the modal: a step, or the panel under it. The form waits for the page to have what it asks with.
  const form: FormFor | null = !edit || !ready ? null : edit.startsWith("new:") ? (kindOf(x, edit.slice(4)) ? { kind: edit.slice(4) } : null) : byId(edit) && kindOf(x, byId(edit)!.kind) ? byId(edit) : null;
  const gone = byId(removing);
  const panel = byId(open);
  const adding = ready && open === "add";
  // One just connected: what's open stays till the list has it, and then its panel takes its place.
  const came = !!byId(coming);
  useEffect(() => {
    if (came) openPanel(coming!);
  }, [came, coming]);
  const server = byId(edit)?.kind === "mcp" ? byId(edit) : null;
  const markFor = (w: McpWants) => ("server" in w.which ? w.which.server : "id" in w.which ? ((c) => (c ? brandOf(c) : "address"))(byId(w.which.id)) : knownAt(w.which.url)?.id || "address");
  const back = open ? backToPanel : undefined;
  const label = gone ? `Remove ${gone.name}` : wants ? wants.name : server ? `Edit ${server.name}` : form ? (form.id ? `Edit ${form.name}` : `Connect ${kindOf(x, form.kind)?.name || ""}`) : panel ? (making === "machine" ? `New machine on ${panel.name}` : making === "image" ? "New image" : part ? partTitle(panel, part) : panel.name) : "Add connector";

  return (
    <div className="cn-panel">
      <SetCard
        id="connectors"
        title="Connectors"
        acts={
          conns.length ? (
            <SetAct aria-label="Add connector" onClick={() => openPanel("add")}>
              Add
            </SetAct>
          ) : null
        }
      >
        {failed || d?.error ? <p className="auth-err">{failed || d?.error}</p> : null}
        {!ready ? (
          <p className="set-none">Loading…</p>
        ) : failed ? null : conns.length ? (
          <SetRows>
            {conns.map((c) => (
              <SetRow
                key={c.id}
                icon={<ConnectorBrand kind={brandOf(c)} cat={categoryOf(x, c.kind)} size="sm" />}
                name={c.name}
                sub={c.kind === "mcp" ? c.agents?.account : null}
                end={<StateText state={stateOf(c, x, machines)} />}
                act={c.kind === "mcp" && c.agents?.signed_out ? <SignIn c={c} /> : null}
                open={() => openPanel(c.id)}
              />
            ))}
          </SetRows>
        ) : (
          <AddConnector x={x} conns={conns} focus={false} />
        )}
      </SetCard>
      <BrowsersBox />
      {ready && !failed ? <GithubAppBox x={x} /> : null}

      <Dialog open={!!(gone || wants || server || form || panel || adding)} onClose={closeForm} className={MODAL_FORM} label={label}>
        {gone ? (
          <RemoveConnector c={gone} x={x} onClose={closeForm} onBack={back} />
        ) : wants ? (
          <McpWantsForm wants={wants} mark={markFor(wants)} onClose={closeForm} onBack={back} />
        ) : server ? (
          <McpEdit key={server.id} c={server} onClose={closeForm} onBack={back} onSaved={back} />
        ) : form ? (
          <ConnectorForm key={edit} c={form} x={x} onClose={closeForm} onBack={back} onSaved={back} />
        ) : panel && making === "machine" ? (
          <NewMachine kind={panel.kind} connector={panel.id} onClose={closeForm} onBack={back} />
        ) : panel && making === "image" ? (
          <NewImage connector={panel.id} onClose={closeForm} onBack={back} />
        ) : panel && part ? (
          <McpPart c={panel} part={part} onClose={closeForm} onBack={back} />
        ) : panel ? (
          <ConnectorPanel key={panel.id} c={panel} x={x} />
        ) : (
          <>
            <ModalHead title="Add connector" onClose={closeForm} />
            <div className="modal-body conn-panel">
              <AddConnector x={x} conns={conns} />
            </div>
          </>
        )}
      </Dialog>
    </div>
  );
}
