// Asking you for a passkey on this page (PasskeyAsk), before something fails for want of one. A passkey signs only on
// the address it was made on, so the ones on your other pages can't sign here: a new page of yours (a new machine's,
// say) has none, and your machines that take what can run something only signed take nothing from it until you make
// one. It asks right after you sign in, while you have none here and machines of yours take only signed (until you
// say Not now, in this browser), and again when something didn't go for want of one (needs_passkey, from
// server/core/commands.ts, by post in api.ts), Not now or not.
import { create } from "zustand";
import { getJSON } from "./api.ts";
import { passkeysOff } from "./passkeys.ts";
import type { Passkeys } from "./types.ts";

export const PASSKEY_LATER = "agentbook.passkeyAskLater";

// `machines`: yours that take what's signed here. `failed`: the one that just didn't take something, when that's why
// it asks.
export const usePasskeyAsk = create<{ open: boolean; machines: string[]; failed: string | null }>(() => ({ open: false, machines: [], failed: null }));
export const closePasskeyAsk = () => usePasskeyAsk.setState({ open: false });

const hasOne = (k: Passkeys | null) => !!k?.passkeys?.some((p) => !p.removing && !p.waiting);

// Right after signing in: asks while you have no passkey here and a machine of yours takes what's signed here.
export async function askPasskeyAtSignIn() {
  if (passkeysOff()) return;
  try {
    if (localStorage.getItem(PASSKEY_LATER)) return;
  } catch {}
  const k = await getJSON<Passkeys>("/api/passkeys");
  if (!k || hasOne(k) || !k.machines?.length) return;
  usePasskeyAsk.setState({ open: true, machines: k.machines.map((m) => m.name), failed: null });
}

// `machine` didn't take something for want of a passkey here. -> false when this browser can't make one, for the
// caller to say why it didn't go instead.
export function askPasskeyFor(machine: string) {
  if (passkeysOff()) return false;
  usePasskeyAsk.setState({ open: true, machines: [machine], failed: machine });
  void getJSON<Passkeys>("/api/passkeys").then((k) => {
    const more = (k?.machines || []).map((m) => m.name).filter((n) => n !== machine);
    if (more.length && usePasskeyAsk.getState().failed === machine) usePasskeyAsk.setState({ machines: [machine, ...more] });
  });
  return true;
}

// "studio", "studio and rack-2", "studio, rack-2 and 2 more".
export function namesText(names: string[]) {
  if (names.length <= 2) return names.join(" and ");
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}
