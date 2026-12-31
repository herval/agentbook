// The apps you connect, Claude and ChatGPT (../connected-apps.ts, design/connected-apps.md): opening sign-in, connecting
// one that asks, what it may do, its calls, and taking it off. Only the page's own person connects apps. Connecting one,
// or letting one do more than read, takes a passkey of theirs, signed on this page's own address: a session cookie alone
// never does it, nor a passkey someone added with one.

import path from "node:path";
import { appsHost } from "../../plugin/shared/connected-apps/process.ts";
import type { KeptPasskeys } from "../../plugin/shared/connected-apps/process.ts";
import { asLocalhost } from "../../plugin/shared/hosts.ts";
import { pageAts, PUBLIC_URL, SERVER_HOME } from "../config.ts";
import { createConnectedApps, Refused } from "../connected-apps.ts";
import { APP_INSTRUCTIONS, APP_TOOLS, runAppTool } from "../connected-apps-tools.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Req, Res } from "../core/http.ts";
import { machineName, ownMachine } from "../core/machines.ts";
import { isOwner } from "../core/refs.ts";
import { accounts, firstAdmin, log, relay, storage } from "../core/state.ts";
import type { SignedBody } from "../core/types.ts";
import { confirmed } from "./images.ts";

// This page's own address, where an app's sign-in comes and a passkey signs. A browser has no passkeys on an IP address,
// so this machine's own is localhost.
const pageNow = () => asLocalhost(PUBLIC_URL);
export const connectedApps = createConnectedApps({
  storage,
  dir: path.join(SERVER_HOME, "apps"),
  page: pageNow,
  log: (line) => log(line),
  person: (id) => {
    const u = accounts.byId(id);
    return u && !u.deleted ? u : null;
  },
  tools: APP_TOOLS,
  instructions: APP_INSTRUCTIONS,
  run: runAppTool,
});

// A route for the page's own person, its refusals answered.
type Act = (req: Req, res: Res, id: string) => unknown;
const own = (method: string, pattern: string, act: Act) =>
  route(method, pattern, async (req, res, { params }) => {
    if (req.user.id !== firstAdmin()?.id) return fail(res, 403, "Only this page's person connects apps.");
    try {
      await act(req, res, str(params.id, 100));
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      fail(res, e.status, e.message, e.link ? { link: e.link } : {});
    }
  });
// Their passkeys that count, and the page and site they sign on. Where this machine keeps passkeys, the ones of those on
// their list, on the page it keeps them for. Else the ones on their list, which changes only with one that's on it
// (./passkeys.ts), on this page's own addresses: never whichever page a request says it's from, as the apps' address has
// the page's host name, so a passkey signs there too.
function theirs(req: Req): KeptPasskeys & { kept: boolean } {
  const mine = accounts.passkeys(req.user.id);
  const k = appsHost()?.passkeys();
  if (k) {
    const on = new Set(mine.map((x) => x.spki));
    return { ...k, keys: k.keys.filter((x) => on.has(x.spki)), kept: true };
  }
  const [at, ...also] = pageAts();
  return { keys: mine, origin: at.origin, rpId: at.rp_id, also, kept: false };
}
// Signed with one, which they must have. -> true when it is; else it has answered.
function signed(req: Req, res: Res, b: SignedBody, kind: string, about: Record<string, unknown>): boolean {
  const k = theirs(req);
  if (!k.keys.length) return void fail(res, 409, k.kept ? "Connecting an app takes a passkey this machine trusts, and none of yours is one." : "Connecting an app takes a passkey. Make one first.", { passkey: false });
  // Never one for the phone's or computer's app to sign: it lets another app in as its person.
  return !!confirmed(req, res, b, kind, about, k, {});
}
// The machine this page runs on, which is the one that keeps them, by the name the page has for it.
const machineHere = (req: Req): string | null => machineName(ownMachine()) ?? [...relay.devices.values()].find((D) => isOwner(req, D) && relay.infoOf(D)?.machine?.gate?.server_here === true)?.name ?? null;
const status = (req: Req) => connectedApps.status(req.user.id);

own("GET", "/api/connected-apps", (req, res) => ok(res, status(req)));
// Press Add: apps can sign in for ten minutes.
own("POST", "/api/connected-apps/open", async (req, res) => {
  await connectedApps.open();
  ok(res, status(req));
});
own("POST", "/api/connected-apps/close", (req, res) => {
  connectedApps.close();
  ok(res, status(req));
});
// An app that's signing in, for the page it was sent to. `passkey`: whether they have one that counts. `kept`: whether
// those are the ones this machine keeps, and `origin`, the page they sign on.
own("GET", "/api/connected-apps/requests/:id", (req, res, id) => {
  const k = theirs(req);
  ok(res, { request: connectedApps.request(id), machine: machineHere(req), passkey: k.keys.length > 0, kept: k.kept, origin: k.origin });
});
// Connect it, or don't (`refuse`). -> where its browser goes next.
own("POST", "/api/connected-apps/requests/:id", async (req, res, id) => {
  const b = await readBody<SignedBody & { refuse?: boolean; control?: boolean }>(req);
  if (b.refuse) return ok(res, { to: connectedApps.refuse(id) });
  const r = connectedApps.request(id);
  const control = b.control === true;
  if (!signed(req, res, b, "app.connect", { app: r.name, client: r.client, request: r.id, control })) return;
  ok(res, { to: connectedApps.approve(req.user.id, id, control) });
});
// Whether it may do things, not only read.
own("POST", "/api/connected-apps/:id", async (req, res, id) => {
  const b = await readBody<SignedBody & { control?: boolean }>(req);
  const a = connectedApps.app(req.user.id, id);
  const control = b.control === true;
  if (control && !a.control && !signed(req, res, b, "app.control", { app: a.name, id })) return;
  ok(res, { app: connectedApps.setControl(req.user.id, id, control) });
});
own("GET", "/api/connected-apps/:id/calls", (req, res, id) => ok(res, { calls: connectedApps.calls(req.user.id, id) }));
own("POST", "/api/connected-apps/:id/remove", async (req, res, id) => {
  await connectedApps.remove(req.user.id, id);
  ok(res, status(req));
});
