// Asks before a connector is removed, as a step of its panel: what stops, and, for a cloud with machines agentbook made
// there, a switch to delete those too. Left off, they stay there.
import { useState } from "react";
import { plural } from "../../lib/format.ts";
import { cloudName } from "../../lib/images.ts";
import { useApp } from "../../lib/store.ts";
import { ModalForm } from "../ModalForm.tsx";
import type { ModalStep } from "../ModalForm.tsx";
import { SetRows, SetSwitch } from "../people/SetRows.tsx";
import { ConnectorBrand, brandOf, categoryOf, removeConnector } from "./connectors.tsx";
import type { ConnCtx, ConnSeen } from "./connectors.tsx";

export function RemoveConnector({ c, x, ...step }: ModalStep & { c: ConnSeen; x: ConnCtx }) {
  const machines = useApp((s) => s.data?.machines);
  const [gone, setGone] = useState(false);
  const cat = categoryOf(x, c.kind);
  const where = cloudName(c.kind);
  const its = cat === "cloud" ? (machines || []).filter((m) => m.mine && m.cloud?.connector === c.id) : [];
  const made = its.filter((m) => m.cloud.made).length;
  const agents = `Agents can't use ${c.name}, and the log is deleted.`;
  const stops = { tools: agents, tasks: `${c.agents?.on ? agents : `No new tasks from ${c.name}.`} Tasks already here stay.`, data: `Dashboards using ${c.name} stop answering.`, apis: agents, cloud: `agentbook can't make or wake machines on ${where}.` }[cat];
  return (
    <ModalForm
      mark={<ConnectorBrand kind={brandOf(c)} cat={cat} size="sm" />}
      title={`Remove ${c.name}?`}
      {...step}
      onSubmit={(e) => {
        e.preventDefault();
        void removeConnector(c, its.length ? (gone ? "delete" : "leave") : undefined);
      }}
      acts={
        <button className="btn btn--red" type="submit">
          {gone ? `Remove, and delete ${plural(made, "machine")}` : "Remove"}
        </button>
      }
    >
      <p className="modal-lede conn-lede">
        {stops}
        {gone ? ` What's on the ${made === 1 ? "machine" : "machines"} is deleted too. No undo.` : ""}
      </p>
      {made ? (
        <SetRows>
          <SetSwitch name={`Delete ${plural(made, "machine")} on ${where}`} on={gone} change={setGone} />
        </SetRows>
      ) : null}
    </ModalForm>
  );
}
