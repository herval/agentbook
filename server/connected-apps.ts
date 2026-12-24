// The apps you connect, Claude and ChatGPT: they call your agentbook over MCP, at a public address of its own
// (design/connected-apps.md). What answers there is the app server (plugin/appserver/main.ts), a program apart that
// decides nothing: each sign-in, token and call comes here to be checked. This is the OAuth 2.1 authorization server:
// who may sign in and when, codes, tokens, and cutting an app off. The database has only the hashes of tokens.
//
// Sign-in is open for ten minutes after you press Add, and closes once an app is in. An app signs in on your own
// agentbook: it's sent to the page (#/connect/<id>), where you're signed in, and your passkey connects it.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { appsHost } from "../plugin/shared/connected-apps/process.ts";
import type { AppsAddress, AppServer, Opened } from "../plugin/shared/connected-apps/process.ts";
import { appOf, backOk, CHALLENGE, hashToken, VERIFIER } from "../plugin/shared/connected-apps/wire.ts";
import type { Answer, AppAsk, AppTool, SignInAsk, TokenAsk } from "../plugin/shared/connected-apps/wire.ts";
import type { User } from "./accounts.ts";
import type { Storage } from "../plugin/shared/storage.ts";
import { ConnectedAppTables, type ConnectedAppRow } from "./storage/connected-apps.ts";

const MIN = 60e3;
const DAY = 24 * 3600e3;
const ms = (name: string, usual: number) => Number(process.env[name]) || usual;
const PORT = () => ms("AGENTBOOK_APPS_PORT", 4312);
const WINDOW_MS = () => ms("AGENTBOOK_APPS_SIGNIN_MS", 10 * MIN);
// A code is traded at once. An access token lasts an hour; a refresh token until the app hasn't called for 60 days.
const CODE_MS = MIN;
const ACCESS_MS = () => ms("AGENTBOOK_APPS_ACCESS_MS", 60 * MIN);
const REFRESH_MS = () => ms("AGENTBOOK_APPS_REFRESH_MS", 60 * DAY);
// A refresh token is traded once. Its app may not have got the answer, so it counts again for a minute. After that,
// someone else has it, or the app's was taken: the app is cut off.
const GRACE_MS = () => ms("AGENTBOOK_APPS_GRACE_MS", MIN);
// As many as the app server lets through while sign-in is open, so nobody's crowds out yours.
const REQUESTS_MAX = 200;
// New tokens a minute for one app: it needs some each hour.
const TRADES_A_MINUTE = 10;
// Tries at its port before the address goes, so it never leads to another program.
const SHUT_AFTER = 3;

export class Refused extends Error {
  status: number;
  link: string | null;
  constructor(status: number, why: string, link: string | null = null) {
    super(why);
    this.status = status;
    this.link = link;
  }
}
// A sign-in waiting for its person, until sign-in closes.
interface SignInRequest extends SignInAsk {
  id: string;
  name: string;
}
// A code it was answered with: what the sign-in asked, whose it is, and the app it became once it was traded.
interface Code extends SignInRequest {
  owner: string;
  control: boolean;
  until: number;
  app: string | null;
}
export interface ConnectedApp {
  id: string;
  name: string;
  control: boolean;
  created: string;
  used: string | null;
  // Why it can't call any more.
  ended: string | null;
  calls_today: number;
}

const secret = (prefix: string) => `${prefix}${crypto.randomBytes(32).toString("base64url")}`;
const challengeOf = (verifier: string) => crypto.createHash("sha256").update(verifier).digest("base64url");

// `dir`: the app server's folder. `page`: this page's own address. `person`: an account by its id. `tools`: what apps can
// call; `run` does one of them, as its person.
export interface ConnectedAppsOptions {
  storage: Storage;
  dir: string;
  page: string;
  log: (line: string) => void;
  person: (id: string) => User | null;
  tools: AppTool[];
  instructions: string;
  run: (user: User, tool: string, args: Record<string, unknown>) => Promise<string>;
}
export function createConnectedApps({ storage, dir, page, log, person, tools, instructions, run }: ConnectedAppsOptions) {
  const rows = storage.use(ConnectedAppTables);
  let address: AppsAddress | null = null;
  let server: AppServer | null = null;
  let port: number | null = null;
  let serverError: string | null = null;
  // Why the address was turned off though an app is connected, until it's opened again.
  let shut: string | null = null;
  let tries = 0;
  // Until when apps can sign in (ms), and whether the address is being opened for that.
  let signin = 0;
  let opening = 0;
  let closing: NodeJS.Timeout | null = null;
  // How often sign-in was closed here by its person: pressed while the address is still being opened, it stays closed.
  let closes = 0;
  const trades = new Map<string, number[]>();
  const requests = new Map<string, SignInRequest>();
  const codes = new Map<string, Code>();

  const isOpen = () => signin > Date.now();
  const connected = () => rows.all().some((a) => !a.ended);
  const opened = () => rows.address();
  // The address as it was turned on, or as it was being turned on when this stopped: it may be on.
  const maybe = (): Opened | null => opened() || ((target) => (target === null ? null : { port: 443, url: "", target }))(rows.opening());
  const base = () => opened()?.url ?? null;
  const resource = () => `${base()}/mcp`;
  function tell() {
    const now = Date.now();
    server?.tell({ t: "state", base: base(), signin, apps: connected(), tokens: rows.access(now).map(({ hash, app, until }) => ({ hash, app, until })) });
  }

  /* ---------- the app server, and its address ---------- */

  // It runs while sign-in is open, an app is connected, or the address is on: that leads to its port, which no other
  // program may have then.
  const wanted = () => !!opening || isOpen() || connected() || !!maybe();
  const waitUp = new Set<(why: string | null) => void>();
  function tellUp(why: string | null) {
    for (const f of waitUp) f(why);
    waitUp.clear();
  }
  const up = () =>
    port !== null
      ? Promise.resolve(null)
      : new Promise<string | null>((r) => {
          waitUp.add(r);
          setTimeout(() => waitUp.delete(r) && r("The program apps call didn't start in 10 seconds."), 10e3).unref?.();
        });
  const stand = (): Record<string, string> => {
    try {
      return JSON.parse(process.env.AGENTBOOK_APPS_STANDINS || "{}");
    } catch {
      return {};
    }
  };
  function spawn() {
    const host = appsHost();
    if (server || !host || !wanted()) return;
    address ||= host.address({ log });
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const s = host.spawn({
      dir,
      log,
      heard(m) {
        if (server !== s) return;
        if (m.t === "up") {
          port = m.port;
          serverError = null;
          tries = 0;
          log(`apps: answering on 127.0.0.1:${m.port}`);
          tellUp(null);
          // Up only now for an address nothing needs any more: that can close.
          return void settle();
        }
        if (m.t === "down") {
          serverError = m.error;
          return log(`apps: couldn't start: ${m.error}`);
        }
        void answer(m).then((a) => s.tell({ t: "answer", id: m.id, ...a }));
      },
    });
    server = s;
    s.tell({ t: "start", port: PORT(), tools, instructions, version: host.version, standins: stand() });
    tell();
    void s.exited.then(() => {
      if (server !== s) return;
      server = null;
      port = null;
      tellUp(serverError || "The program apps call stopped.");
      // It stopped by itself: again, later each time.
      setTimeout(spawn, Math.min(5 * MIN, 2000 * 2 ** tries++)).unref?.();
      if (tries >= SHUT_AFTER && maybe()) void shutOff();
    });
  }
  async function shutOff() {
    const why = `${(serverError || "The program apps call didn't start.").replace(/\.$/, "")}, so agentbook turned the public address off.`;
    await address!.close(maybe, PORT(), keep, () => port === null);
    if (!maybe()) shut = why;
  }
  const keep = (a: Opened | null) => {
    rows.setAddress(a);
    tell();
  };
  // Nothing connected and sign-in closed: off the internet, then the program stops. One whose address didn't close goes
  // on, answering nothing, so nothing else gets its port.
  let settling: Promise<void> | null = null;
  function settle(): Promise<void> {
    const idle = () => !opening && !isOpen() && !connected();
    if (settling || !idle()) return settling || Promise.resolve();
    const p = (async () => {
      if (maybe()) await address?.close(maybe, PORT(), keep, idle);
      if (wanted() || !server) return;
      const s = server;
      server = null;
      port = null;
      await s.stop();
    })().finally(() => (settling = null));
    return (settling = p);
  }

  /* ---------- sign-in, open for a while ---------- */

  function openUntil(until: number) {
    signin = until;
    if (closing) clearTimeout(closing);
    closing = null;
    if (isOpen()) (closing = setTimeout(shutSignIn, until - Date.now())).unref?.();
    tell();
  }
  // A code nobody traded yet goes too. One that was stays, to notice when it's used again.
  function shutSignIn() {
    requests.clear();
    for (const [k, c] of codes) if (!c.app) codes.delete(k);
    openUntil(0);
    void settle();
  }
  // Press Add: the program, its address, then sign-in. -> when it closes. What's wrong is thrown, and nothing is open.
  async function open(): Promise<void> {
    if (!appsHost()) throw new Refused(409, "This page runs without agentbook-cli, which opens the address apps call.");
    opening++;
    const before = closes;
    try {
      await settling;
      spawn();
      const why = await up();
      if (why) throw new Refused(503, serverError || why);
      // It leads to another port than the program's now (AGENTBOOK_APPS_PORT changed): that goes first.
      if (maybe() && maybe()!.target !== PORT()) await address!.close(maybe, PORT(), keep);
      if (maybe() && maybe()!.target !== PORT()) throw new Refused(503, address!.error() || "Tailscale didn't close the address from before.");
      // Kept before it's turned on: if this stops meanwhile, the next start turns it off.
      rows.setOpening(PORT());
      await address!.open(PORT(), keep);
      rows.setOpening(null);
      if (address!.error() || !opened()) throw new Refused(503, address!.error() || "Tailscale didn't open the address.", address!.link());
      shut = null;
      if (closes === before) openUntil(Date.now() + WINDOW_MS());
    } finally {
      opening--;
      if (!isOpen()) void settle();
    }
  }

  /* ---------- a sign-in, and its tokens ---------- */

  async function answer(m: AppAsk): Promise<Answer> {
    try {
      if (m.t === "signin") return asked(m);
      if (m.t === "token") return traded(m.ask);
      return await called(m.token, m.tool, m.args);
    } catch (e) {
      log(`apps: ${m.t}: ${e.stack || e.message}`);
      return m.t === "token" ? { status: 500, body: { error: "server_error", error_description: "agentbook couldn't do that." } } : { text: "agentbook couldn't do that just now. Try again in a minute.", error: true };
    }
  }
  // An app sent its person to sign in: on to their own agentbook, where they connect it or don't. The app server checked
  // all of this; so does this, as that one is on the internet.
  function asked({ client, redirect, challenge, state }: SignInAsk): Answer {
    if (![client, redirect, challenge, state ?? ""].every((x) => typeof x === "string" && x.length <= 4000)) return { text: "That sign-in isn't one agentbook can read.", error: true };
    const app = appOf(client);
    if (!isOpen() || !app || !backOk(app, redirect) || !CHALLENGE.test(challenge)) return { text: "Sign-in is closed.", error: true };
    if (requests.size >= REQUESTS_MAX) requests.delete(requests.keys().next().value!);
    const id = crypto.randomBytes(24).toString("base64url");
    requests.set(id, { id, client, redirect, challenge, state, name: app.name });
    return { to: `${page}/#/connect/${id}` };
  }
  const request = (id: string): SignInRequest => {
    const r = isOpen() ? requests.get(id) : null;
    if (!r) throw new Refused(404, isOpen() ? "That sign-in was answered already. Start again from the app." : "Sign-in closed. Press Add in Connected apps, then start again from the app.");
    return r;
  };
  // Where the app is told, by the browser of whoever signed in (RFC 9207's `iss` included, which ChatGPT checks).
  const backTo = (r: SignInAsk, says: Record<string, string>) => {
    const u = new URL(r.redirect);
    for (const [k, v] of Object.entries({ ...says, state: r.state, iss: base() })) if (v) u.searchParams.set(k, v);
    return u.href;
  };
  function approve(owner: string, id: string, control: boolean): string {
    const r = request(id);
    requests.delete(id);
    const code = secret("abc_");
    const until = Date.now() + CODE_MS;
    for (const [k, c] of codes) if (c.until + WINDOW_MS() < Date.now()) codes.delete(k);
    codes.set(hashToken(code), { ...r, owner, control, until, app: null });
    // Trading it is part of signing in.
    if (signin < until) openUntil(until);
    return backTo(r, { code });
  }
  function refuse(id: string): string {
    const r = request(id);
    requests.delete(id);
    return backTo(r, { error: "access_denied" });
  }

  const no = (error: string, why: string, status = 400): Answer => ({ status, body: { error, error_description: why } });
  const bad = (why: string) => no("invalid_grant", why);
  function issue(app: string): Answer {
    const now = Date.now();
    const access = secret("aba_");
    const refresh = secret("abr_");
    rows.addToken({ hash: hashToken(access), app, kind: "access", until: now + ACCESS_MS(), used: null });
    rows.addToken({ hash: hashToken(refresh), app, kind: "refresh", until: now + REFRESH_MS(), used: null });
    tell();
    return { status: 200, body: { access_token: access, token_type: "Bearer", expires_in: Math.floor(ACCESS_MS() / 1000), refresh_token: refresh } };
  }
  function cut(app: string, why: string) {
    const a = rows.get(app);
    if (!a || a.ended) return;
    rows.end(app, why);
    trades.delete(app);
    log(`apps: ${a.name} cut off: ${why}`);
    tell();
    void settle();
  }
  function traded(f: TokenAsk): Answer {
    if (f.resource && f.resource !== resource()) return no("invalid_target", `The resource here is ${resource()}.`);
    if (!f.client_id) return no("invalid_request", "client_id is missing.");
    if (f.grant_type === "authorization_code") return byCode(f);
    if (f.grant_type === "refresh_token") return byRefresh(f);
    return no("unsupported_grant_type", "Only authorization_code and refresh_token.");
  }
  function byCode(f: TokenAsk): Answer {
    const c = f.code ? codes.get(hashToken(f.code)) : null;
    if (!c) return bad("That code isn't good.");
    // Traded already: whoever has it now, the app that got in with it is cut off (RFC 6749, 4.1.2).
    if (c.app) {
      cut(c.app, "The sign-in was used twice.");
      return bad("That code was used already.");
    }
    if (c.until < Date.now()) return bad("That code ran out.");
    const right = c.client === f.client_id && (f.redirect_uri === undefined || f.redirect_uri === c.redirect) && VERIFIER.test(f.code_verifier || "") && challengeOf(f.code_verifier!) === c.challenge;
    if (!right) {
      codes.delete(hashToken(f.code!));
      return bad("That code is for another sign-in.");
    }
    const app: ConnectedAppRow = { id: `app${crypto.randomBytes(8).toString("hex")}`, owner: c.owner, client: c.client, name: c.name, control: c.control ? 1 : 0, created: new Date().toISOString(), used: null, ended: null };
    rows.add(app);
    c.app = app.id;
    log(`apps: ${app.name} connected`);
    const a = issue(app.id);
    // One app for each time you press Add.
    shutSignIn();
    return a;
  }
  function byRefresh(f: TokenAsk): Answer {
    const hash = hashToken(f.refresh_token || "");
    const t = rows.token(hash);
    const app = t?.kind === "refresh" ? rows.get(t.app) : null;
    const now = Date.now();
    if (!t || !app || app.ended || t.until <= now || app.client !== f.client_id) return bad("That refresh token isn't good.");
    if (t.used !== null && now - t.used > GRACE_MS()) {
      cut(app.id, "An old token was used again.");
      return bad("That refresh token was used already.");
    }
    const lately = (trades.get(app.id) || []).filter((x) => now - x < MIN);
    if (lately.length >= TRADES_A_MINUTE) return no("temporarily_unavailable", `That's more than ${TRADES_A_MINUTE} new tokens in a minute.`, 429);
    trades.set(app.id, [...lately, now]);
    if (t.used === null) rows.useToken(hash, now);
    return issue(app.id);
  }

  /* ---------- a call ---------- */

  async function called(hash: string, tool: string, args: Record<string, unknown>): Promise<Answer> {
    const t = rows.token(hash);
    const app = t?.kind === "access" && t.until > Date.now() ? rows.get(t.app) : null;
    const user = app && !app.ended ? person(app.owner) : null;
    const def = tools.find((x) => x.name === tool);
    if (!user || !def) return { text: "That isn't connected any more.", error: true };
    const note = (error: string | null) => rows.called(app!.id, { at: new Date().toISOString(), tool, error });
    if (!def.annotations.readOnlyHint && !app!.control) {
      const why = `${app!.name} can read here, and nothing else.`;
      note(why);
      return { text: why, error: true };
    }
    try {
      const text = await run(user, tool, args);
      note(null);
      return { text };
    } catch (e) {
      const why = e instanceof Refused ? e.message : "agentbook couldn't do that just now. Try again in a minute.";
      if (!(e instanceof Refused)) log(`apps: ${tool}: ${e.stack || e.message}`);
      note(why);
      return { text: why, error: true };
    }
  }

  /* ---------- what's connected ---------- */

  const controls = tools.some((t) => !t.annotations.readOnlyHint);
  const mine = (owner: string, id: string): ConnectedAppRow => {
    const a = rows.get(id);
    if (!a || a.owner !== owner) throw new Refused(404, "No such app");
    return a;
  };
  const shown = (a: ConnectedAppRow): ConnectedApp => ({ id: a.id, name: a.name, control: !!a.control, created: a.created, used: a.used, ended: a.ended, calls_today: rows.callsSince(a.id, new Date(new Date().setHours(0, 0, 0, 0)).toISOString()) });
  function tidy() {
    const now = Date.now();
    for (const a of rows.all()) if (!a.ended && rows.lasts(a.id) <= now) cut(a.id, `Not used for ${Math.round(REFRESH_MS() / DAY)} days.`);
    rows.tidy(now, new Date(now - 30 * DAY).toISOString());
  }

  return {
    // As the page starts: an app connected before can go on calling, and an address nothing needs any more closes.
    async start(): Promise<void> {
      if (!appsHost()) return;
      tidy();
      setInterval(tidy, 3600e3).unref?.();
      spawn();
      if (!server || (await up())) return;
      // It stopped while the address was being turned on: off, unless it's known to be on.
      if (opened()) rows.setOpening(null);
      else if (maybe()) await address!.close(maybe, PORT(), keep, () => !opening);
      if (connected()) await address!.recheck(opened, PORT());
      else await settle();
    },
    // `signin`: when it closes, while it's open. `error`: what's wrong with the address, or the program behind it, and
    // `link`, where to let Tailscale open it. `controls`: whether there's anything an app with Control can do.
    status(owner: string) {
      const url = base();
      return { able: !!appsHost(), address: url && `${url}/mcp`, signin: isOpen() ? new Date(signin).toISOString() : null, error: shut || serverError || address?.error() || null, link: address?.link() || null, controls, apps: rows.all().filter((a) => a.owner === owner).map(shown) };
    },
    open,
    close() {
      closes++;
      shutSignIn();
    },
    request: (id: string) => {
      const r = request(id);
      return { id: r.id, client: r.client, name: r.name, controls, until: new Date(signin).toISOString() };
    },
    approve,
    refuse,
    setControl(owner: string, id: string, control: boolean) {
      rows.setControl(mine(owner, id).id, control);
      return shown(rows.get(id)!);
    },
    app: (owner: string, id: string) => shown(mine(owner, id)),
    calls: (owner: string, id: string) => rows.calls(mine(owner, id).id, 200).map((c) => ({ ...c, title: tools.find((t) => t.name === c.tool)?.title || c.tool })),
    async remove(owner: string, id: string) {
      const a = mine(owner, id);
      rows.remove(a.id);
      trades.delete(a.id);
      log(`apps: ${a.name} removed`);
      tell();
      await settle();
    },
  };
}
export type ConnectedApps = ReturnType<typeof createConnectedApps>;
