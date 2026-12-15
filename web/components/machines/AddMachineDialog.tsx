// Add machine: one of yours, which joins with a command run on it, or a sandbox in the cloud on your own account there.
// Every cloud agentbook makes machines on is listed, connected or not: connecting one, and making a machine on it, are
// steps of this same modal, with a way back.
import { useEffect, useState } from "react";
import { CLOUD_KINDS, cloudName } from "../../lib/images.ts";
import { useLoad } from "../../lib/hooks.ts";
import { useApp } from "../../lib/store.ts";
import type { ConnectorsView, GhApp } from "../../lib/types.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { MODAL_FORM, ModalHead } from "../ModalForm.tsx";
import { ConnectorForm } from "../tasks/ConnectorForm.tsx";
import { ConnectorBrand, KIND_ABOUT, kindOf } from "../tasks/connectors.tsx";
import type { ConnCtx, ConnSeen } from "../tasks/connectors.tsx";
import { NewMachine } from "./NewMachine.tsx";
import { AddMachine } from "./Setup.tsx";

// The step it's on: connecting a cloud, or a machine on one (`connector`: the one just connected).
type Step = { at: "connect"; kind: string } | { at: "new"; kind: string; connector?: string } | null;

export function AddMachineDialog({ open, username, onClose }: { open: boolean; username: string; onClose: () => void }) {
  const [step, setStep] = useState<Step>(null);
  useEffect(() => {
    if (!open) setStep(null);
  }, [open]);
  const label = !step ? "Add machine" : step.at === "new" ? `New machine on ${cloudName(step.kind)}` : `Connect ${cloudName(step.kind)}`;
  const nav = { onClose, onBack: () => setStep(null) };
  return (
    <Dialog open={open} onClose={onClose} label={label} className={step ? MODAL_FORM : "viewer modal modal--add"}>
      {step?.at === "new" ? (
        <NewMachine key={step.connector || step.kind} kind={step.kind} connector={step.connector} {...nav} />
      ) : step ? (
        <ConnectCloud kind={step.kind} {...nav} onDone={(connector) => setStep({ at: "new", kind: step.kind, connector })} />
      ) : (
        <>
          <ModalHead title="Add machine" onClose={onClose} />
          <div className="modal-body">
            <section className="modal-sec">
              <AddMachine username={username} none stayHere />
            </section>
            <Sandboxes go={setStep} />
          </div>
        </>
      )}
    </Dialog>
  );
}

function Sandboxes({ go }: { go: (s: Step) => void }) {
  const connectors = useApp((s) => s.data?.connectors) as ConnSeen[] | undefined;
  return (
    <section className="modal-sec modal-sec--sbx" aria-label="Cloud Sandbox">
      <div className="setup-line">
        <span className="ico">
          <Icon name="cloud" />
        </span>
        <span className="setup-name">
          <span className="setup-t">
            <b>Cloud Sandbox</b>
          </span>
        </span>
      </div>
      <div className="sbx">
        {[...CLOUD_KINDS].reverse().map((kind) => {
          const mine = (connectors || []).filter((c) => c.kind === kind && !c.off);
          const bad = mine.length > 0 && mine.every((c) => c.error);
          return (
            <div className="sbx-row" key={kind}>
              <ConnectorBrand kind={kind} cat="cloud" />
              <div className="sbx-t">
                <b>{cloudName(kind)}</b>
                {mine.length ? (
                  <span className="sbx-st">
                    <i className={`cn-dot cn-dot--${bad ? "err" : "ok"}`} />
                    {bad ? "Can't reach it" : "Connected"}
                  </span>
                ) : null}
                <small>{KIND_ABOUT[kind]}</small>
              </div>
              {mine.length ? (
                <button className="btn btn--sm btn--dark" type="button" aria-label={`New machine on ${cloudName(kind)}`} onClick={() => go({ at: "new", kind })}>
                  New machine
                </button>
              ) : (
                <button className="btn btn--sm btn--line" type="button" aria-label={`Connect ${cloudName(kind)}`} onClick={() => go({ at: "connect", kind })}>
                  Connect
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// Connecting one, with the form Connectors has for it.
function ConnectCloud({ kind, onClose, onBack, onDone }: { kind: string; onClose: () => void; onBack: () => void; onDone: (id: string) => void }) {
  const L = useLoad<ConnectorsView>("/api/connectors");
  const x: ConnCtx = { kinds: L.data?.kinds || [], app: null as GhApp | null, installs: null };
  if (kindOf(x, kind)) return <ConnectorForm c={{ kind }} x={x} onClose={onClose} onBack={onBack} onDone={onDone} />;
  return (
    <>
      <ModalHead mark={<ConnectorBrand kind={kind} cat="cloud" size="sm" />} title={`Connect ${cloudName(kind)}`} onClose={onClose} onBack={onBack} />
      <div className="modal-body">
        <section className="modal-sec">
          <p className={L.loading ? "muted" : "auth-err"}>{L.loading ? "Loading…" : L.error || `This agentbook has no ${cloudName(kind)} connector yet. Update it, then try again.`}</p>
        </section>
      </div>
    </>
  );
}
