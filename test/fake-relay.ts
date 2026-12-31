// agentbook-relay, faked for agentbook's tests (../agentbook-relay, its PROTOCOL.md): a page's sign-in, a machine's
// `agentbook login` (the device flow and its certificate), and what a linked machine says to it after. It signs as
// the relay does, with an Ed25519 key it publishes, so the page and the machine check its tokens with the same code
// they use for the real one (plugin/shared/relay-verify.ts). What a person does in a browser on the relay (saying yes
// to a code, signing in) is a call here instead.
//
//   const relay = await fakeRelay();            on a port of its own, or on the one it's given
//   relay.url                                   its address
//   relay.person = { sub, acct, email, name }   who signs in at /login next, and whose account a code joins
//   relay.cancels = true                        the next sign-in says Cancel
//   relay.waiting()                             the code a machine is showing, as its person reads it
//   relay.approve(userCode) / relay.deny(userCode)
//   relay.machines(acct)                        an account's machines, as the relay has them
//   relay.stalls = n                            the next n calls to /machines… never get an answer (a relay that
//                                               woke as they came, and lost them)
//   relay.connectionOf(acct)                    an account's connection, as the relay has it (PROTOCOL.md, 10)
//   relay.certifyConnection(acct, key)          certifies a contacts connection with no machine signing for it (test/contacts-connection.ts)
//   relay.online(id)                            whether whoever gave this presence id is online (PROTOCOL.md, 12)
//   relay.presence = false                      a relay from before it knew who's online
//   relay.pings                                 each POST /presence it took: the machine's account and what it said
//   relay.approve(userCode, acct, email)        …and `acct` signed in with `email`, verified: invites for it are its
//   relay.invites()                             invites by email waiting (PROTOCOL.md, 13), with their addresses as sent
//   relay.acceptInvite(email, acct)             the invite to `email`, accepted on the relay's page by `acct`
//   relay.mails                                 each invite it emailed: to whom, and the inviter's name and handle
//   relay.invitesOn = false                     a relay from before invites by email
//   relay.madeOn = false                        one from before it told the inviter who accepted
//   relay.close()

import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { deviceProofInput, connectionProofInput, publicKeyOf, signingInput } from "../plugin/shared/relay-verify.ts";

export interface FakePerson {
  sub: string;
  acct: string;
  email?: string;
  name?: string;
  picture?: string;
}
interface Machine {
  id: string;
  account: string;
  name: string;
  platform: string;
  key: string;
  addresses: string[];
  linked: string;
  seen: string | null;
  revoked: string | null;
  only_here?: Record<string, number>;
}
interface Device {
  user_code: string;
  key: string;
  name: string;
  platform: string;
  page: string | null;
  state: "pending" | "approved" | "denied" | "claimed";
  machine: string | null;
  expires: number;
}

const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
const hash = (s: string) => crypto.createHash("sha256").update(s).digest("base64url");

export async function fakeRelay(port = 0) {
  const key = crypto.generateKeyPairSync("ed25519");
  const kid = "fake-1";
  const machines = new Map<string, Machine>();
  const devices = new Map<string, Device>(); // by the poll secret's hash
  const connections = new Map<string, { key: string; machine: string }>(); // account → its connection
  const online = new Map<string, number>(); // a presence key's hash → until when
  const emails = new Map<string, string>(); // account → the address it signed in with
  type Inv = { id: string; email: string; from: string; handle: string; code: string; to: string | null; accepted?: string; created: string; expires: string };
  const invites = new Map<string, Inv>();
  const relay = {
    url: "",
    presence: true,
    pings: [] as { account: string; key?: string; on?: boolean; ask?: string[] }[],
    online: (id: string) => (online.get(id) ?? 0) > Date.now(),
    person: { sub: "google:1001", acct: crypto.randomUUID(), email: "ada@example.com", name: "Ada Lovelace" } as FakePerson,
    // A page's sign-in: `cancels` to say Cancel there, or claims to change in the token.
    cancels: false,
    tamper: {} as Record<string, unknown>,
    // Every request it took, as "METHOD /path", for tests that count them.
    seen: [] as string[],
    stalls: 0,
    invitesOn: true,
    madeOn: true,
    mails: [] as { to: string; name: string | null; handle: string }[],
    invites: () => [...invites.values()],
    acceptInvite(email: string, acct: string) {
      const i = [...invites.values()].find((x) => x.email === email && !x.accepted && x.from !== acct);
      if (!i) throw new Error(`no invite to ${email} waiting`);
      i.to = acct;
      i.accepted = new Date().toISOString();
    },
    approve(userCode: string, acct = relay.person.acct, email?: string): string {
      if (email) {
        emails.set(acct, email.toLowerCase());
        for (const i of invites.values()) if (!i.to && i.email === email.toLowerCase() && i.from !== acct) i.to = acct;
      }
      const d = [...devices.values()].find((x) => x.user_code === userCode);
      if (!d || d.state !== "pending") throw new Error(`no code ${userCode} waiting`);
      const same = [...machines.values()].find((m) => m.key === d.key);
      if (same && (same.account !== acct || same.revoked)) throw new Error("that key is another account's, or unlinked");
      const id = same?.id ?? crypto.randomUUID();
      if (!same) machines.set(id, { id, account: acct, name: d.name, platform: d.platform, key: d.key, addresses: [], linked: new Date().toISOString(), seen: null, revoked: null });
      d.state = "approved";
      d.machine = id;
      return id;
    },
    deny(userCode: string) {
      const d = [...devices.values()].find((x) => x.user_code === userCode);
      if (d) d.state = "denied";
    },
    // An account's username on the relay, in its machines' certificates and its sign-in tokens from now on.
    usernames: {} as Record<string, string>,
    machines: (acct: string) => [...machines.values()].filter((m) => m.account === acct),
    // A contacts connection certified as a machine of `acct`'s would have it (POST /doors), for tests of contacts
    // connections alone (test/contacts-connection.ts).
    certifyConnection(acct: string, key: string) {
      connections.set(acct, { key, machine: "test" });
      return certifyConnection(acct);
    },
    connectionOf: (acct: string) => connections.get(acct) ?? null,
    unlink(id: string) {
      const m = machines.get(id);
      if (m && !m.revoked) m.revoked = new Date().toISOString();
    },
    // A code's ten minutes, over now.
    expire: (userCode: string) => {
      const d = [...devices.values()].find((x) => x.user_code === userCode);
      if (d) d.expires = 0;
    },
    // The code a machine is showing now (the newest pending), as a person would read it off their terminal.
    waiting: () => [...devices.values()].filter((d) => d.state === "pending").at(-1)?.user_code ?? null,
    close: () =>
      new Promise<void>((r) => {
        for (const res of held) res.destroy();
        server.close(() => r());
      }),
  };

  const sign = (claims: object, typ: string) => {
    const signed = `${b64({ alg: "EdDSA", typ, kid })}.${b64(claims)}`;
    return `${signed}.${crypto.sign(null, Buffer.from(signed), key.privateKey).toString("base64url")}`;
  };
  const named = (acct: string) => (relay.usernames[acct] ? { username: relay.usernames[acct] } : {});
  const certify = (m: Machine) => {
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + 7 * 86400;
    return {
      account: m.account,
      machine: m.id,
      name: m.name,
      certificate: sign({ iss: relay.url, sub: m.id, acct: m.account, ...named(m.account), key: m.key, name: m.name, iat, exp }, "agentbook-machine+jwt"),
      expires_at: new Date(exp * 1000).toISOString(),
      machines: relay.machines(m.account).map(({ only_here, ...rest }) => rest),
    };
  };

  const certifyConnection = (acct: string) => {
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + 7 * 86400;
    const key = connections.get(acct)!.key;
    return { key, certificate: sign({ iss: relay.url, sub: acct, acct, key, iat, exp }, "agentbook-door+jwt"), expires_at: new Date(exp * 1000).toISOString() };
  };

  const held = new Set<http.ServerResponse>();
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url || "/", relay.url);
    relay.seen.push(`${req.method} ${u.pathname}`);
    if (u.pathname.startsWith("/machines") && relay.stalls > 0) {
      relay.stalls--;
      held.add(res);
      return;
    }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const text = Buffer.concat(chunks).toString();
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    let body: Record<string, unknown> = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {}

    if (u.pathname === "/.well-known/jwks.json") {
      const { x } = key.publicKey.export({ format: "jwk" });
      return json(200, { keys: [{ kty: "OKP", crv: "Ed25519", x, kid, alg: "EdDSA", use: "sig" }] });
    }
    if (u.pathname === "/login") {
      const origin = u.searchParams.get("origin")!;
      const back = new URL("/api/auth/relay/done", origin);
      back.searchParams.set("state", u.searchParams.get("state")!);
      if (relay.cancels) back.searchParams.set("error", "access_denied");
      else {
        const iat = Math.floor(Date.now() / 1000);
        const claims = { iss: relay.url, aud: origin, nonce: u.searchParams.get("nonce"), iat, exp: iat + 300, jti: crypto.randomUUID(), provider: "google", email_verified: true, ...named(relay.person.acct), ...relay.person, ...relay.tamper };
        back.searchParams.set("token", sign(claims, "JWT"));
      }
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }
    if (req.method === "POST" && u.pathname === "/device") {
      if (typeof body.key !== "string" || !publicKeyOf(body.key) || typeof body.name !== "string") return json(400, { error: "invalid_request" });
      const deviceCode = crypto.randomBytes(32).toString("base64url");
      const userCode = Array.from(crypto.randomBytes(8), (b, i) => (i === 4 ? "-" : "") + "BCDFGHJKLMNPQRSTVWXZ"[b % 20]).join("");
      devices.set(hash(deviceCode), { user_code: userCode, key: body.key, name: body.name, platform: String(body.platform ?? "unknown"), page: (body.page as string) ?? null, state: "pending", machine: null, expires: Date.now() + 600e3 });
      return json(200, { device_code: deviceCode, user_code: userCode, verification_uri: `${relay.url}/link`, verification_uri_complete: `${relay.url}/link?code=${userCode}`, expires_in: 600, interval: 1 });
    }
    if (req.method === "POST" && u.pathname === "/device/token") {
      const d = devices.get(hash(String(body.device_code)));
      const k = d ? publicKeyOf(d.key) : null;
      if (!d || !k || !crypto.verify(null, deviceProofInput(String(body.device_code)), k, Buffer.from(String(body.sig), "base64url"))) return json(400, { error: "invalid_grant" });
      if (d.state === "denied") return json(400, { error: "access_denied" });
      if (d.state === "claimed") return json(400, { error: "invalid_grant" });
      if (d.state === "approved") {
        d.state = "claimed";
        return json(200, certify(machines.get(d.machine!)!));
      }
      if (d.expires < Date.now()) return json(400, { error: "expired_token" });
      return json(400, { error: "authorization_pending" });
    }
    // What a linked machine signs.
    const auth = /^Agentbook\s+(.+)$/i.exec(String(req.headers.authorization || ""));
    if (auth) {
      const said = Object.fromEntries([...auth[1].matchAll(/(\w+)=([^,\s]+)/g)].map((m) => [m[1], m[2]]));
      const m = machines.get(said.machine);
      const k = m ? publicKeyOf(m.key) : null;
      if (!m || !k || !crypto.verify(null, signingInput(req.method!, u.pathname + u.search, Number(said.at), text), k, Buffer.from(String(said.sig), "base64url"))) return json(401, { error: "unauthorized" });
      if (m.revoked) return json(403, { error: "unlinked", revoked: m.revoked });
      m.seen = new Date().toISOString();
      if (req.method === "POST" && u.pathname === "/machines/renew") return json(200, certify(m));
      if (req.method === "GET" && u.pathname === "/machines") return json(200, { machines: relay.machines(m.account) });
      if (req.method === "POST" && u.pathname === "/machines/report") {
        Object.assign(m, body);
        res.writeHead(204);
        return res.end();
      }
      if (u.pathname === "/doors" && req.method === "GET") return json(200, { door: connections.has(m.account) ? { key: connections.get(m.account)!.key, machine: connections.get(m.account)!.machine, certified: new Date().toISOString() } : null });
      if (u.pathname === "/doors" && req.method === "POST") {
        const key = String(body.key ?? "");
        const k = publicKeyOf(key);
        if (!k || !crypto.verify(null, connectionProofInput(m.account, key), k, Buffer.from(String(body.proof ?? ""), "base64url"))) return json(400, { error: "invalid_grant" });
        if ([...connections].some(([a, d]) => d.key === key && a !== m.account) || [...machines.values()].some((x) => x.key === key)) return json(409, { error: "taken" });
        connections.set(m.account, { key, machine: m.id });
        return json(200, certifyConnection(m.account));
      }
      if (u.pathname === "/doors" && req.method === "DELETE") {
        connections.delete(m.account);
        res.writeHead(204);
        return res.end();
      }
      if (req.method === "POST" && u.pathname === "/presence" && relay.presence) {
        const { key, on, ask = [] } = body as { key?: string; on?: boolean; ask?: string[] };
        const shape = /^[A-Za-z0-9_-]{43}$/;
        if (text.length > 4096 || (key === undefined ? on !== undefined : !shape.test(key) || typeof on !== "boolean") || ask.length > 80 || !ask.every((x) => shape.test(x))) return json(400, { error: "invalid_request" });
        relay.pings.push({ account: m.account, key, on, ask });
        if (key && on) online.set(hash(key), Date.now() + 150e3);
        else if (key) online.delete(hash(key));
        return json(200, { online: ask.filter(relay.online) });
      }
      if (u.pathname === "/invites" && relay.invitesOn) {
        if (req.method === "POST") {
          const email = String(body.email ?? "").trim().toLowerCase();
          if (!/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(email) || !/^[a-z0-9][a-z0-9_-]{1,29}$/.test(String(body.handle)) || !/^[A-Za-z0-9_-]{22,64}$/.test(String(body.code))) return json(400, { error: "invalid_request" });
          if (!connections.has(m.account)) return json(409, { error: "no_door" });
          const expires = new Date(Date.now() + 30 * 86400e3).toISOString();
          const to = [...emails].find(([, e]) => e === email)?.[0] ?? null;
          if (to === m.account) return json(200, { id: crypto.randomUUID(), expires_at: expires, sent: true });
          for (const [id, i] of invites) if (i.from === m.account && i.email === email) invites.delete(id);
          const id = crypto.randomUUID();
          invites.set(id, { id, email, from: m.account, handle: String(body.handle), code: String(body.code), to, created: new Date().toISOString(), expires });
          relay.mails.push({ to: email, name: typeof body.name === "string" ? body.name : null, handle: String(body.handle) });
          return json(200, { id, expires_at: expires, sent: true });
        }
        if (req.method === "GET") return json(200, { invites: [...invites.values()].filter((i) => i.to === m.account && connections.has(i.from)).map((i) => ({ id: i.id, from: i.from, key: connections.get(i.from)!.key, handle: i.handle, code: i.code, accepted: !!i.accepted, created: i.created, expires: i.expires })) });
      }
      if (req.method === "GET" && u.pathname === "/invites/made" && relay.invitesOn && relay.madeOn) return json(200, { invites: [...invites.values()].filter((i) => i.from === m.account && i.accepted).map((i) => ({ id: i.id, accepted: i.accepted })) });
      const inv = /^\/invites\/([^/]+)$/.exec(u.pathname);
      if (req.method === "DELETE" && inv && relay.invitesOn) {
        const i = invites.get(inv[1]);
        if (!i || (i.from !== m.account && i.to !== m.account)) return json(404, { error: "not_found" });
        invites.delete(i.id);
        res.writeHead(204);
        return res.end();
      }
      const one = /^\/machines\/([^/]+)$/.exec(u.pathname);
      if (req.method === "DELETE" && one) {
        const target = machines.get(one[1]);
        if (!target || target.account !== m.account) return json(404, { error: "not_found" });
        relay.unlink(target.id);
        return json(200, { id: target.id, revoked: target.revoked });
      }
    }
    json(404, { error: "not_found" });
  });
  server.listen(port, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  relay.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return relay;
}
