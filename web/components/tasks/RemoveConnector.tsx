// Asks before a connector is removed, in a modal: what stops, and, for a cloud with machines, whether the ones
// agentbook made there are deleted with it or left there.
import { useState } from "react";
import { plural } from "../../lib/format.ts";
import { cloudName } from "../../lib/images.ts";
import { useApp } from "../../lib/store.ts";
import { ModalForm, ModalSec } from "../ModalForm.tsx";
import { ConnectorBrand, categoryOf, removeConnector } from "./connectors.tsx";
import type { ConnCtx, ConnSeen } from "./connectors.tsx";

const STOPS: Record<string, string> = {
  tasks: "Tasks from it stay on your list.",
  data: "Dashboards using it will stop answering.",
  apis: "Your agents can't call these APIs after, and the log is deleted.",
};

export function RemoveConnector({ c, x, onClose }: { c: ConnSeen; x: ConnCtx; onClose: () => void }) {
  const machines = useApp((s) => s.data?.machines);
  const [fate, setFate] = useState<"leave" | "delete">("leave");
  const cat = categoryOf(x, c.kind);
  const where = cloudName(c.kind);
  const its = cat === "cloud" ? (machines || []).filter((m) => m.mine && m.cloud?.connector === c.id) : [];
  const made = its.filter((m) => m.cloud.made).length;
  return (
    <ModalForm
      mark={<ConnectorBrand kind={c.kind} cat={cat} size="sm" />}
      title={`Remove ${c.name}?`}
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        void (its.length ? removeConnector(c.id, fate, where) : removeConnector(c.id));
      }}
      acts={
        <>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--red" type="submit">
            {fate === "delete" ? `Remove, and delete ${plural(made, "machine")}` : "Remove"}
          </button>
        </>
      }
    >
      <ModalSec>
        <p className="modal-lede">{STOPS[cat] || `agentbook can't make or wake machines on ${where} after.`}</p>
        {made ? (
          <fieldset className="field conn-states">
            <legend>
              {plural(its.length, "machine")} on {where}
            </legend>
            <div className="conn-checks">
              <label>
                <input type="radio" name="machines" checked={fate === "leave"} onChange={() => setFate("leave")} />
                Leave {its.length === 1 ? "it" : "them"} there
              </label>
              <label>
                <input type="radio" name="machines" checked={fate === "delete"} onChange={() => setFate("delete")} />
                Delete {made === its.length ? (made === 1 ? "it" : "them") : `the ${made} agentbook made`}
              </label>
            </div>
          </fieldset>
        ) : null}
        {fate === "delete" ? <p className="modal-hint">Deleted on {where}, with what's on {made === 1 ? "it" : "them"}. That can't be undone.</p> : null}
      </ModalSec>
    </ModalForm>
  );
}
