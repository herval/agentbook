#!/usr/bin/env node
// Your Vault on every hub (server/vault.ts share and takeShared, server/hub-vault.ts): two hubs, alpha and beta, each
// its own Vault over its own database and secret key, in one process. A key saved on alpha is on beta, sealed with
// beta's key; a note changed on beta comes back without touching the value; the same name saved on both while they
// were apart is, on both, the one saved later; an old copy arriving late changes nothing; a key removed on one goes
// from the other, unless that one changed it since, when it comes back. A Vault from before hubs shared keys keeps its
// keys, as changed when they were set. The sender sends once, again only once something changed or the other page
// said hello again, never to a spoke, and not while it isn't a hub itself.
// Run: node test/vault-hubs.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-vault-hubs-")));
process.env.AGENTBOOK_HOME = BASE;
for (const k of ["AGENTBOOK_SERVER_HOME", "AGENTBOOK_URL", "AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_SECRET_KEY"]) delete process.env[k];
const { createVault } = await import("../server/vault.ts");
const { createHubVault, VAULT_PATH } = await import("../server/hub-vault.ts");
const { createSecrets, newKey } = await import("../server/secrets.ts");
const { Storage } = await import("../plugin/shared/storage.ts");
const { VaultTables } = await import("../server/storage/vault.ts");

const ME = "u1";
const [V1, V2, V3, V4] = ["Mq4Wz8Lr2Tn6Vb1Xc5Hd", "Pj7Ks3Fy9Gd2Nw5Rt8Qa", "Ub6Xe1Hm4Zc9Lq2Vs7Do", "Ty7Gh2Mn5Qz8Wv3Ka6Lp9Xc"];
function makeHub(machine: string, file: string) {
  const secrets = createSecrets(newKey());
  const storage = Storage.at(path.join(BASE, file));
  const logs: string[] = [];
  const v = createVault({ storage, secrets, log: (l) => void logs.push(l) });
  const heard = { n: 0 };
  v.onChange(() => void heard.n++);
  return { v, secrets, storage, logs, heard, machine, file };
}
type Hub = ReturnType<typeof makeHub>;
const alpha = makeHub("m-alpha", "alpha.db");
const beta = makeHub("m-beta", "beta.db");
// What one hub tells another, as it goes (through JSON).
const send = (from: Hub, to: Hub, what = from.v.share(ME, from.machine)) => to.v.takeShared(ME, JSON.parse(JSON.stringify(what)), { from: from.machine.slice(2), machine: from.machine });
const both = () => (send(alpha, beta), send(beta, alpha));
const key = (h: Hub, name: string) => h.v.list(ME).find((k) => k.name === name) || null;
// The value a command on that hub would get.
const value = (h: Hub, name: string) => h.v.take(ME, [name], { machine: "test", how: "run" }).values[name] ?? null;

try {
  // ---------- a key saved on alpha ----------
  alpha.v.add(ME, { name: "OPENAI_API_KEY", value: V1, note: "Evals" });
  check(alpha.heard.n === 1, "a key saved here is heard of, to go to the other hubs");
  const shared = alpha.v.share(ME, alpha.machine);
  check(shared.keys.length === 1 && shared.keys[0].value === V1 && shared.keys[0].made === "m-alpha", "alpha tells the others of it, its value opened, made on alpha");
  const took = send(alpha, beta);
  check(took.join() === "OPENAI_API_KEY" && key(beta, "OPENAI_API_KEY")?.note === "Evals" && value(beta, "OPENAI_API_KEY") === V1, "beta takes it, with its note, and a command there gets it");
  check(beta.heard.n === 1, "and beta hears it changed, to tell its other hubs in turn");
  const row = beta.storage.use(VaultTables).named(ME, "OPENAI_API_KEY");
  check(row?.made === "m-alpha" && !beta.secrets.open(row.value, "vault:" + row.id).error && !!alpha.secrets.open(row.value, "vault:" + row.id).error, "beta keeps it sealed with its own secret key, not alpha's, as made on alpha");
  check(!fs.readFileSync(path.join(BASE, "beta.db")).includes(V1), "beta's database has no value in plain");
  check(send(alpha, beta).length === 0 && beta.heard.n === 1, "told again, beta takes nothing: it has that one");
  check(send(beta, alpha).length === 0, "and alpha takes nothing back: it has it already");

  // ---------- a note changed on beta ----------
  await sleep(5);
  const setAt = key(alpha, "OPENAI_API_KEY")?.updated;
  beta.v.note(ME, key(beta, "OPENAI_API_KEY")!.id, "Evals and CI");
  both();
  check(key(alpha, "OPENAI_API_KEY")?.note === "Evals and CI" && value(alpha, "OPENAI_API_KEY") === V1 && key(alpha, "OPENAI_API_KEY")?.updated === setAt, "a note changed on beta reaches alpha, its value and when it was set as they were");

  // ---------- the same name on both, while apart ----------
  alpha.v.add(ME, { name: "STRIPE_KEY", value: V2 });
  await sleep(5);
  beta.v.add(ME, { name: "STRIPE_KEY", value: V3, note: "Saved later, on beta" });
  both();
  check(value(alpha, "STRIPE_KEY") === V3 && value(beta, "STRIPE_KEY") === V3 && key(alpha, "STRIPE_KEY")?.note === "Saved later, on beta", "the same name saved on both while apart: both have the one saved later");

  // ---------- an old copy, late ----------
  const old = alpha.v.share(ME, alpha.machine);
  await sleep(5);
  beta.v.replace(ME, key(beta, "STRIPE_KEY")!.id, V4);
  check(send(alpha, beta, old).length === 0 && value(beta, "STRIPE_KEY") === V4, "an older copy arriving late changes nothing");
  both();
  check(value(alpha, "STRIPE_KEY") === V4, "and the newer one reaches alpha");

  // ---------- removed ----------
  alpha.v.remove(ME, key(alpha, "STRIPE_KEY")!.id);
  check(!!alpha.v.share(ME, alpha.machine).gone.STRIPE_KEY, "a key removed on alpha is told as removed");
  check(send(alpha, beta).join() === "STRIPE_KEY" && !key(beta, "STRIPE_KEY") && value(beta, "STRIPE_KEY") === null, "beta removes it too: a command there gets none");
  check(send(beta, alpha).length === 0 && !key(alpha, "STRIPE_KEY"), "and beta's copy, sent before it heard, doesn't bring it back");
  // Removed on alpha while beta, apart, changed it after: beta's change stands, and goes back to alpha.
  const kept = alpha.v.share(ME, alpha.machine);
  alpha.v.remove(ME, key(alpha, "OPENAI_API_KEY")!.id);
  const removal = alpha.v.share(ME, alpha.machine);
  await sleep(5);
  beta.v.replace(ME, key(beta, "OPENAI_API_KEY")!.id, V2);
  check(send(alpha, beta, removal).length === 0 && value(beta, "OPENAI_API_KEY") === V2, "a key changed on beta after alpha removed it stays on beta");
  check(send(beta, alpha).join() === "OPENAI_API_KEY" && value(alpha, "OPENAI_API_KEY") === V2 && !alpha.v.share(ME, alpha.machine).gone.OPENAI_API_KEY, "and comes back to alpha, which forgets it removed it");
  check(send(alpha, beta, kept).length === 0, "an even older copy changes nothing either");
  // Saved again where it was removed: that's the one.
  alpha.v.add(ME, { name: "STRIPE_KEY", value: V1 });
  both();
  check(value(beta, "STRIPE_KEY") === V1, "a name removed, saved again on alpha, is back on beta");

  // ---------- renamed ----------
  await sleep(5);
  alpha.v.add(ME, { name: "MAIL_KEY", value: V3, note: "Mail" });
  both();
  const mailId = key(beta, "MAIL_KEY")!.id;
  value(beta, "MAIL_KEY");
  alpha.v.rename(ME, key(alpha, "MAIL_KEY")!.id, "RESEND_KEY");
  both();
  check(!key(beta, "MAIL_KEY") && key(beta, "RESEND_KEY")?.id === mailId && value(beta, "RESEND_KEY") === V3 && beta.v.log(ME, mailId).length === 2, "a key renamed on alpha is renamed on beta, its log there with it");
  await sleep(5);
  beta.v.rename(ME, mailId, "MAIL_KEY");
  both();
  check(value(alpha, "MAIL_KEY") === V3 && !key(alpha, "RESEND_KEY") && !key(beta, "RESEND_KEY"), "and renamed back on beta, on both");
  // An older page drops `was`: the old name goes and the new one comes, its log starting again.
  await sleep(5);
  alpha.v.rename(ME, key(alpha, "MAIL_KEY")!.id, "POST_KEY");
  const noWas = JSON.parse(JSON.stringify(alpha.v.share(ME, alpha.machine)));
  for (const k of noWas.keys) delete k.was;
  send(alpha, beta, noWas);
  check(!key(beta, "MAIL_KEY") && value(beta, "POST_KEY") === V3, "without its old name said, it's still only the new one there");

  // ---------- for some workspaces ----------
  const inWs = (h: Hub, name: string, ws: string[]) => h.v.take(ME, [name], { machine: "test", how: "run" }, ws);
  // alpha's w1 is beta's w1-x, as a workspace whose id was taken there is.
  const ref = (id: string) => ({ id, machine: "m-alpha" });
  const told = () => JSON.parse(JSON.stringify(alpha.v.share(ME, alpha.machine, ref)));
  const take = (body: Json) => beta.v.takeShared(ME, body, { from: "alpha", machine: "m-alpha", here: (r) => (r.machine === "m-alpha" && r.id === "w1" ? "w1-x" : r.id) });
  await sleep(5);
  alpha.v.reach(ME, key(alpha, "POST_KEY")!.id, { workspace: "w1", on: true });
  // beta on older code: it takes the change, and not the workspaces.
  const older = told();
  for (const k of older.keys) delete k.workspaces;
  take(older);
  check(key(beta, "POST_KEY")?.workspaces === null, "an older page's copy says nothing of workspaces");
  take(told());
  check(key(beta, "POST_KEY")?.workspaces?.join() === "w1-x", "once beta knows of them, the same change told again brings them, by beta's own ids");
  check(inWs(beta, "POST_KEY", ["w1-x"]).values.POST_KEY === V3 && inWs(beta, "POST_KEY", ["w2"]).elsewhere.join() === "POST_KEY" && !inWs(beta, "POST_KEY", []).values.POST_KEY, "and only a thread in that workspace gets the key there");
  await sleep(5);
  alpha.v.note(ME, key(alpha, "POST_KEY")!.id, "Noted");
  const older2 = told();
  for (const k of older2.keys) delete k.workspaces;
  take(older2);
  check(key(beta, "POST_KEY")?.note === "Noted" && key(beta, "POST_KEY")?.workspaces?.join() === "w1-x", "a later change from a page that says nothing of workspaces leaves them as they are");
  await sleep(5);
  alpha.v.note(ME, key(alpha, "POST_KEY")!.id, "Bad");
  const junk = told();
  junk.keys.find((k: Json) => k.name === "POST_KEY").workspaces = "everything";
  take(junk);
  check(key(beta, "POST_KEY")?.workspaces?.length === 0, "workspaces that can't be read are none, never all");
  await sleep(5);
  alpha.v.reach(ME, key(alpha, "POST_KEY")!.id, { all: true });
  take(told());
  check(key(beta, "POST_KEY")?.workspaces === null, "and put back to all, all of them there");
  for (const h of [alpha, beta]) h.v.remove(ME, key(h, "POST_KEY")!.id);

  // ---------- what isn't taken ----------
  const bad = beta.v.takeShared(ME, { keys: [{ name: "openai", value: V1, changed: new Date().toISOString() }, { name: "PATH", value: V1, changed: new Date().toISOString() }, { name: "NO_TIME", value: V1 }, { name: "EMPTY", value: "", changed: new Date().toISOString() }], gone: { STRIPE_KEY: "2001-01-01T00:00:00.000Z" } }, { from: "mallory", machine: "m-x" });
  check(bad.length === 0 && value(beta, "STRIPE_KEY") === V1, "a name that isn't one, no time, no value, or a removal from long ago: nothing changes");
  check(beta.v.takeShared(ME, null, { from: "alpha", machine: "m-alpha" }).length === 0 && beta.v.takeShared(ME, "nonsense", { from: "alpha", machine: "m-alpha" }).length === 0, "nor does a body that isn't one");

  // ---------- this page's machine a spoke now ----------
  beta.v.add(ME, { name: "BETAS_OWN", value: V3 });
  const dropped = beta.v.dropShared(ME, beta.machine);
  check(dropped === 1 && !key(beta, "STRIPE_KEY") && !!key(beta, "OPENAI_API_KEY") && !!key(beta, "BETAS_OWN"), `made a spoke, beta drops the key alpha sent, and keeps the two whose values were set on beta (${dropped})`);
  alpha.v.note(ME, key(alpha, "STRIPE_KEY")!.id, "Noted on alpha");
  const gamma = makeHub("m-gamma", "gamma.db");
  send(alpha, gamma);
  gamma.v.note(ME, key(gamma, "STRIPE_KEY")!.id, "Noted on gamma");
  const had = gamma.v.list(ME).length;
  check(had === 2 && gamma.v.dropShared(ME, gamma.machine) === 2 && !key(gamma, "STRIPE_KEY"), "a key alpha sent, only its note changed on gamma, is still alpha's: gamma drops it as a spoke, with the other it was sent");

  // ---------- a Vault from before hubs shared keys ----------
  const oldFile = path.join(BASE, "old.db");
  const db = new DatabaseSync(oldFile);
  for (const sql of VaultTables.schema.slice(0, 3)) db.exec(sql);
  db.exec("create table schema (module text primary key, version integer not null)");
  db.prepare("insert into schema (module, version) values ('vault', 3)").run();
  db.prepare("insert into vault (id, owner, name, note, value, hint, created, updated) values ('k1', ?, 'OLD_KEY', '', 'sealed', '••••', '2026-12-10T10:00:00.000Z', '2026-12-11T10:00:00.000Z')").run(ME);
  db.close();
  const migrated = Storage.at(oldFile).use(VaultTables).named(ME, "OLD_KEY");
  check(migrated?.changed === "2026-12-11T10:00:00.000Z" && migrated.made === "", `a key kept before hubs shared them is as changed when it was set, made here (${JSON.stringify(migrated && { changed: migrated.changed, made: migrated.made })})`);

  // ---------- the sender (hub-vault.ts) ----------
  type Row = { name: string; machine: string | null; site: string | null; key: string | null; added: string };
  const peers: Row[] = [
    { name: "beta", machine: "m-beta", site: "https://beta", key: "kb", added: "" },
    { name: "gamma", machine: "m-gamma", site: "https://gamma", key: "kg", added: "" },
  ];
  const calls: { to: string; path: string; body: Json }[] = [];
  let status = 200;
  let hub = true;
  const sender = createHubVault({
    peers: () => peers as never,
    isHub: (m) => m !== "m-gamma",
    share: () => (hub ? alpha.v.share(ME, alpha.machine) : null),
    fetch: async (row, p, init) => {
      calls.push({ to: row.name, path: p, body: JSON.parse(init.body) });
      return new Response("{}", { status });
    },
    log: () => {},
  });
  sender.soon(0);
  await sleep(50);
  check(calls.length === 1 && calls[0].to === "beta" && calls[0].path === VAULT_PATH && calls[0].body.keys?.length === alpha.v.list(ME).length, `it sends its keys to beta, a hub, and not to gamma, a spoke (${JSON.stringify(calls.map((c) => c.to))})`);
  sender.soon(0);
  await sleep(50);
  check(calls.length === 1, "nothing new: nothing sent again");
  alpha.v.add(ME, { name: "NEW_ONE", value: V4 });
  sender.soon(0);
  await sleep(50);
  check(calls.length === 2 && calls[1].body.keys.some((k: Json) => k.name === "NEW_ONE"), "a key added: sent again");
  sender.forget("beta");
  sender.soon(0);
  await sleep(50);
  check(calls.length === 3, "beta said hello again: sent again, as it may not have them");
  status = 404;
  alpha.v.add(ME, { name: "NEWER_ONE", value: V2 });
  sender.soon(0);
  await sleep(50);
  status = 200;
  sender.soon(0);
  await sleep(50);
  check(calls.length === 5, "a page that didn't take it (older code) gets it again as it's next sent");
  hub = false;
  alpha.v.add(ME, { name: "NOT_A_HUB", value: V3 });
  sender.soon(0);
  await sleep(50);
  check(calls.length === 5, "and a page whose machine isn't a hub sends nothing");
} finally {
  fs.rmSync(BASE, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
