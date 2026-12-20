// Make a passkey for this page: asked right after you sign in on a page where you have none and machines of yours
// take only what you sign, and when something didn't go for want of one (lib/passkey-ask.ts). Once it's made, each of
// those machines is told to take it, as Set up signing in Settings → Passkeys does.
import { useState } from "react";
import { getJSON, post } from "../../lib/api.ts";
import { closePasskeyAsk, namesText, PASSKEY_LATER, usePasskeyAsk } from "../../lib/passkey-ask.ts";
import { makePasskey } from "../../lib/passkeys.ts";
import { toast } from "../../lib/toast.ts";
import type { Passkeys } from "../../lib/types.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";

type Signing = { signs?: boolean; queued?: boolean | string };

export function PasskeyAsk() {
  const { open, machines, failed } = usePasskeyAsk();
  const [busy, setBusy] = useState("");
  const names = namesText(machines);
  const later = () => {
    if (busy) return;
    try {
      localStorage.setItem(PASSKEY_LATER, "1");
    } catch {}
    closePasskeyAsk();
  };
  const make = async () => {
    if (busy) return;
    setBusy("Making it…");
    try {
      const made = await makePasskey({ quiet: true });
      if (!made || made.waiting) return;
      const k = await getJSON<Passkeys>("/api/passkeys");
      const need = (k?.machines || []).filter((m) => !m.keys.length);
      setBusy(need.length ? `Handing it to ${namesText(need.map((m) => m.name))}…` : "");
      const said = await Promise.all(
        need.map(async (m) => {
          const r = await post<Signing>(`/api/machines/${encodeURIComponent(m.name)}/signing`, { on: true, origin: location.origin, rp_id: location.hostname });
          return { name: m.name, ok: r.ok && !r.data?.queued, why: r.ok ? `${m.name} is off: it takes it once it's back.` : r.data?.error || `${m.name} didn't take it.` };
        }),
      );
      const took = said.filter((s) => s.ok).map((s) => s.name);
      const not = said.filter((s) => !s.ok).map((s) => s.why);
      closePasskeyAsk();
      toast([took.length ? `Passkey made: ${namesText(took)} take${took.length === 1 ? "s" : ""} what you sign here now.` : "Passkey made.", ...not, failed && took.includes(failed) ? "Try that again." : ""].filter(Boolean).join(" "));
    } finally {
      setBusy("");
    }
  };
  return (
    <Dialog open={open} onClose={later} label="Make a passkey for this page" className="viewer modal modal--passkey">
      <header className="viewer-h">
        <span className="viewer-t passkey-ask-head">
          <span className="passkey-ask-ico">
            <Icon name="key" />
          </span>
          <b>Make a passkey for this page</b>
        </span>
        <button type="button" className="icon-btn" aria-label="Not now" title="Not now" onClick={later}>
          <Icon name="x" />
        </button>
      </header>
      <div className="modal-body">
        <section className="modal-sec">
          <p className="install-lead">
            {failed ? (
              <>
                That didn't go: <b>{failed}</b> takes it from this page only signed with a passkey made here.
              </>
            ) : (
              <>
                <b>{names}</b> {machines.length === 1 ? "takes" : "take"} what you start, send or allow from this page only when you sign it with a passkey.
              </>
            )}{" "}
            A passkey signs only on the address it was made on (<code>{location.host}</code> here), so the ones on your other pages can't.
          </p>
          <div className="install-primary">
            <button className="btn btn--dark" type="button" data-passkey-make disabled={!!busy} onClick={() => void make()}>
              <Icon name="key" />
              {busy || "Make a passkey"}
            </button>
            <button className="btn btn--line" type="button" data-passkey-later disabled={!!busy} onClick={later}>
              Not now
            </button>
          </div>
          <p className="muted install-note">It takes Face ID, Touch ID or your device's PIN. Settings → Passkeys makes one later too.</p>
        </section>
      </div>
    </Dialog>
  );
}
