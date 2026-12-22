// agentbook as a chat channel in an app on a machine (Hermes's): how that is there, and the button that puts the plugin
// in or takes it out (plugin/cli/runtimes/hermes/channel.ts). Opened from the machine's Agents table.
import { useState } from "react";
import { post } from "../../lib/api.ts";
import type { RuntimeRow } from "../../lib/types.ts";
import { Cmd } from "../ModalForm.tsx";

const CHIP = { off: "Not installed", installing: "Installing…", removing: "Removing…", waiting: "Gateway off", on: "On" };
const TONE = { off: " chip--off", installing: " chip--sun", removing: " chip--sun", waiting: " chip--sun", on: " chip--done" };

export function RuntimeChannel({ runtime, machine, reread }: { runtime: RuntimeRow; machine: string; reread: () => void }) {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState("");
  const { state, error } = runtime.channel;
  const there = state === "on" || state === "waiting";
  const run = async () => {
    setBusy(true);
    setRefused("");
    try {
      const r = await post(`/api/runtimes/channel?machine=${encodeURIComponent(machine)}`, { kind: runtime.kind, on: !there }, { quiet: true });
      if (!r.ok && !r.data?.passkey) setRefused(r.data?.error || `Couldn't reach ${machine}.`);
      reread();
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="runtime-channel">
        <span className={`chip${TONE[state]}`}>{CHIP[state]}</span>
        <button type="button" className={`btn ${there ? "btn--line" : "btn--dark"}`} disabled={busy || state === "installing" || state === "removing"} onClick={() => void run()}>
          {there || state === "removing" ? "Remove" : "Install"}
        </button>
      </div>
      {state === "waiting" && <Cmd text={`${runtime.kind} gateway start`} />}
      {(refused || error) && (
        <p className="auth-err" role="alert">
          {refused || error}
        </p>
      )}
    </>
  );
}
