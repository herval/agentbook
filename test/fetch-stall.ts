#!/usr/bin/env node
// A call fetch makes on a kept-alive connection goes out at once: on the undici that held each such call 0.5 to 3 s
// on an idle process (Node 26.7's, plugin/shared/fetch-stall.ts), and on any other.
// Run: node test/fetch-stall.ts

import { FETCH_STALLS } from "../plugin/shared/fetch-stall.ts";
import http from "node:http";
import type { AddressInfo } from "node:net";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const server = http.createServer(async (req, res) => {
  for await (const _ of req);
  res.writeHead(200, { "content-type": "application/json" });
  res.end("{}");
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

// The first call opens the connection; the rest reuse it, after the gaps that stalled longest (0 s: 0.5 s, 1 s: 2 s).
const times: number[] = [];
for (const gap of [0, 0, 50, 0, 1000]) {
  await sleep(gap);
  const t0 = performance.now();
  await (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).text();
  times.push(Math.round(performance.now() - t0));
}
const how = `undici ${process.versions.undici}${FETCH_STALLS ? ", which stalls without plugin/shared/fetch-stall.ts" : ""}`;
check(Math.max(...times.slice(1)) < 250, `calls on a kept-alive connection go out at once (${times.slice(1).join(", ")} ms; ${how})`);

server.close();
process.exit(failures ? 1 : 0);
