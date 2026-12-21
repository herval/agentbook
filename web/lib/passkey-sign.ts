// Signing in a browser, shared with the isolated script on the Agentbook tab.
import { shell } from "./shell.ts";

export const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromB64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(s).length + 3) % 4)), (c) => c.charCodeAt(0));
// JSON with its keys sorted at every level and no spaces: the bytes a machine checks (plugin/shared/signed.ts).
export function canonicalJson(v) {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? "null" : canonicalJson(x))).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
// Why this page can't use passkeys, or null when it can: they need https (or localhost) and a browser that has them.
export function passkeysOff() {
  if (shell()) return null; // the phone's own key signs
  if (!window.PublicKeyCredential || !navigator.credentials?.create) return "Passkeys are unavailable in the browser.";
  if (!window.isSecureContext || /^[\d.]+$|^\[/.test(location.hostname)) return "Passkeys need HTTPS on a domain name or localhost.";
  return null;
}
// Your passkey's signature on what a machine of yours takes only signed: WebAuthn's, over the SHA-256 of its
// canonical JSON. `keys`: the passkeys that may sign it.
export async function signWithPasskey(what, keys = []) {
  const app = shell();
  if (app) return app.request("sign", { what: canonicalJson(what), keys, hours: 0 });
  const off = passkeysOff();
  if (off) throw new Error(`Not signed: ${off}`);
  if (!keys?.length) throw new Error("No approved passkey. Open Settings → Passkeys.");
  const challenge = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson(what)));
  let cred;
  try {
    cred = await navigator.credentials.get({ publicKey: { challenge, rpId: location.hostname, allowCredentials: (keys || []).map((id) => ({ type: "public-key", id: fromB64u(id) })), userVerification: "required", timeout: 120000 } });
  } catch (e) {
    throw new Error(e?.name === "NotAllowedError" ? "No passkey was used. Open Settings → Passkeys for recovery." : `Not signed: ${e?.message || e}`);
  }
  if (!cred) throw new Error("Not signed.");
  const r = cred.response;
  return { key: cred.id, authenticatorData: b64u(r.authenticatorData), clientDataJSON: b64u(r.clientDataJSON), signature: b64u(r.signature) };
}
