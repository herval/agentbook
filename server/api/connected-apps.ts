// The apps you connect, Claude and ChatGPT (../connected-apps.ts, design/connected-apps.md): opening sign-in, connecting
// one that asks, what it may do, its calls, and taking it off. Only the page's own person connects apps. Connecting one,
// or letting one do more than read, takes a passkey of theirs that this machine keeps, signed on the page it keeps them
// for: a session cookie alone never does it, nor a passkey someone added with one.

import path from "node:path";
import { appsHost } from "../../plugin/shared/connected-apps/process.ts";
import type { KeptPasskeys } from "../../plugin/shared/connected-apps/process.ts";
import { PUBLIC_URL, SERVER_HOME } from "../config.ts";
import { createConnectedApps, Refused } from "../connected-apps.ts";
import { APP_INSTRUCTIONS, APP_TOOLS, runAppTool } from "../connected-apps-tools.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Req, Res } from "../core/http.ts";
import { accounts, firstAdmin, log, storage } from "../core/state.ts";
import type { SignedBody } from "../core/types.ts";
import { confirmed } from "./images.ts";

export const connectedApps = createConnectedApps({
  storage,
  dir: path.join(SERVER_HOME, "apps"),
  page: PUBLIC_URL,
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
// Their passkeys that count: kept by this machine, and not taken off here.
function kept(req: Req): KeptPasskeys | null {
  const k = appsHost()?.passkeys();
  const mine = new Set(accounts.passkeys(req.user.id).map((x) => x.spki));
  const keys = k?.keys.filter((x) => mine.has(x.spki)) || [];
  return k && keys.length ? { ...k, keys } : null;
}
// Signed with one, which they must have. -> true when it is; else it has answered.
function signed(req: Req, res: Res, b: SignedBody, kind: string, about: Record<string, unknown>): boolean {
  const k = kept(req);
  if (!k) return void fail(res, 409, "Connecting an app takes a passkey, and this machine keeps none of yours yet.", { passkey: false });
  return !!confirmed(req, res, b, kind, about, k);
}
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
// An app that's signing in, for the page it was sent to.
own("GET", "/api/connected-apps/requests/:id", (req, res, id) => ok(res, { request: connectedApps.request(id), passkey: !!kept(req) }));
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
