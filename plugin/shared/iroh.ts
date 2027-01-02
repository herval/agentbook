// Your machines over iroh: one iroh endpoint per machine, made with the key `agentbook login`
// made for it, so the relay's list of the account's machines, which has each one's key, is also how to dial it. What
// one page asks of another (/api/cli/...) is an HTTP exchange over a QUIC stream of its own, on the one connection kept
// to that machine, and the page's own HTTP server answers it, as it answers one over TCP. The connection is encrypted
// between the two machines' keys, direct when they can reach each other and through an iroh relay when not; a relay
// sees which key talks to which, never what they say.
//
// The page starts it (server/mesh.ts), once its machine is on an account; its daemon sends its threads over it
// (plugin/cli/main.ts). One for the whole process, whichever copy of this file each loaded.
//
// The package is native (@number0/iroh, from npm install) and loaded only here, as it's needed: a checkout that hasn't
// installed it, agentbook-cli's own release (no node_modules, and no page), or a machine it isn't built for (an Intel
// Mac) has no iroh, and links to none of your other machines.
//
// AGENTBOOK_IROH: "0" for none. "local" for tests: endpoints on 127.0.0.1 with no relay, each one's address in a file
// in AGENTBOOK_IROH_DIR, named by its key. Otherwise through the iroh relay at the address of the sign-in relay the
// machine logged in through (agentbook-relay runs n0's iroh-relay beside it), which is every machine of the account's
// too, since nothing says which relay a machine is on. AGENTBOOK_IROH_RELAY names another, for all of them.

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Duplex, Readable } from "node:stream";
import type { BiStream, Connection, Endpoint } from "@number0/iroh";

import { onWake, type Clocks } from "./slept.ts";

type Iroh = typeof import("@number0/iroh");
const IROH_PACKAGE: string = "@number0/iroh";

export const ALPN = "agentbook/1";
// n0's public relay, for development use only: to try iroh without agentbook-relay's (test/mesh.ts, AGENTBOOK_IROH=relay).
export const N0_IROH_RELAY = "https://use1-1.relay.n0.iroh.link./";
// The host a request over iroh says it's for: the connection says which machine it's to.
export const IROH_HOST = "agentbook.iroh";
// What goes in and out of a stream at a time: the package copies bytes into a plain array and back (iroh-ffi #276).
const CHUNK = 64 * 1024;
// How long a dial waits for the machine before it says it can't reach it (iroh gives up at 30 s).
const DIAL_MS = Number(process.env.AGENTBOOK_IROH_DIAL_MS || 10e3);
// A read on a stream can't be called off (iroh-ffi #294, #309): a call that went unanswered leaves one waiting. After
// this many on one connection, it's closed (which ends them) and the next call dials again.
const UNANSWERED_MAX = 3;
// How often an endpoint is looked at, in case it stopped with nothing else saying so (makeIroh).
const WATCH_MS = 10e3;
// How long an endpoint being replaced has to close.
const CLOSE_MS = 1e3;

export type IrohHow = { mode: "off" } | { mode: "local"; dir: string } | { mode: "relay"; relay: string };
// `relay`: the sign-in relay this machine logged in through, whose address is its iroh relay's too.
export function irohHow(relay: string): IrohHow {
  const v = String(process.env.AGENTBOOK_IROH ?? "").trim();
  if (v === "0" || v === "off") return { mode: "off" };
  if (v === "local") return { mode: "local", dir: process.env.AGENTBOOK_IROH_DIR || path.join(os.tmpdir(), "agentbook-iroh") };
  return { mode: "relay", relay: process.env.AGENTBOOK_IROH_RELAY || relay };
}

// What a call over iroh takes: fetch's, for what the page and the daemon send.
export interface IrohInit {
  method?: string;
  headers?: Record<string, string>;
  // A stream (a file read a piece at a time) goes as it's read.
  body?: string | Uint8Array | AsyncIterable<Uint8Array>;
  duplex?: "half";
  signal?: AbortSignal;
  // Answer as soon as the answer begins, its body to be read as it comes (a file of gigabytes), not once it's all here.
  stream?: boolean;
}
// A stream from another machine, as the page's HTTP server gets it: `irohKey` is that machine's key, as the
// connection proved it.
export type IrohSocket = Duplex & { irohKey: string; remoteAddress: string };

export interface IrohNode {
  // This machine's key (base64url, as the relay keeps keys).
  key: string;
  // Where it meets other machines: "through <relay>", or "on 127.0.0.1" (tests).
  where: string;
  // An HTTP call to the machine with key `key`, over a stream of the connection to it: as fetch, from `url`'s path.
  fetch(key: string, url: string, init?: IrohInit): Promise<Response>;
  // Whether there's a connection to that machine now.
  connected(key: string): boolean;
  // How the connection to that machine goes now: "direct", or "relay" (through the iroh relay, which can't read it);
  // null with none.
  path(key: string): "direct" | "relay" | null;
  // Closes the connection to that machine, if there is one (it was unlinked).
  drop(key: string): void;
  close(): Promise<void>;
}

interface Held {
  node: IrohNode | null;
  starting: Promise<IrohNode | null> | null;
  // Why there's none: iroh isn't installed, or wouldn't start.
  why: string | null;
  // The page's HTTP server takes each stream another machine opens (server/main.ts).
  serve: ((s: IrohSocket) => void) | null;
}
const held: Held = ((globalThis as { [k: symbol]: Held })[Symbol.for("agentbook.iroh")] ??= { node: null, starting: null, why: null, serve: null });

export const irohNode = (): IrohNode | null => held.node;
// Why this machine has no endpoint, when it should (iroh isn't installed here), or null.
export const irohWhy = (): string | null => held.why;
// The page takes the streams other machines open, as connections to its HTTP server.
export function irohServe(serve: (s: IrohSocket) => void) {
  held.serve = serve;
}

const bytes = (b64: string) => Array.from(Buffer.from(b64, "base64url"));
const text = (s: string) => Array.from(Buffer.from(s));

// Starts this machine's endpoint, with its login key ({ x, d }: Ed25519, as a JWK has it). `admit(key)`: whether a
// machine connecting here with that key is let in (one on the account); any other is closed before a stream is read.
// -> the endpoint, or null when there's none (AGENTBOOK_IROH=0, or iroh isn't installed: irohWhy says).
// `restarted`: told once the endpoint, having stopped on its own, is up again (makeIroh).
export function startIroh(o: { key: { x: string; d: string }; admit: (key: string) => Promise<boolean>; log: (line: string) => void; relay: string; restarted?: () => void }): Promise<IrohNode | null> {
  if (held.node) return Promise.resolve(held.node);
  const how = irohHow(o.relay);
  if (how.mode === "off") return Promise.resolve(null);
  return (held.starting ??= makeIroh({ ...o, how })
    .then(
      (node) => {
        held.node = node;
        held.why = null;
        o.log(`iroh: this machine is ${node.key.slice(0, 8)}… on iroh, ${node.where}`);
        return node;
      },
      (e) => {
        held.why = e.message;
        o.log(`iroh: ${e.message}`);
        return null;
      },
    )
    .finally(() => (held.starting = null)));
}

// An endpoint, as startIroh makes this process's (a test makes several). `serve`: what takes the streams other
// machines open (the page's HTTP server, as irohServe said, unless given). `restarted`: told once an endpoint that
// stopped on its own is up again. `bound`: each endpoint as it's bound (a test stops one, as iroh can). `clocks`: a
// test's, to say this machine slept. Throws why it
// can't.
export async function makeIroh({ key, admit, log, serve, how, restarted, bound, clocks }: { key: { x: string; d: string }; admit: (key: string) => Promise<boolean>; log: (line: string) => void; serve?: (s: IrohSocket) => void; how: IrohHow; restarted?: () => void; bound?: (ep: Endpoint) => void; clocks?: Clocks }): Promise<IrohNode> {
  if (how.mode === "off") throw new Error("iroh is off here (AGENTBOOK_IROH=0)");
  let iroh: Iroh;
  try {
    // By a name esbuild can't follow, so no build bundles its native module: an agentbook started before iroh came
    // (its own reload check bundles every import it sees) builds this code, and so does build.ts.
    iroh = await import(IROH_PACKAGE);
  } catch (e) {
    log(`iroh: couldn't load @number0/iroh (${String(e.code || e.message).slice(0, 120)})`);
    throw new Error("iroh isn't installed here (npm install)");
  }
  // This machine's endpoint, with its key. One can stop on its own, inside iroh, with nothing here closing it (it did
  // under load in test/hubs.ts: "endpoint driver future was dropped", then "endpoint stopping" for every dial); it's
  // then bound again, with the same key, in its place (died), rather than leaving this machine off every other until
  // it starts again.
  async function bind(): Promise<Endpoint> {
    let e: Endpoint;
    try {
      const b = iroh.Endpoint.builder();
      iroh.presetMinimal(b);
      b.secretKey(bytes(key.d));
      b.alpns([text(ALPN)]);
      if (how.mode === "local") {
        b.relayMode(iroh.RelayMode.disabled());
        b.bindAddr("127.0.0.1:0");
      } else if (how.mode === "relay") b.relayMode(iroh.RelayMode.customFromUrls([how.relay]));
      e = await b.bind();
    } catch (err) {
      throw new Error(`iroh wouldn't start here (${err.message})`);
    }
    if (Buffer.from(e.id().toBytes()).toString("base64url") !== key.x) {
      await e.close().catch(() => {});
      throw new Error("iroh made another key than this machine's");
    }
    bound?.(e);
    return e;
  }
  let ep = await bind();
  const self = key.x;
  const where = how.mode === "relay" ? `through ${how.relay}` : "on 127.0.0.1";
  const served = serve ?? ((s: IrohSocket) => (held.serve ? held.serve(s) : s.destroy()));
  // `closing`: this node is closing it, so its stopping is ours. Its connections and dials go with it; until the new
  // one is up, a call fails at once, as to a machine that's off, and what sent it sends it again later as it would.
  let closing = false;
  let restarting: Promise<void> | null = null;
  const STOPPED = /endpoint driver future was dropped|endpoint stopping/i;
  const keyOf = (c: Connection) => Buffer.from(c.remoteId().toBytes()).toString("base64url");

  // ---------- connections, one kept to each machine ----------
  // `unanswered`: the calls on it that went unanswered, as "GET /path", for the log once there are too many.
  const conns = new Map<string, { conn: Connection; unanswered: string[] }>();
  const dialing = new Map<string, Promise<Connection>>();
  // A connection to the machine with `k`, made either way: calls to it go over it, and the streams it opens are the
  // page's to answer.
  function keep(k: string, conn: Connection, e: Endpoint) {
    conns.set(k, { conn, unanswered: [] });
    const gone = (why?: unknown) => {
      if (conns.get(k)?.conn === conn) conns.delete(k);
      stopped(e, String((why as Error)?.message ?? why ?? ""));
    };
    conn.closed().then(gone, gone);
    void (async () => {
      for (;;) {
        let bi: BiStream;
        try {
          bi = await conn.acceptBi();
        } catch {
          return gone();
        }
        served(Object.assign(streamOf(bi), { irohKey: k, remoteAddress: `iroh:${k}` }));
      }
    })();
  }
  const open = (k: string) => {
    const c = conns.get(k);
    return c && c.conn.closeReason() == null ? c : null;
  };
  // Where a machine's endpoint answers, in tests: its file.
  const addrFile = (k: string) => (how.mode === "local" ? path.join(how.dir, `${k}.json`) : null);
  function connection(k: string): Promise<Connection> {
    const c = open(k);
    if (c) return Promise.resolve(c.conn);
    let p = dialing.get(k);
    if (!p) {
      p = dial(k).finally(() => dialing.delete(k));
      dialing.set(k, p);
    }
    return p;
  }
  async function dial(k: string): Promise<Connection> {
    if (restarting) throw new Error("this machine's iroh endpoint is starting again");
    const e = ep;
    let addrs: string[] | null = null;
    if (how.mode === "local") {
      try {
        addrs = JSON.parse(fs.readFileSync(addrFile(k), "utf8")).addrs;
      } catch {
        throw new Error("its iroh endpoint isn't up");
      }
    }
    const to = new iroh.EndpointAddr(iroh.EndpointId.fromBytes(bytes(k)), how.mode === "relay" ? how.relay : null, addrs);
    let late = false;
    const dialed = e.connect(to, text(ALPN));
    dialed.then((c) => late && c.close(0n, text("dialed too late")), () => {});
    const conn = await Promise.race([dialed, new Promise<never>((_, no) => setTimeout(() => no(new Error(`no answer in ${Math.round(DIAL_MS / 1000)} s`)), DIAL_MS).unref())]).catch((err) => {
      late = true;
      stopped(e, err.message);
      throw err;
    });
    keep(k, conn, e);
    return conn;
  }

  // ---------- machines connecting here ----------
  let refusedAt = 0;
  function accept(e: Endpoint) {
    void (async () => {
      for (;;) {
        let incoming: Awaited<ReturnType<Endpoint["acceptNext"]>>;
        try {
          incoming = await e.acceptNext();
        } catch (err) {
          return stopped(e, `it stopped taking connections: ${err.message}`, true);
        }
        if (!incoming) return stopped(e, "it stopped taking connections", true);
        void (async () => {
          const conn = await (await incoming.accept()).connect();
          const k = keyOf(conn);
          if (Buffer.from(conn.alpn()).toString() !== ALPN) return conn.close(1n, text("not agentbook"));
          if (!(await admit(k).catch(() => false))) {
            if (Date.now() - refusedAt > 60e3) log(`iroh: refused a connection from ${k.slice(0, 8)}…, which isn't one of your machines`);
            refusedAt = Date.now();
            return conn.close(2n, text("not a machine on this account"));
          }
          keep(k, conn, e);
        })().catch((err) => log(`iroh: a connection here didn't go through: ${err.message}`));
      }
    })();
  }
  // Where it answers, for the other machines to dial (tests: a file, by its key).
  const listed = () => {
    if (how.mode !== "local") return;
    fs.mkdirSync(how.dir, { recursive: true });
    fs.writeFileSync(addrFile(self), JSON.stringify({ addrs: ep.boundSockets().filter((a) => a.startsWith("127.0.0.1:")) }));
  };
  accept(ep);
  listed();

  // ---------- an endpoint that stopped on its own, bound again ----------
  // What `e` did says it stopped (`sure`), or why it failed reads as an endpoint that did. Only the one in use counts:
  // the old one's connections end with it after it's replaced.
  function stopped(e: Endpoint, why: string, sure = false) {
    if (e !== ep || closing || restarting) return;
    let closed = sure;
    try {
      closed ||= e.isClosed();
    } catch {
      closed = true;
    }
    if (closed || STOPPED.test(why)) died(why);
  }
  const died = (why: string) => startAgain(`this machine's endpoint stopped (${why.split("\n")[0].slice(0, 160)}), though nothing here closed it: starting it again`);
  function startAgain(why: string) {
    restarting = (async () => {
      log(`iroh: ${why}`);
      if (how.mode === "local") fs.rmSync(addrFile(self), { force: true });
      const old = ep;
      for (const c of conns.values()) {
        try {
          c.conn.close(0n, text("its endpoint stopped"));
        } catch {}
      }
      conns.clear();
      dialing.clear();
      // Not waited for long: after a sleep there's nobody at the other end of what it closes.
      await Promise.race([old.close().catch(() => {}), new Promise((r) => setTimeout(r, CLOSE_MS).unref())]);
      for (let wait = 1000, tries = 1; !closing; wait = Math.min(wait * 2, 60e3), tries++) {
        try {
          const e = await bind();
          if (closing) return void (await e.close().catch(() => {}));
          ep = e;
          break;
        } catch (err) {
          if (tries === 1) log(`iroh: couldn't start this machine's endpoint again (${err.message}): trying again, less often each time`);
          await new Promise((r) => setTimeout(r, wait).unref());
        }
      }
      if (closing) return;
      accept(ep);
      listed();
      log(`iroh: this machine is on iroh again, ${where}`);
      restarted?.();
    })().finally(() => (restarting = null));
  }
  // One can stop with nothing else to say so: looked at now and then.
  const watch = setInterval(() => stopped(ep, ""), WATCH_MS);
  watch.unref();
  // This machine slept (a cloud sandbox suspended with its memory): its connections, and the one to the relay, are dead
  // at the other end, and iroh takes 15 to 20 seconds to find out. A new endpoint is through in one or two.
  const awake = onWake((ms) => !closing && !restarting && startAgain(`this machine slept for ${Math.round(ms / 1000)} s, so its connections are made again`), { clocks });
  // ---------- calls ----------
  const unreachable = (e: Error) => Object.assign(new TypeError("fetch failed"), { cause: { code: "IROH_UNREACHABLE", message: e.message } });
  const reset = (e: Error) => Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET", message: e.message } });
  async function call(k: string, url: string, init: IrohInit = {}): Promise<Response> {
    let conn: Connection;
    let bi: BiStream;
    try {
      conn = await connection(k);
    } catch (e) {
      throw unreachable(e);
    }
    try {
      bi = await conn.openBi();
    } catch (e) {
      throw reset(e);
    }
    const sock = streamOf(bi);
    const u = new URL(url, `http://${IROH_HOST}`);
    const signal = init.signal;
    return new Promise((resolve, reject) => {
      let settled = false;
      // Once it's answered (or failed), its time running out later is nothing: it isn't one left waiting.
      const settle = () => {
        settled = true;
        signal?.removeEventListener("abort", timedOut);
      };
      const fail = (e: Error) => {
        if (settled) return;
        settle();
        reject(e);
      };
      const req = http.request({ method: init.method || "GET", path: u.pathname + u.search, headers: { ...init.headers, host: IROH_HOST }, createConnection: () => sock }, (res) => {
        const answer = (body: Buffer | ReadableStream | null) => {
          const status = res.statusCode || 502;
          const headers = new Headers();
          for (const [name, v] of Object.entries(res.headers)) for (const one of Array.isArray(v) ? v : v == null ? [] : [v]) headers.append(name, String(one));
          resolve(new Response(status === 204 || status === 304 ? null : (body as ConstructorParameters<typeof Response>[0]), { status, headers }));
        };
        if (init.stream) {
          settle();
          const late = () => void res.destroy(Object.assign(new Error("it didn't all come in time"), { name: "TimeoutError" }));
          signal?.addEventListener("abort", late, { once: true });
          res.on("close", () => signal?.removeEventListener("abort", late));
          return answer(Readable.toWeb(res) as unknown as ReadableStream);
        }
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("error", (e) => fail(reset(e)));
        res.on("end", () => {
          if (settled) return;
          settle();
          answer(Buffer.concat(chunks));
        });
      });
      req.on("error", (e) => fail(e.name === "TimeoutError" ? e : reset(e)));
      function timedOut() {
        if (settled) return;
        const c = conns.get(k);
        if (c?.conn === conn && c.unanswered.push(`${init.method || "GET"} ${u.pathname}`) >= UNANSWERED_MAX) {
          log(`iroh: ${UNANSWERED_MAX} calls to ${k.slice(0, 8)}… went unanswered (${c.unanswered.join(", ")}), so its connection is made again`);
          conns.delete(k);
          conn.close(0n, text("calls went unanswered"));
        }
        req.destroy(Object.assign(new Error("it didn't answer in time"), { name: "TimeoutError" }));
      }
      if (signal?.aborted) return timedOut();
      signal?.addEventListener("abort", timedOut, { once: true });
      const body = init.body;
      if (body && typeof body === "object" && Symbol.asyncIterator in body) Readable.from(body).on("error", (e: Error) => req.destroy(e)).pipe(req);
      else req.end(body ?? undefined);
    });
  }

  const node: IrohNode = {
    key: self,
    where,
    fetch: call,
    connected: (k) => !!open(k),
    path(k) {
      try {
        const p = open(k)?.conn.paths().find((x) => x.isSelected);
        return p ? (p.isRelay ? "relay" : "direct") : null;
      } catch {
        return null;
      }
    },
    drop(k) {
      const c = conns.get(k);
      conns.delete(k);
      c?.conn.close(0n, text("unlinked"));
    },
    async close() {
      closing = true;
      clearInterval(watch);
      awake();
      if (held.node === node) held.node = null;
      if (how.mode === "local") fs.rmSync(addrFile(self), { force: true });
      await ep.close();
    },
  };
  return node;
}

// A stream as a Node socket: what's written goes out its send half, in CHUNK-sized pieces; what comes in its receive
// half is read as it arrives. Ending it finishes the send half; destroying it with an error resets it, so the other
// side stops waiting for the rest.
export function streamOf(bi: BiStream): Duplex {
  let pumping = false;
  let ended = false;
  const end = (reset: boolean) => {
    if (ended) return Promise.resolve();
    ended = true;
    return reset ? bi.send.reset(0n) : bi.send.finish();
  };
  const d = new Duplex({
    allowHalfOpen: true,
    read() {
      if (pumping) return;
      pumping = true;
      void pump();
    },
    write(chunk: Buffer, _enc, cb) {
      (async () => {
        for (let i = 0; i < chunk.length; i += CHUNK) await bi.send.writeAll(Array.from(chunk.subarray(i, i + CHUNK)));
      })().then(() => cb(), (e) => cb(e));
    },
    final(cb) {
      end(false).then(() => cb(), (e) => cb(e));
    },
    destroy(err, cb) {
      end(!!err).catch(() => {});
      cb(err);
    },
  });
  async function pump() {
    for (;;) {
      let got: number[];
      try {
        got = await bi.recv.read(CHUNK);
      } catch (e) {
        pumping = false;
        if (!d.destroyed) d.destroy(Object.assign(new Error(`the stream was reset: ${e.message}`), { code: "ECONNRESET" }));
        return;
      }
      if (d.destroyed) return;
      if (!got.length) return void d.push(null);
      if (!d.push(Buffer.from(got))) {
        pumping = false;
        return;
      }
    }
  }
  return d;
}
