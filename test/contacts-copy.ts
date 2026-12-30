#!/usr/bin/env node
// Your contacts connection on every hub (server/contacts-copy.ts, design/contacts-on-hubs.md). oscar's machines alpha
// (the connection's home), beta (a hub) and gamma (a spoke), each one page over its own database and secret key, in one
// process; what one page sends another goes straight to the other's take, as the iroh link would carry it.
//   - alpha's copy reaches beta: bob and carol, with the ids alpha gave them; bob a contact, carol's ask with what she
//     said; bob's things, his comment, the group he's in; the connection's key, sealed with beta's own secret key and never
//     in its database in plain; what waits to go out. gamma, a spoke, gets nothing.
//   - What changes on alpha changes on beta (a contact removed, an ask of oscar's); nothing is sent again until
//     something changed; an older copy, another account's, or a key that doesn't hold, is refused. Someone beta knew
//     already keeps beta's id.
//   - A contacts connection that starts on another machine with the copied key is the same one: bob's connection,
//     dialing the key it knew, reaches it there.
// Run: node test/contacts-copy.ts

import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { SealedRow } from "../server/storage/public-site.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 15e3): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(50);
  }
};

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "the contacts connection-copy-")));
process.env.AGENTBOOK_HOME = BASE;
for (const k of ["AGENTBOOK_SERVER_HOME", "AGENTBOOK_URL", "AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_SECRET_KEY"]) delete process.env[k];
const { createContactsCopy, CONTACTS_COPY_PATH } = await import("../server/contacts-copy.ts");
const { createSecrets, newKey } = await import("../server/secrets.ts");
const { createAccounts } = await import("../server/accounts.ts");
const { Storage } = await import("../plugin/shared/storage.ts");
const { PeopleTables } = await import("../server/storage/people.ts");
const { PageSide } = await import("../plugin/shared/contacts-connection/db.ts");
const { applyFollow, contactKey } = await import("../plugin/shared/reducers/follows.ts");
const { spawnConnection, irohModule } = await import("../plugin/contacts-connection/spawn.ts");
const { fakeRelay } = await import("./fake-relay.ts");
type Copier = ReturnType<typeof createContactsCopy>;
type Op = Parameters<Parameters<typeof createContactsCopy>[0]["commit"]>[0];

const ACCT = "acct-oscar";
const ME = "u-oscar";
const ALPHA = "m-alpha";
const BETA = "m-beta";
const GAMMA = "m-gamma";
const HUBS = [ALPHA, BETA];
const keyPair = () => {
  const jwk = crypto.generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" }) as { x: string; d: string };
  return { x: jwk.x, d: jwk.d };
};
const CONNECTION_KEY = keyPair();
const acctKey = () => keyPair().x;

// One page of oscar's: its own database, secret key and contacts, and what it knows of oscar's connection.
interface Page {
  name: string;
  machine: string;
  file: string;
  storage: InstanceType<typeof Storage>;
  people: InstanceType<typeof PeopleTables>;
  accounts: ReturnType<typeof createAccounts>;
  state: { contacts: Json; person_follows: Json };
  meta: Map<string, string>;
  connection: { state: "up" | "elsewhere"; db: InstanceType<typeof PageSide> | null; key: { x: string; d: string } | null; home: string | null; checks: number };
  copy: Copier;
  // Their presence key (server/presence.ts), as the page has it.
  presence: string | null;
  // Its sealed copies on the public site.
  sealed: SealedRow[];
  sent: string[];
  secret: string;
}
const pages: Record<string, Page> = {};
function page(name: string, machine: string): Page {
  const file = path.join(BASE, `${name}.db`);
  const storage = Storage.at(file);
  const accounts = createAccounts(storage);
  accounts.create({ username: "oscar", display_name: "Oscar", role: "admin", uid: ME });
  const state = { contacts: {}, person_follows: {} };
  const meta = new Map<string, string>();
  const secret = newKey();
  const sealer = createSecrets(secret);
  const p = { name, machine, file, storage, people: storage.use(PeopleTables), accounts, state, meta, connection: { state: "elsewhere" as const, db: null, key: null, home: ALPHA, checks: 0 }, presence: null, sealed: [] as SealedRow[], sent: [] as string[], secret } as unknown as Page;
  const usernameFor = (handle: string) => {
    if (!accounts.byUsername(handle)) return handle;
    for (let n = 2; ; n++) if (!accounts.byUsername(`${handle}-${n}`)) return `${handle}-${n}`;
  };
  p.copy = createContactsCopy({
    people: p.people,
    accounts,
    contacts: () => state.contacts as never,
    commit: (op: Op) => applyFollow(state as never, op as never, new Date().toISOString()),
    quietly: (fn) => fn(),
    account: () => ({ account: ACCT, person: ME }),
    connection: {
      status: () => ({ state: p.connection.state, key: p.connection.key?.x ?? null }),
      db: () => p.connection.db,
      ownKey: () => p.connection.key,
      usernameFor,
      home: () => p.connection.home,
      checkSoon: () => void p.connection.checks++,
      handOver: async <T>(last: () => T) => last(),
    } as never,
    secrets: () => sealer,
    meta: { get: (k) => meta.get(k) ?? null, set: (k, v) => void meta.set(k, v) },
    self: () => machine,
    peers: () => Object.values(pages).filter((o) => o !== p).map((o) => ({ name: o.name, machine: o.machine, site: `https://${o.name}.example-net.ts.net`, key: "k" }) as never),
    // As the route in server/api/mesh.ts takes it: only on a hub, only from the machine it heard is home.
    fetch: async (row, p2, init) => {
      const to = pages[(row as { name: string }).name];
      p.sent.push(to.name);
      if (p2 !== CONTACTS_COPY_PATH) return new Response("{}", { status: 404 });
      if (!HUBS.includes(to.machine)) return new Response("{}", { status: 403 });
      if (to.connection.home !== machine) return new Response("{}", { status: 409 });
      const r = to.copy.take(JSON.parse(init.body), machine);
      return new Response(JSON.stringify(r), { status: "error" in r ? r.status : 200 });
    },
    isHub: (m) => HUBS.includes(m),
    sealed: { rows: () => p.sealed, take: (rows) => void (p.sealed = rows) },
    presence: { key: () => p.presence, take: (k) => void (typeof k === "string" && (p.presence = k)) },
    changed: () => {},
    log: () => {},
  });
  pages[name] = p;
  return p;
}
const remote = (p: Page, uid: string, acct: string, handle: string, key = acctKey()) => {
  p.accounts.create({ username: handle, display_name: handle, role: "member", uid });
  p.people.putPerson({ user_id: uid, acct, handle, door_key: key });
  return key;
};
const commit = (p: Page, op: Op) => applyFollow(p.state as never, op as never, new Date().toISOString());
const contactOn = (p: Page, uid: string) => (p.state.contacts as Record<string, Json>)[contactKey(ME, uid)] || null;
const sentTo = (p: Page, name: string) => p.sent.filter((n) => n === name).length;

const relay = await fakeRelay();
const procs: { stop: () => Promise<unknown> }[] = [];
try {
  // ---------- alpha, the home, with bob a contact and carol asking ----------
  const alpha = page("alpha", ALPHA);
  const beta = page("beta", BETA);
  const gamma = page("gamma", GAMMA);
  alpha.connection = { state: "up", db: new PageSide(path.join(BASE, "alpha-door.db")), key: CONNECTION_KEY, home: ALPHA, checks: 0 };
  const bobKey = remote(alpha, "u-bob", "acct-bob", "bob");
  remote(alpha, "u-carol", "acct-carol", "carol");
  alpha.people.setCard("u-bob", { name: "Bob B", bio: "builds boats", picture: null }, "2026-01-02T00:00:00.000Z");
  commit(alpha, { t: "contact", user: ME, person: "u-bob", act: "ask" });
  commit(alpha, { t: "contact", user: "u-bob", person: ME, act: "yes" });
  commit(alpha, { t: "contact", user: "u-carol", person: ME, act: "ask", note: "we met at the meetup" });
  alpha.people.putRecord({ owner: "u-bob", rid: "thread:t-1", type: "thread", v: "1", body: JSON.stringify({ title: "Ledger import" }), space: null, author: "acct-bob", mentions: "[]", seen: "2026-01-03T00:00:00.000Z", got: "2026-01-03T00:00:00.000Z", item: null });
  alpha.people.putComment({ id: "c-1", thread: "p-1", user_id: "u-bob", text: "looks good", at: "2026-01-03T00:00:00.000Z", author: "acct-bob" });
  alpha.people.setSpacePerson("g-1", "u-bob", "in", "2026-01-03T00:00:00.000Z");
  // Asked onto a task to watch, and into one of bob's groups to run it.
  alpha.people.setSpacePerson("task:k-1", "u-bob", "asked", "2026-01-03T00:00:00.000Z", "view");
  alpha.people.setSpaceIn("u-bob", "group:g-2", "Regatta", "asked", "2026-01-03T00:00:00.000Z", "own");
  const way = JSON.stringify({ kind: "group", id: "g-1", name: "Beta test" });
  alpha.people.putContactSees({ user_id: "u-bob", kind: "person", id: "me", at: null, way: null, done: 1 });
  alpha.people.putContactSees({ user_id: "u-bob", kind: "thread", id: "p-1", at: "2026-01-03T00:00:00.000Z", way, done: 0 });
  alpha.people.putContactSees({ user_id: "u-bob", kind: "thread", id: "p-2", at: "2026-01-03T00:00:00.000Z", way, done: 0 });
  alpha.people.putEmailInvite({ code: "c".repeat(24), email: "ada@example.com", relay_id: "r-1", at: "2026-01-03T00:00:00.000Z", expires: "2099-01-01T00:00:00.000Z", sent: 1 });
  // What ada, and gita, asked, get once they accept.
  remote(alpha, "u-gita", "acct-gita", "gita");
  commit(alpha, { t: "contact", user: ME, person: "u-gita", act: "ask" });
  alpha.people.putShareWaiting({ owner: ME, space: "group:g-1", who: "ada@example.com", role: "edit", at: "2026-01-03T00:00:00.000Z" });
  alpha.people.putShareWaiting({ owner: ME, space: "note:n-1", who: "u-gita", role: "view", at: "2026-01-03T00:00:01.000Z" });
  alpha.people.putInviteIn({ user_id: "u-carol", code: "k".repeat(24), at: "2026-01-03T00:00:00.000Z", answered: 1 });
  alpha.connection.db!.putPerson({ acct: "acct-bob", handle: "bob", key: bobKey });
  alpha.connection.db!.send("acct-bob", "records", { items: [] }, "feed");

  alpha.presence = "presence-1";
  alpha.sealed = [{ item: "page:p-1", id: "i".repeat(22), key: "k".repeat(43), rev: 3, up: 3, sha: "s", made_of: "m", readers: '["acct-bob"]', at: null, why: null }];
  alpha.copy.soon(0);
  const bobThere = await until(() => beta.people.byAcct("acct-bob"));
  check(bobThere?.user_id === "u-bob" && beta.people.byAcct("acct-carol")?.user_id === "u-carol", "beta has bob and carol, with the ids alpha gave them");
  check(beta.accounts.byId("u-bob")?.username === "bob" && bobThere?.door_key === bobKey && bobThere?.name === "Bob B", "as people on its page, with bob's connection key and his card");
  check(contactOn(beta, "u-bob")?.at && !contactOn(beta, "u-bob")?.ask, "bob is oscar's contact on beta");
  check(contactOn(beta, "u-carol")?.ask === "u-carol" && contactOn(beta, "u-carol")?.note === "we met at the meetup", "carol's ask is there, with what she said");
  check(beta.people.records({ owner: "u-bob" })[0]?.rid === "thread:t-1" && beta.people.comment("c-1")?.text === "looks good" && beta.people.spacePerson("g-1", "u-bob")?.state === "in", "and bob's thread, his comment, and the group he's in");
  check(beta.people.spacePerson("task:k-1", "u-bob")?.role === "view" && beta.people.spaceIn("u-bob", "group:g-2")?.role === "own", "with the role of each invite, so bob's yes on beta makes him a Viewer there too");
  check(JSON.stringify(beta.people.contactSees()) === JSON.stringify(alpha.people.contactSees()) && beta.people.contactSeesNew().length === 2, "and what bob sees of oscar's, so beta running the connection doesn't tell of all of it as new");
  check(beta.people.emailInvite("c".repeat(24))?.relay_id === "r-1" && beta.people.inviteIn("u-carol")?.code === "k".repeat(24) && beta.people.inviteIn("u-carol")?.answered === 1, "and oscar's invite by email waiting, and the code carol's invite by email gave him, which he's answered, so beta knows both");
  const waits = (p: Page) => p.people.sharesWaiting().map((w) => `${w.space} ${w.who} ${w.role}`).join();
  check(waits(beta) === "group:g-1 ada@example.com edit,note:n-1 u-gita view", `and what those he invited get once they accept (${waits(beta)})`);
  check(JSON.stringify(beta.sealed) === JSON.stringify(alpha.sealed) && !gamma.sealed.length, "and where alpha's sealed copies on the public site are, for beta to keep them up to date");
  const kept = JSON.parse(beta.meta.get("door_copy") || "{}");
  check(String(kept.key).startsWith("sealed:v1:") && kept.x === CONNECTION_KEY.x, "beta keeps the connection's key sealed");
  check(createSecrets(alpha.secret).open(kept.key, `door-key:${ACCT}`).why === "other", "with its own secret key, not alpha's");
  check(!beta.meta.get("door_copy")!.includes(CONNECTION_KEY.d) && ![beta.file, `${beta.file}-wal`].some((f) => fs.existsSync(f) && fs.readFileSync(f).includes(CONNECTION_KEY.d)), "nothing beta keeps has the connection's key in plain");
  const open = beta.copy.kept();
  check(open?.key.d === CONNECTION_KEY.d && open.outbox.length === 1 && open.outbox[0].to_acct === "acct-bob" && open.outbox[0].dedupe === "feed", "beta opens it to run the connection, with what waited to go out to bob");
  check(beta.presence === "presence-1" && gamma.presence === null, "beta says oscar's online with the key alpha does, and gamma, a spoke, isn't given one");
  check(sentTo(alpha, "gamma") === 0 && !gamma.people.byAcct("acct-bob") && !gamma.meta.get("door_copy"), "gamma, a spoke, gets nothing: no people, no key");
  check(beta.copy.about()?.key === true && beta.copy.about()?.from === ALPHA, "beta says it has a copy from alpha that holds the key");

  // ---------- an invite accepted on the relay's page: whichever machine heard first ----------
  const ada = "c".repeat(24);
  beta.people.putEmailInvite({ ...beta.people.emailInvite(ada)!, accepted: "2026-01-04T00:00:00.000Z" });
  alpha.people.putEmailInvite({ code: "d".repeat(24), email: "eve@example.com", relay_id: "r-2", at: "2026-01-03T00:00:00.000Z", expires: "2099-01-01T00:00:00.000Z", sent: 1, accepted: "2026-01-05T00:00:00.000Z" });
  alpha.copy.soon(0);
  check(await until(() => beta.people.emailInvite("d".repeat(24))?.accepted === "2026-01-05T00:00:00.000Z"), "one alpha knows was accepted is accepted on beta");
  check(!alpha.people.emailInvite(ada)?.accepted && beta.people.emailInvite(ada)?.accepted === "2026-01-04T00:00:00.000Z", "and one beta heard of first stays accepted there, though alpha's copy doesn't say so yet");

  // ---------- what changes on alpha changes on beta ----------
  const before = sentTo(alpha, "beta");
  alpha.copy.soon(0);
  await sleep(200);
  check(sentTo(alpha, "beta") === before, "nothing is sent again while nothing changed");
  commit(alpha, { t: "contact", user: ME, person: "u-bob", act: "remove" });
  commit(alpha, { t: "contact", user: ME, person: "u-carol", act: "yes" });
  remote(alpha, "u-dave", "acct-dave", "dave");
  commit(alpha, { t: "contact", user: ME, person: "u-dave", act: "ask", note: "hi dave" });
  alpha.people.dropComment("c-1");
  alpha.people.putContactSees({ user_id: "u-bob", kind: "thread", id: "p-1", at: "2026-01-03T00:00:00.000Z", way, done: 1 });
  alpha.people.dropContactSees({ user_id: "u-bob", kind: "thread", id: "p-2" });
  alpha.people.dropEmailInvite("c".repeat(24));
  alpha.people.putShareWaiting({ owner: ME, space: "note:n-1", who: "u-gita", role: "own", at: "2026-01-03T00:00:01.000Z" });
  alpha.people.setSpacePerson("task:k-1", "u-bob", "asked", "2026-01-03T00:00:00.000Z", "edit");
  alpha.people.setSpaceIn("u-bob", "group:g-2", "Regatta", "asked", "2026-01-03T00:00:00.000Z", "view");
  alpha.copy.soon(0);
  check(await until(() => !contactOn(beta, "u-bob") && contactOn(beta, "u-carol")?.at && contactOn(beta, "u-dave")?.ask === ME), "bob removed, carol a contact, oscar's ask of dave: beta has it as alpha does");
  check(!beta.people.comment("c-1") && !beta.people.emailInvite("c".repeat(24)), "and bob's comment and the invite, gone from alpha, are gone from beta");
  check(waits(beta) === "note:n-1 u-gita own", `with what waited for the invite, and another role is another there too (${waits(beta)})`);
  check(beta.people.spacePerson("task:k-1", "u-bob")?.role === "edit" && beta.people.spaceIn("u-bob", "group:g-2")?.role === "view", "an invite sent again with another role has that role on beta");
  check(!beta.people.contactSeesNew().length && beta.people.contactSees("u-bob").map((r) => r.id).join() === "me,p-1", "what oscar dealt with on alpha, of what bob sees, is dealt with on beta, and what bob no longer sees is gone");
  alpha.presence = "presence-2";
  alpha.copy.soon(0);
  check(await until(() => beta.presence === "presence-2"), "a new presence key, as one is made when a contact goes, reaches beta");
  const { sees: _, presence: __, ...older } = alpha.copy.make()!;
  check((beta.copy.take({ ...older, at: new Date(Date.now() + 1).toISOString() }, ALPHA) as Json).took && beta.people.contactSees("u-bob").length === 2 && beta.presence === "presence-2", "a copy from before that was kept leaves beta's as it is");

  // ---------- what's refused ----------
  const copy = alpha.copy.make()!;
  const old = { ...copy, at: "2020-01-01T00:00:00.000Z", contacts: [] };
  check((beta.copy.take(old, ALPHA) as Json).took === false && contactOn(beta, "u-carol")?.at, "an older copy from alpha changes nothing");
  check((beta.copy.take({ ...copy, acct: "acct-mallory" }, ALPHA) as Json).status === 400, "another account's isn't taken");
  check((beta.copy.take({ ...copy, key: { x: keyPair().x, d: CONNECTION_KEY.d } }, ALPHA) as Json).status === 400, "nor one whose key doesn't hold");
  beta.connection.home = GAMMA;
  const n = sentTo(alpha, "beta");
  alpha.people.setCard("u-carol", { name: "Carol C", bio: null, picture: null }, "2026-02-01T00:00:00.000Z");
  alpha.copy.soon(0);
  await until(() => sentTo(alpha, "beta") > n);
  check(beta.people.byAcct("acct-carol")?.name !== "Carol C", "a page that heard another machine runs the connection takes none from alpha");
  beta.connection.home = ALPHA;

  // ---------- someone beta knew already ----------
  remote(beta, "u-erin-beta", "acct-erin", "erin");
  remote(alpha, "u-erin", "acct-erin", "erin");
  commit(alpha, { t: "contact", user: "u-erin", person: ME, act: "ask" });
  alpha.copy.soon(0);
  check(await until(() => contactOn(beta, "u-erin-beta")?.ask === "u-erin-beta"), "erin, whom beta knew, keeps beta's id there, and her ask is hers");
  check(!beta.accounts.byId("u-erin") && beta.people.byAcct("acct-carol")?.name === "Carol C", "no second erin is made, and carol's card came too");
  beta.copy.sent();
  check(beta.copy.kept()?.outbox.length === 0, "once beta's connection sent what waited, a restart doesn't send it again");

  // ---------- the connection and its page opening a new door.db at once ----------
  const opens = (file: string, at: number) =>
    new Promise<string>((done) => {
      const code = `const { PageSide } = await import(${JSON.stringify(new URL("../plugin/shared/contacts-connection/db.ts", import.meta.url).href)}); while (Date.now() < ${at}); new PageSide(${JSON.stringify(file)}).close();`;
      execFile(process.execPath, ["--no-warnings", "--input-type=module", "-e", code], (e, _out, err) => done(e ? err.match(/Error: .*/)?.[0] || e.message : ""));
    });
  const locked: string[] = [];
  for (let i = 0; i < 5; i++) {
    const at = Date.now() + 1000;
    locked.push(...(await Promise.all([1, 2, 3].map(() => opens(path.join(BASE, `new-${i}.db`), at)))).filter(Boolean));
  }
  check(!locked.length, `a new door.db opens for its connection and its page at the same moment (${locked[0] || "never locked"})`);

  // ---------- the same connection on another machine ----------
  if (!irohModule()) console.log("SKIP  iroh isn't installed here (npm install): the connection moving isn't tried");
  else {
    const IROH_DIR = path.join(BASE, "iroh");
    fs.mkdirSync(IROH_DIR);
    const lines: string[] = [];
    const up = async (name: string, dir: string, acct: string) => {
      const proc = spawnConnection({ dir, account: acct, relay: relay.url, iroh: { mode: "local", dir: IROH_DIR }, log: (l) => lines.push(`${name}: ${l}`), extra: ["--retry-ms", "300"] })!;
      procs.push(proc);
      const side = await until(() => (fs.existsSync(path.join(dir, "door.db")) ? new PageSide(path.join(dir, "door.db")) : null));
      const key = await until(() => side.self("why") === "" && Number(side.self("pid")) === proc.child.pid && side.self("key"));
      if (!key) throw new Error(`${name}'s connection didn't start: ${lines.join("\n")}`);
      side.setConfig("certificate", relay.certifyConnection(acct, key).certificate);
      side.setConfig("handle", name);
      side.setConfig("card", JSON.stringify({ handle: name, name }));
      const sock = net.connect(side.self("socket")!);
      await new Promise((r) => sock.once("connect", r));
      return { proc, side, key, nudge: () => sock.write("outbox\n"), sock };
    };
    const homeDir = path.join(BASE, "alpha-home", "door");
    const bob = await up("bob", path.join(BASE, "bob", "door"), "acct-bob");
    const oscar = await up("oscar", homeDir, ACCT);
    bob.side.putPerson({ acct: ACCT, handle: "oscar", key: oscar.key, rel: ["contact"] });
    oscar.side.putPerson({ acct: "acct-bob", handle: "bob", key: bob.key, rel: ["contact"] });
    bob.side.send(ACCT, "hello", {});
    bob.nudge();
    check(await until(() => bob.side.inboxAfter(0).some((r) => r.kind === "card" && r.from_handle === "oscar")), "bob's connection reaches oscar's on alpha");
    // Alpha's connection stops; beta writes the key it kept into its own connection's folder, as
    // server/contacts-connection.ts does, and starts it.
    oscar.sock.destroy();
    await oscar.proc.stop();
    const betaDir = path.join(BASE, "beta-home", "door");
    fs.mkdirSync(betaDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(betaDir, "key.json"), fs.readFileSync(path.join(homeDir, "key.json")), { mode: 0o600 });
    const moved = await up("oscar", betaDir, ACCT);
    check(moved.key === oscar.key, "beta's connection starts with the key alpha's had");
    moved.side.putPerson({ acct: "acct-bob", handle: "bob", key: bob.key, rel: ["contact"] });
    bob.side.send(ACCT, "ask", { note: "still there?" });
    bob.nudge();
    const got = await until(() => moved.side.inboxAfter(0).find((r) => r.kind === "ask"));
    check(got?.from_acct === "acct-bob" && got.body.note === "still there?", "bob's connection, dialing the key it knew, reaches oscar's connection on beta");
    moved.sock.destroy();
    bob.sock.destroy();
  }
} catch (e) {
  check(false, `no error: ${e.stack}`);
} finally {
  await Promise.all(procs.map((p) => p.stop().catch(() => {})));
  await relay.close();
  fs.rmSync(BASE, { recursive: true, force: true });
}
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
