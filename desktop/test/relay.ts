#!/usr/bin/env node
// The service that signs people in to agentbook, faked (test/fake-relay.ts), for trying the app (try.ts) with nobody's
// account: on the port it's given, in the Linux that agentbook runs in. Its next port takes what a person does in a
// browser: /approve?code=ABCD-EFGH.

import http from "node:http";
import { fakeRelay } from "../../test/fake-relay.ts";

const port = Number(process.argv[2]);
const relay = await fakeRelay(port);
relay.person = { sub: "google:1001", acct: "0193a000-0000-7000-8000-00000000ada0", email: "robin@example.com", name: "Robin Reyes" };
http
  .createServer((req, res) => {
    const u = new URL(req.url || "/", "http://x");
    try {
      if (u.pathname === "/approve") relay.approve(String(u.searchParams.get("code")));
      res.end("ok");
    } catch (e) {
      res.writeHead(409).end((e as Error).message);
    }
  })
  .listen(port + 1, "127.0.0.1", () => console.log(`relay on ${relay.url}`));
