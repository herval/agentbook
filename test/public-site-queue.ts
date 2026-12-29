#!/usr/bin/env node
// What takes a copy back from the public site is never held up (server/public-site.ts, alone, with a site that takes
// anything): a page the site keeps failing on doesn't keep another's link from being turned off; and someone taken off
// while the contacts connection isn't up yet loses their copy once it is. The rest is in public-site.ts.
// Run: node test/public-site-queue.ts

import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "../plugin/shared/storage/sqlite.ts";
import type { MachineLogin } from "../plugin/shared/machine-login.ts";
import { SiteTables } from "../server/storage/public-site.ts";

process.env.AGENTBOOK_PUBLIC_SITE_RETRY_MS = "60";
const { createPublicSite } = await import("../server/public-site.ts");

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const until = async (f: () => unknown, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (f()) return true;
  return false;
};

const asked: string[] = [];
let failing = "";
const server = http.createServer((req, res) => {
  asked.push(`${req.method} ${req.url}`);
  req.resume().on("end", () => {
    const [, id, rev] = /^\/v1\/copies\/([^/]+)(?:\/(\d+))?/.exec(req.url!) || [];
    if (id && id === failing) return void res.writeHead(500).end("{}");
    if (req.method === "DELETE" || rev) return void res.writeHead(204).end();
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(id ? { id, rev: 1, url: "u", page: null, listed: false } : { open: true, start: "s", limits: {}, used: { copies: 1 }, profile: null }));
  });
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));

const db = new DatabaseSync(":memory:");
for (const s of SiteTables.schema) db.exec(s);
const tables = new SiteTables(db);
const { x, d } = crypto.generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" }) as { x: string; d: string };
const kept = new Map<string, Buffer>();
const settings = new Map<string, string>();
const gone: string[] = [];
let readers: string[] | "later" | null = ["bob"];
const site = createPublicSite({
  site: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  tables,
  files: { write: (n, b) => void kept.set(n, b), read: (n) => kept.get(n)!, exists: (n) => kept.has(n), remove: (n) => void kept.delete(n), list: () => [...kept.keys()] },
  login: () => ({ machine: "m", certificate: "c", key: { x, d } }) as MachineLogin,
  renew: async () => {},
  meta: { get: (k) => settings.get(k) ?? null, set: (k, v) => void settings.set(k, v) },
  log: () => {},
  keep: (_item, key) => key,
  open: (_item, key) => key,
  readers: () => readers,
  about: () => ({ kind: "page", by: "Alice" }),
  madeOf: () => "one",
  seal: async () => ({ html: "<p>Dough</p>", title: "Dough", open: "o" }),
  picture: () => null,
  up: () => {},
  gone: (item) => void gone.push(item),
  sealed: () => {},
});

// ---------- one that keeps failing, and another's link turned off ----------
failing = "AAAAAAAAAAAAAAAAAAAAAA";
site.publish("page:broken", "<p>1</p>", { v: 1, title: "Broken", kind: "page", listed: false, open: "o", names: 0 }, { id: failing, rev: 0 });
check(await until(() => asked.filter((a) => a.includes(failing)).length >= 2), "a page the site fails on is tried again");
site.drop("page:tide", "BBBBBBBBBBBBBBBBBBBBBB");
check(await until(() => gone.includes("page:tide")), "and another's link is turned off all the same");
failing = "";
check(await until(() => !site.jobs("page:broken").length), "the first goes once the site takes it");

// ---------- someone taken off before the contacts connection is up ----------
site.reseal("page:dough", true);
check(await until(() => tables.sealed("page:dough")?.up), "a sealed copy is up for bob");
const { id } = tables.sealed("page:dough")!;
readers = "later";
site.reseal("page:dough", true);
await new Promise((r) => setTimeout(r, 300));
check(tables.jobs("page:dough").length === 1 && !asked.includes(`DELETE /v1/copies/${id}`), "with who's on it not known yet, it waits");
readers = [];
check(await until(() => asked.includes(`DELETE /v1/copies/${id}`) && !tables.sealed("page:dough")), "and once it is, bob's copy is deleted");
readers = null;
site.reseal("page:elsewhere", true);
check(await until(() => !tables.jobs("page:elsewhere").length), "on a machine that isn't the one to say, nothing waits");

site.stop();
server.closeAllConnections();
server.close();
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
