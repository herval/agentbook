// Signing in and out: who you are (/api/auth/me), the page's stream once you're in, and back to the sign-in page when
// the server says you're out (a 401, the stream closed with 4401).
import { create } from "zustand";
import { getJSON, loader, post } from "./api.ts";
import { closeLive, openLive } from "./live.ts";
import { startHere } from "./here.ts";
import { readPref, setPref } from "./hooks.ts";
import { askPasskeyAtSignIn } from "./passkey-ask.ts";
import { sessionEnd } from "./passkeys.ts";
import { replaceHash } from "./route.ts";
import { shell } from "./shell.ts";
import { clearSide } from "./side.ts";
import { getApp, setApp } from "./store.ts";
import { toast } from "./toast.ts";
import type { AuthMe, Person } from "./types.ts";

const AFTER_SIGNIN_KEY = "agentbook.after-signin";
// Set by the page that put this machine on the account (plugin/cli/first-run.ts), whose tab signs in by itself after, once.
export const FIRST_RUN_KEY = "agentbook.first-run";

// What the last sign-in through the relay came back with (?signin=…, server/api/signin.ts), taken off the address
// once: the sign-in page says it.
export const signinNote = (() => {
  const note = new URLSearchParams(location.search).get("signin");
  if (note) history.replaceState(history.state, "", location.pathname + location.hash);
  return note;
})();

// Off to the sign-in relay, as the account this machine logged in with.
export function signInElsewhere() {
  const next = location.hash && location.hash !== "#/" ? location.hash : "";
  if (next) {
    try {
      sessionStorage.setItem(AFTER_SIGNIN_KEY, next);
    } catch {}
  }
  const params = new URLSearchParams({ origin: location.origin });
  if (next) params.set("next", next);
  location.href = `/api/auth/relay/start?${params}`;
}

// In agentbook's app, the phone's key signs you in (lib/shell.ts): by itself once the sign-in ran out, and from the
// sign-in page's button after one that didn't work, which says why there, or once you signed out yourself (LEFT, kept
// so the app's other tabs, and the app opened again, stay signed out too).
const LEFT = "signed-out";
export const usePhoneSignIn = create<{ busy: boolean; error: string }>(() => ({ busy: false, error: "" }));
export async function signInWithPhone() {
  if (usePhoneSignIn.getState().busy) return;
  usePhoneSignIn.setState({ busy: true, error: "" });
  try {
    await shell().request("signin", {});
    usePhoneSignIn.setState({ busy: false });
    await boot();
  } catch (e) {
    usePhoneSignIn.setState({ busy: false, error: e?.message || "Couldn't sign in." });
  }
}

export async function boot() {
  const me = await getJSON<AuthMe>("/api/auth/me");
  setApp({ auth: me || {}, me: me?.user || null, booted: true });
  document.body.classList.toggle("signed-out", !me?.user);
  if (!me?.user) return void (me && shell() && !readPref(LEFT, false) && signInWithPhone());
  if (readPref(LEFT, false)) setPref(LEFT, false);
  try {
    sessionStorage.removeItem(FIRST_RUN_KEY);
    const saved = sessionStorage.getItem(AFTER_SIGNIN_KEY);
    if (saved) {
      sessionStorage.removeItem(AFTER_SIGNIN_KEY);
      if ((!location.hash || location.hash === "#/") && saved.startsWith("#")) {
        replaceHash(location.pathname + saved);
      }
    }
  } catch {}
  loadPeople();
  openLive();
  startHere();
  void askPasskeyAtSignIn();
}

// You sign out here. `gone`: how, when it isn't the page's own sign-out (removing the phone in your hand).
export async function signOut(gone: () => Promise<boolean> = async () => (await post("/api/auth/logout", {})).ok) {
  setPref(LEFT, true);
  let out = false;
  try {
    out = await gone();
  } finally {
    if (!out) setPref(LEFT, false);
  }
  if (!out) return;
  await sessionEnd();
  signedOut();
}
// Signed in again in another tab: this one is too.
addEventListener("storage", (e) => {
  if (e.key === `agentbook.${LEFT}` && e.newValue === "false" && !getApp().me) void boot();
});
// The page is signed out, whatever did it.
export function signedOut() {
  const s = getApp();
  if (!s.me && !s.data) return;
  closeLive();
  clearSide();
  setApp({ me: null, data: null, rows: {}, more: {}, feed: null, open: null, behind: null, liveId: null });
  boot();
}

// Everyone with an account here, for their avatars and to add to things.
export const loadPeople = loader(async () => {
  const people = (await getJSON<{ people: Person[] }>("/api/people"))?.people || [];
  setApp({ people });
});
