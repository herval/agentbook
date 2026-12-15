// Connectors panel, embedded inside your profile's Settings (#/people/<you>/settings/connectors).
// Legacy #/connectors links redirect straight into your profile's Settings › Connectors.
import { useEffect, useState } from "react";
import { useLoad } from "../../lib/hooks.ts";
import type { Loaded } from "../../lib/hooks.ts";
import { personHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import type { ConnectorsView, GhApp, GhInstalls } from "../../lib/types.ts";
import { Dialog } from "../../components/Dialog.tsx";
import { Icon } from "../../components/Icon.tsx";
import { MODAL_FORM, MODAL_SMALL } from "../../components/ModalForm.tsx";
import { CatTag } from "../../components/tasks/ConnCard.tsx";
import { ConnectorCard } from "../../components/tasks/ConnectorCard.tsx";
import { ConnectorForm } from "../../components/tasks/ConnectorForm.tsx";
import type { FormFor } from "../../components/tasks/ConnectorForm.tsx";
import { GithubAppBox } from "../../components/tasks/GitHubApp.tsx";
import { RemoveConnector } from "../../components/tasks/RemoveConnector.tsx";
import { toast } from "../../lib/toast.ts";
import { CATEGORY_LABELS, ConnectorBrand, KIND_ABOUT, categoryOf, closeForm, kindOf, openForm, setConnUi, useConnUi } from "../../components/tasks/connectors.tsx";
import type { ConnCtx, ConnSeen, ConnectorCategory } from "../../components/tasks/connectors.tsx";

const CAT_ORDER: ConnectorCategory[] = ["tasks", "data", "apis", "cloud"];

function failedOf(L: Loaded<ConnectorsView>): string | null {
  if (L.missing) return "agentbook's server is older than this page and has no connectors yet. Restart it, then reload this page.";
  if (!L.error) return null;
  if (L.error === "Couldn't reach agentbook.") return "agentbook can't be reached. Reload the page to try again.";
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

export function ConnectorsPanel() {
  const seen = useApp((s) => s.data?.connectors);
  const seq = useConnUi((s) => s.seq);
  const edit = useConnUi((s) => s.edit);
  const removing = useConnUi((s) => s.removing);
  const [cat, setCat] = useState<"all" | ConnectorCategory>("all");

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
  // Its modals don't wait for you to come back to the page. A code to enter on GitHub does: it's being waited for.
  useEffect(
    () => () => {
      if (!useConnUi.getState().signin) closeForm();
      setConnUi({ removing: null });
    },
    [],
  );

  const d = L.data;
  const failed = failedOf(L);
  const ready = (d || failed) && (A.data || A.error || A.missing || !A.loading);
  const x: ConnCtx = {
    kinds: d?.kinds || [],
    app: A.data || null,
    installs: viaApp ? I.data || (I.error || I.missing ? { error: "agentbook couldn't ask GitHub where it's installed." } : null) : null,
    usage: d?.api_usage || [],
  };
  const conns = (d?.connectors || []) as ConnSeen[];
  const connectedKinds = new Set(conns.map((c) => c.kind));

  // The ones you don't have yet first: the rest only take another account.
  const kinds = [...x.kinds].sort((a, b) => Number(connectedKinds.has(a.kind)) - Number(connectedKinds.has(b.kind)));
  // What the modal's form is for, once the page has what it asks with: a new one of a kind, or one of yours.
  const form: FormFor | null = !edit || !ready ? null : edit.startsWith("new:") ? (kindOf(x, edit.slice(4)) ? { kind: edit.slice(4) } : null) : conns.find((c) => c.id === edit && kindOf(x, c.kind)) || null;
  const gone = removing ? conns.find((c) => c.id === removing) : null;

  const counts = {
    tasks: conns.filter((c) => categoryOf(x, c.kind) === "tasks").length,
    data: conns.filter((c) => categoryOf(x, c.kind) === "data").length,
    cloud: conns.filter((c) => categoryOf(x, c.kind) === "cloud").length,
    apis: conns.filter((c) => categoryOf(x, c.kind) === "apis").length,
  };
  const activeCats = CAT_ORDER.filter((k) => counts[k] > 0);
  const pickedCat = cat !== "all" && counts[cat] > 0 ? cat : "all";
  const shown = pickedCat === "all" ? conns : conns.filter((c) => categoryOf(x, c.kind) === pickedCat);

  return (
    <div className="cn-panel">
      <div className="cn-head">
        <h2 className="page-h">Connectors</h2>
        {ready && !failed ? <span className="page-sub">{conns.length ? `${conns.length} connected` : "None connected yet"}</span> : null}
        <span className="cn-priv">
          <Icon name="lock" />
          Private to you · keys encrypted on server
        </span>
      </div>

      {!ready ? (
        <p className="muted">Loading…</p>
      ) : failed ? (
        <section className="card box">
          <p className="auth-err">{failed}</p>
        </section>
      ) : (
        <>
          {d.error ? (
            <section className="card box cn-err-box">
              <p className="auth-err">{d.error}</p>
            </section>
          ) : null}

          <GithubAppBox x={x} />

          {conns.length ? (
            <>
              {activeCats.length > 1 ? (
                <div className="cn-bar">
                  <div className="cn-pills" role="tablist" aria-label="Filter connectors by category">
                    <button type="button" role="tab" aria-selected={pickedCat === "all"} className={pickedCat === "all" ? "is-on" : ""} onClick={() => setCat("all")}>
                      All <span className="n">{conns.length}</span>
                    </button>
                    {activeCats.map((k) => (
                      <button key={k} type="button" role="tab" aria-selected={pickedCat === k} className={pickedCat === k ? "is-on" : ""} onClick={() => setCat(k)}>
                        {CATEGORY_LABELS[k]} <span className="n">{counts[k]}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="cl-list">
                {shown.map((c) => (
                  <ConnectorCard key={c.id} c={c} x={x} />
                ))}
              </div>
            </>
          ) : null}

          <div className="cn-cat-head" id="connectors-catalog">
            <h3>{conns.length ? "Available connectors" : "Add a connector"}</h3>
          </div>

          <section className="card cl-avail">
            {kinds.map((k) => (
              <div className="cl-av" key={k.kind}>
                <ConnectorBrand kind={k.kind} cat={categoryOf(x, k.kind)} size="sm" />
                <div className="cl-av-t">
                  <b>{k.name}</b>
                  <CatTag cat={categoryOf(x, k.kind)} />
                  <small>{KIND_ABOUT[k.kind] || k.about || ""}</small>
                </div>
                {connectedKinds.has(k.kind) ? (
                  <button className="btn" type="button" aria-label={`Connect another ${k.name}`} onClick={() => openForm(`new:${k.kind}`)}>
                    + Another
                  </button>
                ) : (
                  <button className="btn btn--dark" type="button" aria-label={`Connect ${k.name}`} onClick={() => openForm(`new:${k.kind}`)}>
                    Connect
                  </button>
                )}
              </div>
            ))}
          </section>
        </>
      )}

      <Dialog open={!!form} onClose={closeForm} className={MODAL_FORM} label={form?.id ? `Edit ${form.name}` : `Connect ${kindOf(x, form?.kind)?.name || ""}`}>
        {form ? <ConnectorForm key={edit} c={form} x={x} onClose={closeForm} /> : null}
      </Dialog>
      <Dialog open={!!gone} onClose={() => setConnUi({ removing: null })} className={MODAL_SMALL} label={`Remove ${gone?.name || ""}`}>
        {gone ? <RemoveConnector key={gone.id} c={gone} x={x} onClose={() => setConnUi({ removing: null })} /> : null}
      </Dialog>
    </div>
  );
}
