// Who's online, wired (../presence.ts): a page saying its person has it on their screen, and which of someone's contacts
// are online, for the chrome (../side.ts).

import { ACCOUNT } from "../config.ts";
import { HOME } from "../../plugin/shared/home.ts";
import { createPresence } from "../presence.ts";
import { machineLogin, relayCall } from "../../plugin/shared/machine-login.ts";
import { accounts, log, state, store } from "../core/state.ts";
import { isSpokePage } from "../core/commands.ts";
import { contactsOf } from "../core/follows.ts";
import { fail, ok, route } from "../core/http.ts";
import { pushLive } from "../core/services.ts";
import { connection } from "./contacts-connection.ts";

// What else a new key sets going: your contacts get its id (./people-things.ts), your hubs the key (./mesh.ts).
export const onPresenceKey: (() => void)[] = [];

export const presence = createPresence({
  person: () => ACCOUNT?.person || null,
  invisible: (uid) => !!state.prefs?.[uid]?.invisible,
  contacts: contactsOf,
  idOf: (uid) => {
    if (!connection.isRemote(uid)) return undefined;
    const r = connection.people.record(uid, "me");
    const id = r?.type === "person" ? JSON.parse(r.body).presence : null;
    return typeof id === "string" ? id : null;
  },
  home: () => connection.status().state === "up",
  keeps: () => connection.status().state === "up" || !isSpokePage(),
  meta: { get: (k) => store.tables.meta(k), set: (k, v) => store.tables.setMeta(k, v) },
  relay: async (body) => {
    const login = machineLogin(HOME);
    if (!login) return { status: 0, body: { error: "this machine isn't logged in" } };
    return relayCall(login.relay, "POST", "/presence", { body, login });
  },
  changed: pushLive,
  moved: () => onPresenceKey.forEach((fn) => fn()),
  log,
});

// Someone's contacts who are online, by username.
export const onlineOf = (uid: string): string[] => presence.of(uid).flatMap((c) => accounts.byId(c)?.username ?? []).sort();

// Someone elsewhere who isn't your contact any more, whoever removed whom, is left with an id that's nobody's.
store.onChange((op) => {
  if (op.t === "contact" && op.act === "remove" && [op.user, op.person].some((uid) => connection.isRemote(uid))) presence.left();
});

connection.onUp(() => presence.up());

route("POST", "/api/live/here", (req, res) => {
  if (!req.user) return fail(res, 401, "Sign in first.");
  presence.here(req.user.id);
  ok(res, {});
});
