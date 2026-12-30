// share.useagentbook.com for tests: agentbook-share as its PROTOCOL.md describes it, for one test, on this machine. It
// takes only what a machine of the test's relay signed (../plugin/shared/relay-verify.ts), and keeps what it's sent in
// memory.
//
//   const site = await fakeSite();              AGENTBOOK_PUBLIC_SITE=<site.url>
//   site.relay = relay.url                      whose machines it takes
//   site.open = true                            whether accounts may put copies there (no at first)
//   site.profiles[acct] = { name, username }    someone's profile, made
//   site.away = true                            it answers nothing
//   site.copies                                 what's there, by id: { acct, rev, sealed, bytes, meta, state, … }
//   site.asked                                  each request it took: "PUT /v1/copies/…", who asked and when
//   site.refuse = (method, path) => answer      a refusal of the test's own: { status, body }, or null

import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { bodyHash, isCopyId, siteSigningInput } from "../plugin/shared/public-site.ts";
import type { PublicMeta, SealedMeta } from "../plugin/shared/public-site.ts";
import { createVerifier } from "../plugin/shared/relay-verify.ts";

// What a PUT says of either sort.
type Meta = Omit<Partial<PublicMeta> & Partial<SealedMeta>, "sealed"> & { rev: number; sha256: string; sealed: boolean; kind: string };
export interface KeptCopy {
  id: string;
  acct: string;
  rev: number;
  bytes: Buffer;
  meta: Meta;
  listed: boolean;
  state: "up" | "down";
  page: string | null;
  picture: Buffer | null;
  at: string;
}
const LIMITS = { copy: 75 * 1024 * 1024, bytes: 500 * 1024 * 1024, copies: 200, day: 20 };

export async function fakeSite() {
  const sent = new Map<string, Buffer>(); // the bytes of each rev, "<id>/<rev>"
  const pictures = new Map<string, Buffer>();
  const gone = new Set<string>();
  let verifier: ReturnType<typeof createVerifier> | null = null;
  const site = {
    url: "",
    relay: "",
    open: false,
    readers: "accounts" as "accounts" | "everyone",
    away: false,
    limits: { ...LIMITS },
    profiles: {} as Record<string, { name: string; username: string }>,
    copies: new Map<string, KeptCopy>(),
    asked: [] as { what: string; acct: string; at: number; bytes: number }[],
    refused: [] as string[],
    refuse: (_method: string, _path: string): { status: number; body: object } | null => null,
    // What an account has there: its public copies, or its sealed ones.
    of: (acct: string, sealed = false) => [...site.copies.values()].filter((c) => c.acct === acct && c.meta.sealed === sealed),
    puts: () => site.asked.filter((a) => /^PUT /.test(a.what)),
    // Its owner deletes one there.
    remove(id: string) {
      site.copies.delete(id);
      gone.add(id);
    },
    close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))),
  };
  const words = (title: string) => title.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  const said = (c: KeptCopy) => ({ id: c.id, rev: c.rev, sealed: c.meta.sealed, kind: c.meta.kind, title: c.meta.sealed ? null : c.meta.title, version: c.meta.sealed ? null : (c.meta.version ?? null), listed: c.listed, state: c.state, url: `${site.url}/s/${c.id}`, page: c.page, bytes: c.bytes.length, at: c.at });

  const server = http.createServer(async (req, res) => {
    if (site.away) return void req.socket.destroy();
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const u = new URL(req.url!, site.url);
    const method = req.method!;
    const json = (status: number, v: object) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));
    const none = () => void res.writeHead(204).end();
    const no = (status: number, error: string, more: object = {}) => {
      site.refused.push(`${method} ${u.pathname}: ${status} ${error}`);
      json(status, { error, says: error, ...more });
    };
    if (u.pathname === "/start") return void res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Your profile</title><p id="name">${u.searchParams.get("username") || ""}</p>`);

    /* ---------- who asks ---------- */
    verifier ??= createVerifier({ relay: site.relay });
    const a = /^Agentbook machine=([^,]+), at=(\d+), sha256=([A-Za-z0-9_-]{43}), sig=([A-Za-z0-9_-]{86})$/.exec(String(req.headers.authorization || ""));
    if (!a) return no(401, "unauthorized");
    const [, machine, at, sha256, sig] = a;
    let who: Awaited<ReturnType<typeof verifier.verifyMachine>>;
    try {
      who = await verifier.verifyMachine(String(req.headers["agentbook-certificate"] || ""));
    } catch {
      return no(401, "unauthorized");
    }
    const now = Math.floor(Date.now() / 1000);
    if (who.sub !== machine) return no(401, "unauthorized");
    if (now - who.iat > 26 * 3600) return no(401, "old_certificate");
    if (Math.abs(now - Number(at)) > 300) return no(401, "stale", { now });
    const key = crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: who.key }, format: "jwk" });
    if (!crypto.verify(null, siteSigningInput(String(req.headers.host), method, u.pathname + u.search, Number(at), sha256), key, Buffer.from(sig, "base64url"))) return no(401, "unauthorized");
    if (bodyHash(body) !== sha256) return no(422, "mismatch");
    const { acct } = who;
    site.asked.push({ what: `${method} ${u.pathname}`, acct, at: Date.now(), bytes: body.length });
    const own = site.refuse(method, u.pathname);
    if (own) return json(own.status, own.body);

    /* ---------- what it asks ---------- */
    const profile = site.profiles[acct];
    const mine = [...site.copies.values()].filter((c) => c.acct === acct);
    if (method === "GET" && u.pathname === "/v1/me")
      return json(200, { username: profile?.username ?? who.username ?? null, profile: profile ? { name: profile.name, url: `${site.url}/u/${profile.username}` } : null, open: site.open, readers: site.readers, used: { bytes: mine.reduce((n, c) => n + c.bytes.length, 0), copies: mine.length }, limits: site.limits, start: `${site.url}/start` });
    if (method === "GET" && u.pathname === "/v1/copies") return json(200, { copies: mine.map(said) });
    const m = /^\/v1\/copies\/([^/]+)(?:\/(\d+|bytes)(\/picture)?)?$/.exec(u.pathname);
    if (!m || !isCopyId(m[1])) return no(400, "bad_request");
    const [, id, rev, picture] = m;
    const c = site.copies.get(id);
    if (method === "GET" && rev === "bytes") {
      const on = c && c.meta.sealed && (c.acct === acct || c.meta.readers.some((r) => "acct" in r && r.acct === acct));
      if (!on) return no(404, "none");
      return void res.writeHead(200, { "content-type": "application/octet-stream", "agentbook-rev": String(c.rev) }).end(c.bytes);
    }
    if (method === "DELETE" && !rev) {
      if (c && c.acct !== acct) return no(404, "none");
      if (c) site.remove(id);
      return none();
    }
    if (method !== "PUT") return no(400, "bad_request");
    if (!site.open) return no(403, "not_open");
    if (gone.has(id)) return no(410, "gone");
    if (c && c.acct !== acct) return no(404, "none");
    if (rev) {
      const n = Number(rev);
      if (picture) return pictures.set(`${id}/${n}`, body), none();
      if (c && n <= c.rev) return no(409, "older", { rev: c.rev });
      if (body.length > site.limits.copy) return no(413, "too_big", { limit: site.limits.copy });
      return sent.set(`${id}/${n}`, body), none();
    }
    const meta = JSON.parse(body.toString("utf8")) as Meta;
    const extra = Object.keys(meta).filter((k) => !(meta.sealed ? ["rev", "sha256", "sealed", "kind", "by", "readers"] : ["rev", "sha256", "sealed", "kind", "title", "version", "listed", "open"]).includes(k));
    if (extra.length) return no(400, "bad_request", { says: `no ${extra.join()}` });
    if (!meta.sealed && !profile) return no(403, "no_profile");
    if (c && c.meta.sealed !== meta.sealed) return no(400, "bad_request");
    if (c && meta.rev < c.rev) return no(409, "older", { rev: c.rev });
    const bytes = c?.rev === meta.rev ? c.bytes : sent.get(`${id}/${meta.rev}`);
    if (!bytes) return no(409, "need", { rev: c?.rev ?? null });
    if (bodyHash(bytes) !== meta.sha256) return no(422, "mismatch");
    const listed = meta.sealed ? false : (meta.listed ?? c?.listed ?? false);
    const page = c?.page ?? (listed && !meta.sealed ? `${site.url}/u/${profile.username}/${words(meta.title)}-${crypto.randomBytes(5).toString("hex").slice(0, 9)}` : null);
    const kept: KeptCopy = { id, acct, rev: meta.rev, bytes, meta, listed, state: c?.state ?? "up", page, picture: pictures.get(`${id}/${meta.rev}`) ?? null, at: new Date().toISOString() };
    site.copies.set(id, kept);
    json(200, said(kept));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  site.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return site;
}
export type FakeSite = Awaited<ReturnType<typeof fakeSite>>;
