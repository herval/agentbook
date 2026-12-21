// Connectors, inside your profile's Settings (#/people/<you>/settings/connectors): a row each, with how it's doing, and
// Add, which lists every kind there is (so does the card itself while you have none). Pressing a row opens its panel, and
// what's done from there (Edit, Remove, a new machine or image) is a step of the same modal, with a way back.
// Legacy #/connectors links redirect straight into your profile's Settings › Connectors.
import { useEffect } from "react";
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
import { ConnectorPanel, stateOf } from "../../components/tasks/ConnectorPanel.tsx";
import { ConnectorForm } from "../../components/tasks/ConnectorForm.tsx";
import type { FormFor } from "../../components/tasks/ConnectorForm.tsx";
import { GithubAppBox } from "../../components/tasks/GitHubApp.tsx";
import { RemoveConnector } from "../../components/tasks/RemoveConnector.tsx";
import { toast } from "../../lib/toast.ts";
import { ConnectorBrand, KIND_ABOUT, backToPanel, categoryOf, closeForm, kindOf, openForm, openPanel, setConnUi, useConnUi } from "../../components/tasks/connectors.tsx";
import type { ConnCtx, ConnSeen, ConnectorCategory } from "../../components/tasks/connectors.tsx";

// The order they come in: what brings work in, then numbers, APIs and clouds.
const CAT_ORDER: ConnectorCategory[] = ["tasks", "data", "apis", "cloud"];
const inOrder = (x: ConnCtx) => (a: { kind: string }, b: { kind: string }) => CAT_ORDER.indexOf(categoryOf(x, a.kind)) - CAT_ORDER.indexOf(categoryOf(x, b.kind));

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

// Every kind there is, to connect one of: the ones you don't have first.
function Kinds({ x, conns }: { x: ConnCtx; conns: ConnSeen[] }) {
  const have = new Set(conns.map((c) => c.kind));
  return (
    <SetRows>
      {[...x.kinds]
        .sort((a, b) => Number(have.has(a.kind)) - Number(have.has(b.kind)) || inOrder(x)(a, b))
        .map((k) => (
          <SetRow
            key={k.kind}
            icon={<ConnectorBrand kind={k.kind} cat={categoryOf(x, k.kind)} size="sm" />}
            name={k.name}
            sub={KIND_ABOUT[k.kind] || k.about}
            end={have.has(k.kind) ? "Connected" : null}
            label={have.has(k.kind) ? `Connect another ${k.name}` : `Connect ${k.name}`}
            open={() => openForm(`new:${k.kind}`)}
          />
        ))}
    </SetRows>
  );
}

export function ConnectorsPanel() {
  const seen = useApp((s) => s.data?.connectors);
  const machines = useApp((s) => s.data?.machines);
  const { seq, open, making, edit, removing } = useConnUi();

  const again = [seen || [], seq];
  const L = useLoad<ConnectorsView>("/api/connectors", again);
  const A = useLoad<GhApp>("/api/github/app", again);
  // Back from signing in with Linear: what came of it.
  const N = useLoad<{ note?: string | null }>("/api/linear/note");
  const viaApp = !!L.data?.connectors?.some((c) => c.kind === "github" && c.via === "app");
  const I = useLoad<GhInstalls>(viaApp ? "/api/github/installations" : null, again);

  useEffect(() => {
    if (A.data?.note) setConnUi({ note: A.data.note });
  }, [A.data]);
  useEffect(() => {
    if (N.data?.note) toast(N.data.note);
  }, [N.data]);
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
  };
  const conns = ((d?.connectors || []) as ConnSeen[]).slice().sort(inOrder(x));
  const byId = (id: string | null) => conns.find((c) => c.id === id) || null;

  // What's in the modal: a step, or the panel under it. The form waits for the page to have what it asks with.
  const form: FormFor | null = !edit || !ready ? null : edit.startsWith("new:") ? (kindOf(x, edit.slice(4)) ? { kind: edit.slice(4) } : null) : byId(edit) && kindOf(x, byId(edit)!.kind) ? byId(edit) : null;
  const gone = byId(removing);
  const panel = byId(open);
  const adding = open === "add" && ready;
  const back = open ? backToPanel : undefined;
  const label = gone ? `Remove ${gone.name}` : form ? (form.id ? `Edit ${form.name}` : `Connect ${kindOf(x, form.kind)?.name || ""}`) : panel ? (making === "machine" ? `New machine on ${panel.name}` : making === "image" ? "New image" : panel.name) : "Add connector";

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
              <SetRow key={c.id} icon={<ConnectorBrand kind={c.kind} cat={categoryOf(x, c.kind)} size="sm" />} name={c.name} end={<StateText state={stateOf(c, x, machines)} />} open={() => openPanel(c.id)} />
            ))}
          </SetRows>
        ) : (
          <Kinds x={x} conns={conns} />
        )}
      </SetCard>
      <BrowsersBox />
      {ready && !failed ? <GithubAppBox x={x} /> : null}

      <Dialog open={!!(gone || form || panel || adding)} onClose={closeForm} className={MODAL_FORM} label={label}>
        {gone ? (
          <RemoveConnector c={gone} x={x} onClose={closeForm} onBack={back} />
        ) : form ? (
          <ConnectorForm key={edit} c={form} x={x} onClose={closeForm} onBack={back} onSaved={back} />
        ) : panel && making === "machine" ? (
          <NewMachine kind={panel.kind} connector={panel.id} onClose={closeForm} onBack={back} />
        ) : panel && making === "image" ? (
          <NewImage connector={panel.id} onClose={closeForm} onBack={back} />
        ) : panel ? (
          <ConnectorPanel key={panel.id} c={panel} x={x} />
        ) : (
          <>
            <ModalHead title="Add connector" onClose={closeForm} />
            <div className="modal-body conn-panel">
              <Kinds x={x} conns={conns} />
            </div>
          </>
        )}
      </Dialog>
    </div>
  );
}
