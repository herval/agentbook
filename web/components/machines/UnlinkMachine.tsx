// Unlinks a machine that runs in a cloud provider's VM, a step of its panel (MachinePanel.tsx): one switch, to delete the
// VM with it, and one button. agentbook knows which VM for one it made or you linked, and takes the machine's word for
// another, once its provider has that VM; when it can't tell, you pick it. With no connector for that provider, the
// switch is a link to connect one. For a machine agentbook made, the question is Delete, with the switch on: nothing else
// uses its VM. One that never logged in (`d`: null) has nothing to unlink, so there's no switch.
import { useEffect, useState } from "react";
import { post } from "../../lib/api.ts";
import { cloudOf } from "../../lib/images.ts";
import { connectorsHref } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import type { CloudView } from "../../lib/images.ts";
import type { DeviceRow, MachineRow } from "../../lib/types.ts";
import { ModalForm, ModalSec } from "../ModalForm.tsx";
import type { ModalStep } from "../ModalForm.tsx";
import type { MachineFull } from "./Machine.tsx";

const enc = encodeURIComponent;
interface Vm {
  id: string;
  name: string | null;
  machine?: string | null;
  connector: string;
}

// Your connectors for its provider, with a key: one is what deletes a VM there.
const connsFor = (m: MachineFull | null, cloud: CloudView | null, runsOn: MachineRow["runs_on"]) => (m?.boat || []).filter((c) => !c.off && (c.kind || "boat") === (cloud?.kind || runsOn?.kind) && (!cloud || c.id === cloud.connector)).map((c) => c.id);
const logOut = (d: DeviceRow) => (d.linked ? "Unlink" : "Disconnect");
// What its button says, on its panel: what most want of it.
export const leaveWord = (d: DeviceRow | null, m: MachineFull | null, cloud: CloudView | null) => (!d || (cloud?.made && connsFor(m, cloud, null).length) ? "Delete" : logOut(d));

// `done`: once it's off your machines.
export function UnlinkMachine({ name, d, m, cloud, runsOn, done, ...nav }: ModalStep & { name: string; d: DeviceRow | null; m: MachineFull | null; cloud: CloudView | null; runsOn: MachineRow["runs_on"]; done: () => void }) {
  const kind = cloud?.kind || runsOn?.kind;
  const words = cloudOf(kind);
  const noun = words.tab === "Sandbox" ? "sandbox" : words.tab;
  const conns = connsFor(m, cloud, runsOn);
  const made = leaveWord(d, m, cloud) === "Delete";
  const [del, setDel] = useState(made);
  const verb = !d || (made && del) ? "Delete" : logOut(d);
  const [vms, setVms] = useState<Vm[] | null>(null);
  const [vm, setVm] = useState("");
  const [err, setErr] = useState<string | null>(null);
  // Your hubs lack some of what it did, as the server said: the next press goes on anyway.
  const [lack, setLack] = useState(false);
  const [busy, setBusy] = useState(false);
  const find = del && !cloud;
  useEffect(() => {
    if (!find || vms) return;
    let gone = false;
    const read = async (c: string): Promise<Vm[]> => {
      const r = await fetch(`/api/machines/${enc(name)}/cloud/sandboxes?connector=${enc(c)}`);
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error || `Couldn't list what's on ${words.name} (HTTP ${r.status}).`);
      return b.sandboxes.map((s: Omit<Vm, "connector">) => ({ ...s, connector: c }));
    };
    Promise.all(conns.map(read))
      .then((all) => {
        if (gone) return;
        // One another machine of yours runs in isn't this one's.
        const list = all.flat().filter((v) => !v.machine);
        const mine = list.find((v) => v.id === runsOn?.sandbox) || list.find((v) => (v.name || v.id) === name);
        setVms(list);
        setVm(mine ? `${mine.connector} ${mine.id}` : "");
      })
      .catch((e) => !gone && setErr(e.message));
    return () => void (gone = true);
  }, [find]);
  const picked = vms?.find((v) => `${v.connector} ${v.id}` === vm);
  // The VM it's in, when that's known: until its provider's list is here, as the machine says.
  const known = cloud?.sandbox || (vms ? vms.find((v) => v.id === runsOn?.sandbox)?.id : runsOn?.sandbox);
  const nameOf = (v: Vm) => (!v.name ? v.id : vms?.some((x) => x !== v && x.name === v.name) ? `${v.name} (${v.id})` : v.name);
  const go = async () => {
    setBusy(true);
    setErr(null);
    const sure = lack ? { sure: true } : {};
    const r = del
      ? await post<{ sure?: boolean }>(`/api/machines/${enc(name)}/cloud/delete`, { ...sure, ...(picked ? { connector: picked.connector, sandbox: picked.id } : {}) }, { quiet: true })
      : d?.linked
        ? await post<{ sure?: boolean }>(`/api/mesh/${enc(name)}/unlink`, sure, { quiet: true })
        : await post<{ sure?: boolean }>(`/api/devices/${enc(d?.id || "")}/revoke`, {}, { quiet: true });
    setBusy(false);
    if (!r.ok) {
      if (r.data.passkey) return;
      setLack(!!r.data.sure);
      return setErr(r.data.error || `Couldn't ${verb.toLowerCase()} ${name}.`);
    }
    toast(verb === "Delete" ? `Deleted ${name}.` : `${verb}ed ${name}${del ? ` and deleted the ${noun}` : ""}.`);
    done();
  };
  return (
    <ModalForm
      title={`${verb} ${name}?`}
      {...nav}
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
      acts={
        <button className="btn btn--red" type="submit" disabled={busy || (find && !picked)}>
          {lack ? (del ? "Delete anyway" : `${verb} anyway`) : del && !made ? `${verb} and delete` : verb}
        </button>
      }
    >
      <ModalSec>
        {!d ? null : conns.length ? (
          <label className="switch switch--flush">
            <input
              type="checkbox"
              role="switch"
              checked={del}
              onChange={(e) => {
                setDel(e.target.checked);
                setErr(null);
                setLack(false);
              }}
            />
            <span className="track" aria-hidden="true" />
            <b>{known ? `Delete ${noun} ${known} on ${words.name}` : `Delete the ${noun} on ${words.name}`}</b>
          </label>
        ) : (
          <p className="modal-hint">
            <a href={connectorsHref()}>Connect {words.name}</a> to delete the {noun} too
          </p>
        )}
        {del && <p className="modal-hint">{d ? "" : `Deletes the ${noun} and disk on ${words.name}. `}Work not pushed is lost.</p>}
        {find && vms && !known && (
          <div className="field">
            <select name="sandbox" aria-label={`Which ${noun}`} value={vm} onChange={(e) => setVm(e.target.value)}>
              {!picked && <option value="">{vms.length ? `Which ${noun}?` : `No ${noun} there`}</option>}
              {vms.map((v) => (
                <option key={`${v.connector} ${v.id}`} value={`${v.connector} ${v.id}`}>
                  {nameOf(v)}
                </option>
              ))}
            </select>
          </div>
        )}
        {err && <p className="auth-err">{err}</p>}
      </ModalSec>
    </ModalForm>
  );
}
