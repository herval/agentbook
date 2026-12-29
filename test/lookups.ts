#!/usr/bin/env node
// The rows a page's view asks for thousands of times (a machine by its name, a person by their id: PeerTables,
// AccountTables) are read once in each run of the code (plugin/shared/storage/sqlite.ts, Reads), and never old after it:
// a write here shows at once, one rolled back doesn't, and another process's shows in the next run. What's handed out is
// the asker's own copy.
// Run: node test/lookups.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Storage } from "../plugin/shared/storage.ts";
import { PeerTables } from "../plugin/shared/storage/peers.ts";
import { AccountTables } from "../server/storage/accounts.ts";
import { sql } from "./harness-sql.ts";

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-lookups-"));
const storage = Storage.open(dir);
const peers = () => storage.use(PeerTables); // a new one at each ask, as the server's code does
const people = storage.use(AccountTables);
const elsewhere = sql(storage.file); // another process's connection
const next = () => new Promise((r) => setImmediate(r));

// ---------- the machines linked to this one ----------
check(peers().get("beta") === null && peers().byMachine("m-beta") === null, "a machine that isn't linked isn't there");
peers().put({ name: "beta", machine: "m-beta", key: "k-beta", site: "https://beta.example" });
check(peers().get("beta")?.machine === "m-beta" && peers().byMachine("m-beta")?.name === "beta" && peers().byKey("k-beta")?.name === "beta", "linked: found at once by its name, its id and its key, though it was just asked for and wasn't there");
peers().put({ name: "beta-2", machine: "m-beta", key: "k-beta" });
check(peers().get("beta") === null && peers().byMachine("m-beta")?.name === "beta-2", "renamed: only its new name finds it, at once");
peers().get("beta-2").machine = "m-other";
check(peers().get("beta-2")?.machine === "m-beta", "changing the row one asker got changes nobody else's");
try {
  storage.transaction(() => {
    peers().put({ name: "gamma", machine: "m-gamma", key: "k-gamma" });
    check(peers().get("gamma")?.machine === "m-gamma", "one linked in a transaction is there within it");
    throw new Error("rolled back");
  });
} catch {}
check(peers().get("gamma") === null, "and gone at once when that rolls back");
peers().get("beta-2");
elsewhere.prepare("update peers set site = 'https://new.example' where name = 'beta-2'").run();
await next();
check(peers().get("beta-2")?.site === "https://new.example", "what another process wrote shows in the next run of the code");
check(peers().remove("beta-2") && peers().byMachine("m-beta") === null && peers().byKey("k-beta") === null, "unlinked: gone at once, however it's looked up");

// ---------- people and their machines ----------
const at = new Date().toISOString();
check(people.userById("u1") === null, "someone who isn't here isn't there");
people.insertUser({ id: "u1", username: "oscar", password: "x", created: at });
check(people.userById("u1")?.username === "oscar" && people.userByUsername("oscar")?.id === "u1", "signed up: found at once by id and by username");
people.setDisplayName("u1", "Oscar");
check(people.userById("u1")?.display_name === "Oscar" && people.userByUsername("oscar")?.display_name === "Oscar", "a new name shows at once, both ways");
elsewhere.prepare("insert into devices (id, user_id, name, token_hash, created) values ('d1', 'u1', 'alpha', 'h', ?)").run(at);
await next();
check(people.deviceById("d1")?.revoked === 0 && people.deviceById("d1")?.username === "oscar", "a machine by its id, with whose it is");
people.revokeDevice("d1");
check(people.deviceById("d1")?.revoked === 1, "revoked: it says so at once");
storage.use(AccountTables).disableUser("u1", at);
check(!!people.userById("u1")?.disabled, "and so does an account another part of the server just turned off");

elsewhere.close();
storage.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
