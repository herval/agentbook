// The public site (agentbook-share, its PROTOCOL.md; design/public-site.md), as this page's server talks to it: signed
// with this machine's key, for its account, and one copy at a time from a queue that outlives a restart. Whoever shares
// something never waits for the site: what's to be sent is written down (./storage/public-site.ts) and goes when the site
// answers.
//
// - A public copy is one HTML file its owner pressed Publish on. It's kept in the server's site-out folder until it's up.
// - A sealed one is for the people on an artifact or a doc who are on other agentbooks: made again a little after it
//   changed, sealed here with a key of its own that the site never gets, and deleted there once nobody is on it.
//
// What a copy holds, and what's written on an artifact about it, is ./api/public-site.ts's.

import { BY_MAX, READERS_MAX, TITLE_MAX, bodyHash, newCopyId, newCopyKey, sealCopy, siteHeaders } from "../plugin/shared/public-site.ts";
import type { CopyKind, PublicMeta, Reader, SealedMeta, SiteCopy, SiteMe } from "../plugin/shared/public-site.ts";
import { machineKey } from "../plugin/shared/machine-login.ts";
import type { MachineLogin } from "../plugin/shared/machine-login.ts";
import type { JobRow, SealedRow, SiteTables } from "./storage/public-site.ts";

// How long an answer about the account stands, and "it isn't answering".
const ME_MS = Number(process.env.AGENTBOOK_PUBLIC_SITE_ME_MS || 60e3);
const AWAY_MS = Math.min(ME_MS, 20e3);
const ASK_MS = 6e3;
const CALL_MS = 30e3;
const SEND_MS = 10 * 60e3;
// How long before what didn't go is tried again: longer each time, an hour at most.
const RETRY_MS = Number(process.env.AGENTBOOK_PUBLIC_SITE_RETRY_MS || 15e3);
const waitFor = (tries: number) => Math.min(3600e3, RETRY_MS * 2 ** Math.min(tries, 12));
// How long after a change a sealed copy is made again, and at most how long into a run of changes.
const SOON_MS = Number(process.env.AGENTBOOK_PUBLIC_SITE_SOON_MS || 20e3);
const BUSY_MS = 2.5 * SOON_MS;
const DAY = 24 * 3600e3;

// What a sealed copy is made from, at one moment.
export interface Sealing {
  html: string;
  title: string;
  open: string;
}
// What a publish says besides its file.
export interface PublishMeta {
  v: number;
  title: string;
  kind: CopyKind;
  listed: boolean;
  open: string;
  // How many people are in it, by their initials.
  names: number;
}
type Files = { write: (name: string, body: Buffer) => void; read: (name: string) => Buffer; exists: (name: string) => boolean; remove: (name: string) => void; list: () => string[] };
interface Deps {
  site: string;
  tables: SiteTables;
  files: Files;
  login: () => MachineLogin | null;
  // A fresh certificate from the relay, when the site wants one.
  renew: () => Promise<unknown>;
  meta: { get: (k: string) => string | null; set: (k: string, v: string) => void };
  log: (s: string) => void;
  // A sealed copy's key, as it's kept.
  keep: (item: string, key: string) => string;
  open: (item: string, kept: string) => string | null;
  // Who an artifact's sealed copy is for, by account: none when nobody is, or the artifact is gone; null when this page's
  // machine isn't the one that says (another of yours has your contacts connection), and "later" before that's known.
  readers: (item: string) => string[] | "later" | null;
  // What the site is told of it; what it would be made of now, to tell whether it changed; and that.
  about: (item: string) => { kind: CopyKind; by: string };
  madeOf: (item: string) => string;
  seal: (item: string) => Promise<Sealing | { error: string }>;
  // A public copy's picture, when it may be shown.
  picture: (item: string, meta: PublishMeta) => Buffer | null;
  // A public copy is up, or changed (`listed`); or it's gone from there.
  up: (item: string, copy: SiteCopy, sha: string, meta: PublishMeta | null) => void;
  gone: (item: string, id: string) => void;
  // A sealed copy came, went, or wasn't made.
  sealed: (item: string) => void;
}
interface Answer {
  status: number;
  body: Record<string, unknown> & { error?: string; says?: string };
  bytes?: Buffer;
  rev?: number;
}
class Away extends Error {}
const ME_KEY = "public_site_me";

export type PublicSite = ReturnType<typeof createPublicSite>;
export function createPublicSite(d: Deps) {
  const host = new URL(d.site).host;
  const away = `${host} isn't answering`;

  /* ---------- a request ---------- */

  let skew = 0; // the site's clock less this one, once it has said
  async function once(method: string, path: string, body: Buffer | undefined, type: string, ms: number, raw: boolean): Promise<Answer> {
    const login = d.login();
    if (!login) throw new Away("this machine isn't logged in");
    const url = d.site + path;
    const headers = { ...siteHeaders({ ...login, key: machineKey(login) }, method, url, body, Math.floor(Date.now() / 1000) + skew), ...(body ? { "content-type": type } : {}) };
    try {
      const r = await fetch(url, { method, headers, body: body as RequestInit["body"], redirect: "error", signal: AbortSignal.timeout(ms) });
      if (r.status >= 500) throw new Error(`it said ${r.status}`);
      if (raw && r.ok) return { status: r.status, body: {}, bytes: Buffer.from(await r.arrayBuffer()), rev: Number(r.headers.get("agentbook-rev")) };
      const text = await r.text();
      let said: Answer["body"] = {};
      try {
        said = text ? JSON.parse(text) : {};
      } catch {}
      return { status: r.status, body: said && typeof said === "object" ? said : {} };
    } catch (e) {
      throw new Away((e as { cause?: { code?: string } }).cause?.code || (e as Error).message);
    }
  }
  // The same, asked again once the clock or the certificate is right.
  async function call(method: string, path: string, { body, json, type = "text/html; charset=utf-8", ms = CALL_MS, raw = false }: { body?: Buffer; json?: unknown; type?: string; ms?: number; raw?: boolean } = {}): Promise<Answer> {
    const bytes = json === undefined ? body : Buffer.from(JSON.stringify(json));
    const is = json === undefined ? type : "application/json";
    let r = await once(method, path, bytes, is, ms, raw);
    if (r.status === 401 && r.body.error === "stale" && Number.isFinite(Number(r.body.now))) skew = Math.round(Number(r.body.now) - Date.now() / 1000);
    else if (r.status === 401 && r.body.error === "old_certificate") await d.renew();
    else return r;
    r = await once(method, path, bytes, is, ms, raw);
    return r;
  }

  /* ---------- the account there ---------- */

  let last: { at: number; me: SiteMe | null } | null = null;
  let asking: Promise<SiteMe | null> | null = null;
  const isMe = (v: unknown): v is SiteMe => ((m) => !!m && typeof m === "object" && typeof m.open === "boolean" && typeof m.start === "string" && !!m.limits && typeof m.limits === "object")(v as SiteMe);
  // The account there, or null while the site doesn't answer. Asked at most once a minute (`fresh`: now).
  function me(fresh = false): Promise<SiteMe | null> {
    if (!d.login()) return Promise.resolve(null);
    if (!fresh && last && Date.now() - last.at < (last.me ? ME_MS : AWAY_MS)) return Promise.resolve(last.me);
    asking ??= call("GET", "/v1/me", { ms: ASK_MS })
      .then((r) => (r.status === 200 && isMe(r.body) ? r.body : null))
      .catch(() => null)
      .then((m) => {
        last = { at: Date.now(), me: m };
        if (m) {
          d.meta.set(ME_KEY, JSON.stringify({ at: new Date().toISOString(), open: m.open, there: !!m.profile || m.used?.copies > 0 }));
          if (awayUntil) back();
        }
        return m;
      })
      .finally(() => (asking = null));
    return asking;
  }
  // What it last said, whenever that was: whether this account may put copies there, and whether it has anything there.
  function known(): { at: string; open: boolean; there: boolean } | null {
    try {
      return JSON.parse(d.meta.get(ME_KEY) || "null");
    } catch {
      return null;
    }
  }
  // Its copies there, by id, or null while the site doesn't answer.
  async function copies(): Promise<Map<string, SiteCopy> | null> {
    const r = await call("GET", "/v1/copies", { ms: ASK_MS }).catch(() => null);
    return r?.status === 200 && Array.isArray(r.body.copies) ? new Map((r.body.copies as SiteCopy[]).map((c) => [c.id, c])) : null;
  }

  /* ---------- the queue ---------- */

  let running: number | null = null; // the job that's going
  let timer: NodeJS.Timeout | null = null;
  let awayUntil = 0;
  let awayTries = 0;
  // Jobs of one copy go in their order; of all of them, the one that's waited longest is first. One that didn't go is due
  // later than the rest, so a page the site keeps failing on never holds up a link being turned off.
  const lane = (j: JobRow) => `${j.what === "seal"} ${j.item}`;
  const ahead = (): JobRow[] => {
    const seen = new Set<string>();
    return d.tables.jobs().filter((j) => !j.stopped && !seen.has(lane(j)) && !!seen.add(lane(j))).sort((a, b) => a.due - b.due || a.n - b.n);
  };
  function arm(): void {
    if (timer) clearTimeout(timer);
    timer = null;
    const next = Math.min(...ahead().map((j) => j.due));
    if (!Number.isFinite(next)) return;
    timer = setTimeout(() => void run(), Math.min(DAY, Math.max(0, Math.max(next, awayUntil) - Date.now())));
    timer.unref?.();
  }
  // The site answers again: what waited for it goes now.
  function back(): void {
    awayUntil = 0;
    awayTries = 0;
    void run();
  }
  async function run(): Promise<void> {
    if (running != null || stopped) return;
    for (;;) {
      const j = Date.now() < awayUntil ? null : ahead().find((x) => x.due <= Date.now());
      if (!j || stopped) break;
      running = j.n;
      try {
        await one(j);
        awayTries = 0;
      } catch (e) {
        if (e instanceof Away) {
          awayUntil = Date.now() + waitFor(awayTries++);
          d.tables.setJob(j.n, { why: away, due: awayUntil });
          if (awayTries === 1) d.log(`public site: ${away} (${e.message}): what's to be sent there waits`);
        } else later(j, waitFor(j.tries), `${host} didn't get the copy`), d.log(`public site: ${j.what} ${j.item}: ${(e as Error).stack}`);
      } finally {
        running = null;
      }
    }
    arm();
  }
  const done = (j: JobRow) => {
    d.tables.dropJob(j.n);
    if (j.file) d.files.remove(j.file);
  };
  const later = (j: JobRow, ms: number, why: string) => d.tables.setJob(j.n, { tries: j.tries + 1, due: Date.now() + ms, why });
  // It isn't tried again: `why` shows until it's asked for again.
  const stop = (j: JobRow, why: string) => {
    d.log(`public site: ${j.what} ${j.item}: ${why}`);
    if (j.file) d.files.remove(j.file);
    d.tables.setJob(j.n, { why, stopped: 1 });
  };
  const add = (j: { what: JobRow["what"]; item: string; id?: string; rev?: number; meta?: unknown; file?: string; due?: number }) => {
    const n = d.tables.addJob({ what: j.what, item: j.item, id: j.id ?? null, rev: j.rev ?? 0, meta: JSON.stringify(j.meta ?? {}), file: j.file ?? null, due: j.due ?? Date.now() });
    // (Not before whoever asked has answered.)
    setTimeout(() => void run(), 0);
    return n;
  };
  const mbOf = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;
  // What the site says no to, in words: null when it's worth trying again.
  function refusal(r: Answer, size = 0): string | null {
    const limit = Number(r.body.limit) || 0;
    if (r.body.error === "no_profile") return "You have no public profile yet";
    if (r.body.error === "not_open") return `${host} isn't open to your account yet`;
    if (r.body.error === "blocked") return `${host} blocked your account`;
    if (r.body.error === "too_big") return `${size ? `${mbOf(size)} is` : "The page is"} over the ${mbOf(limit || 75 * 1024 * 1024)} a page can be`;
    if (r.body.error === "full") return `Your account is at the limit of ${limit > 1e6 ? mbOf(limit) : `${limit || 200} pages`} on ${host}`;
    if (r.status === 400) return `${host} refused: ${String(r.body.says || "bad request").slice(0, 200)}`;
    return null;
  }
  const PATH = (id: string) => `/v1/copies/${id}`;
  // Its bytes, then what it is: again from the bytes when the site has none of that rev, and with a later rev when it has
  // one as high. `bytesOf`: the file as a rev of it. -> the copy there, or what the site said.
  async function put(id: string, rev: number, bytesOf: (rev: number) => Buffer, metaOf: (rev: number, sha256: string) => PublicMeta | SealedMeta, between?: (rev: number) => Promise<void>): Promise<{ copy: SiteCopy; rev: number; sha: string } | { no: Answer; size: number }> {
    for (let i = 0; ; i++) {
      const bytes = bytesOf(rev);
      const sha = bodyHash(bytes);
      const sent = await call("PUT", `${PATH(id)}/${rev}`, { body: bytes, type: "application/octet-stream", ms: SEND_MS });
      if (sent.status === 204 || sent.status === 200) {
        await between?.(rev);
        const r = await call("PUT", PATH(id), { json: metaOf(rev, sha) });
        if (r.status === 200) return { copy: r.body as unknown as SiteCopy, rev, sha };
        if (i < 3 && r.status === 409 && r.body.error === "need") continue;
        if (i < 3 && r.status === 409 && r.body.error === "older") {
          rev = (Number(r.body.rev) || rev) + 1;
          continue;
        }
        return { no: r, size: bytes.length };
      }
      if (i < 3 && sent.status === 409 && sent.body.error === "older") {
        rev = (Number(sent.body.rev) || rev) + 1;
        continue;
      }
      if (i < 3 && sent.status === 422) continue;
      return { no: sent, size: bytes.length };
    }
  }
  function refused(j: JobRow, no: Answer, size = 0): void {
    const why = refusal(no, size);
    if (why) return stop(j, why);
    if (no.body.error === "slow_down") return later(j, 3600e3, `${last?.me?.limits.day || 20} new pages a day is the most on ${host}`);
    later(j, waitFor(j.tries), `${host} said ${no.status}${no.body.error ? ` ${no.body.error}` : ""}`);
  }
  async function one(j: JobRow): Promise<void> {
    if (j.what === "seal") return seal(j);
    const id = j.id!;
    if (j.what === "drop") {
      const r = await call("DELETE", PATH(id));
      if (r.status !== 204 && r.status !== 200 && r.status !== 404 && r.status !== 410) return refused(j, r);
      done(j);
      d.log(`public site: ${j.item} isn't public any more`);
      return d.gone(j.item, id);
    }
    if (j.what === "list") {
      const m = JSON.parse(j.meta) as PublicMeta;
      const r = await call("PUT", PATH(id), { json: { ...m, rev: j.rev } });
      if (r.status === 200) {
        done(j);
        return d.up(j.item, r.body as unknown as SiteCopy, m.sha256, null);
      }
      // Deleted there, by its owner on the site.
      if (r.status === 410 || r.status === 404) {
        done(j);
        return d.gone(j.item, id);
      }
      return refused(j, r);
    }
    const m = JSON.parse(j.meta) as PublishMeta;
    if (!j.file || !d.files.exists(j.file)) return stop(j, "The page to publish is gone from this machine");
    const file = d.files.read(j.file);
    const r = await put(
      id,
      j.rev,
      () => file,
      (rev, sha256) => ({ rev, sha256, sealed: false, kind: m.kind, title: m.title.slice(0, TITLE_MAX), version: m.v, listed: m.listed, open: m.open }),
      async (rev) => {
        const pic = d.picture(j.item, m);
        if (pic) await call("PUT", `${PATH(id)}/${rev}/picture`, { body: pic, type: "image/jpeg", ms: SEND_MS });
      },
    );
    if ("copy" in r) {
      done(j);
      d.log(`public site: ${j.item} v${m.v} is public (${mbOf(file.length)})`);
      return d.up(j.item, { ...r.copy, rev: r.rev }, r.sha, m);
    }
    // Its owner deleted it on the site, and now wants it public: at a new address, as that one is never taken again.
    if (r.no.status === 410 && j.tries < 3) return d.tables.setJob(j.n, { id: newCopyId(), rev: 1, tries: j.tries + 1, due: Date.now() });
    refused(j, r.no, r.size);
  }

  /* ---------- sealed copies ---------- */

  const readersIn = (r: SealedRow): string[] => {
    try {
      return JSON.parse(r.readers);
    } catch {
      return [];
    }
  };
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  async function seal(j: JobRow): Promise<void> {
    const { item } = j;
    const all = d.readers(item);
    if (!all) return done(j);
    // (Kept, not dropped: it may be someone being taken off.)
    if (all === "later") return d.tables.setJob(j.n, { due: Date.now() + RETRY_MS });
    const readers = [...all].sort().slice(0, READERS_MAX);
    let row = d.tables.sealed(item);
    if (!readers.length) {
      if (row) {
        const r = await call("DELETE", PATH(row.id));
        if (![200, 204, 404, 410].includes(r.status)) return refused(j, r);
        d.tables.dropSealed(item);
        d.log(`public site: the sealed copy of ${item} is deleted`);
        d.sealed(item);
      }
      return done(j);
    }
    const m = await me();
    if (!m) throw new Away("no answer");
    if (!m.open && !row?.up) {
      if (row) d.tables.dropSealed(item);
      return done(j);
    }
    const about = d.about(item);
    const by = about.by.slice(0, BY_MAX);
    const list: Reader[] = readers.map((acct) => ({ acct }));
    const kept = row && d.open(item, row.key);
    // Who's on it first, whatever became of the rest: someone taken off is off the list at once.
    if (row?.up && kept && !same(readersIn(row), readers)) {
      const r = await call("PUT", PATH(row.id), { json: { rev: row.up, sha256: row.sha!, sealed: true, kind: about.kind, by, readers: list } satisfies SealedMeta });
      if (r.status === 410) return deleted(j, row);
      if (r.status !== 200 && r.status !== 409) return refused(j, r);
      if (r.status === 200) d.tables.putSealed((row = { ...row, readers: JSON.stringify(readers) }));
      d.sealed(item);
    }
    const madeOf = d.madeOf(item);
    if (row?.up && kept && row.made_of === madeOf && same(readersIn(row), readers)) return done(j);
    const no = (why: string) => {
      const was = d.tables.sealed(item);
      if (was) d.tables.putSealed({ ...was, why });
      d.log(`public site: no new sealed copy of ${item}: ${why}`);
      done(j);
      d.sealed(item);
    };
    const got = await d.seal(item);
    if ("error" in got) return no(got.error);
    // Its key is one for as long as it's shared; a new id only for a new copy.
    if (!row || !kept) {
      const key = newCopyKey();
      row = { item, id: newCopyId(), key: d.keep(item, key), rev: 0, up: 0, sha: null, made_of: null, readers: "[]", at: null, why: null };
      d.tables.putSealed(row);
    }
    const { id } = row;
    const key = d.open(item, row.key)!;
    const at = new Date().toISOString();
    const says = { title: got.title, kind: about.kind, by, at, open: got.open };
    const seals = (rev: number) => {
      // (Written down first: a rev is never used for two copies.)
      d.tables.putSealed({ ...d.tables.sealed(item)!, rev });
      return sealCopy(key, id, rev, says, got.html);
    };
    const r = await put(id, row.rev + 1, seals, (rev, sha256) => ({ rev, sha256, sealed: true, kind: about.kind, by, readers: list }));
    if ("copy" in r) {
      d.tables.putSealed({ ...d.tables.sealed(item)!, rev: r.rev, up: r.rev, sha: r.sha, made_of: madeOf, readers: JSON.stringify(readers), at, why: null });
      d.log(`public site: a sealed copy of ${item} is up for ${readers.length} (rev ${r.rev})`);
      done(j);
      return d.sealed(item);
    }
    if (r.no.status === 410) return deleted(j, row);
    const why = refusal(r.no, r.size);
    if (why) return no(why);
    refused(j, r.no, r.size);
  }
  // Deleted on the site by its owner, who wants none there: one is made again only once someone else is added.
  function deleted(j: JobRow, row: SealedRow): void {
    d.tables.dropSealed(row.item);
    d.log(`public site: the sealed copy of ${row.item} was deleted there`);
    done(j);
    d.sealed(row.item);
  }

  /* ---------- what's asked for ---------- */

  // The jobs of an artifact's public copy, besides one that's going.
  const waiting = (item: string) => d.tables.jobs(item).filter((j) => j.what !== "seal");
  function clear(item: string, whats: JobRow["what"][]): void {
    for (const j of waiting(item)) if (j.n !== running && whats.includes(j.what)) done(j);
  }
  let stopped = false;
  const every = setInterval(() => {
    // Once a day while the account has anything there: how the site hears of a new username.
    const k = known();
    if (k?.there && Date.now() - Date.parse(k.at) > DAY) void me(true);
  }, 3600e3);
  every.unref?.();

  return {
    host,
    away,
    me,
    known,
    copies,
    call,
    jobs: waiting,
    running: (n: number) => running === n,
    // Publish `file` as `item`'s public copy: at the address it has (`was`), or a new one.
    publish(item: string, html: string, meta: PublishMeta, was: { id: string; rev: number } | null): void {
      const had = waiting(item).filter((j) => j.what === "publish" && !j.stopped).at(-1);
      const id = was?.id ?? had?.id ?? newCopyId();
      const rev = Math.max(was?.rev ?? 0, had && had.id === id ? had.rev : 0) + 1;
      clear(item, ["publish", "list"]);
      const file = `${id}-${rev}.html`;
      d.files.write(file, Buffer.from(html, "utf8"));
      add({ what: "publish", item, id, rev, meta, file });
    },
    // On the profile or off it: nothing of the page is sent again.
    list(item: string, id: string, rev: number, meta: Omit<PublicMeta, "rev">): void {
      clear(item, ["list"]);
      add({ what: "list", item, id, rev, meta });
    },
    // Not public any more: now, or in `ms` (undrop takes that back).
    drop(item: string, was: string | null, ms = 0): void {
      const ids = new Set([was, ...waiting(item).filter((j) => j.what !== "list").map((j) => j.id)].filter((x): x is string => !!x));
      clear(item, ["publish", "list", "drop"]);
      const going = waiting(item).find((j) => j.what === "drop")?.id;
      for (const id of ids) if (id !== going) add({ what: "drop", item, id, due: Date.now() + ms });
    },
    undrop: (item: string): void => (clear(item, ["drop"]), arm()),
    // Its sealed copy may not be what it should be: looked at `soon` (someone was added or taken off), or a little after
    // the last of its changes.
    reseal(item: string, soon = false): void {
      const now = Date.now();
      const j = d.tables.jobs(item).find((x) => x.what === "seal" && x.n !== running && !x.stopped);
      if (!j) return void add({ what: "seal", item, meta: { since: now }, due: soon ? now : now + SOON_MS });
      const { since = now } = JSON.parse(j.meta) as { since?: number };
      if (!j.why) d.tables.setJob(j.n, { due: soon ? now : Math.min(now + SOON_MS, since + BUSY_MS) });
      setTimeout(() => void run(), 0);
    },
    sealed: (item: string) => d.tables.sealed(item),
    keyOf: (r: SealedRow) => d.open(r.item, r.key),
    readersOf: readersIn,
    // What waited as this page stopped goes on, and files of no job go.
    start(): void {
      const named = new Set(d.tables.jobs().map((j) => j.file));
      for (const f of d.files.list()) if (!named.has(f)) d.files.remove(f);
      void run();
    },
    stop(): void {
      stopped = true;
      clearInterval(every);
      if (timer) clearTimeout(timer);
    },
  };
}
