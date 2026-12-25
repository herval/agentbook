// The page's address for a phone: https on its person's tailnet, through Tailscale Serve, which gets the certificate and
// lets in only the tailnet's devices. A phone's browser needs https for passkeys and notifications, and has no other way
// to a page that listens on this machine alone.
//
// It's opened as its person asks for it, in Settings (Add phone), on a port of this machine's Tailscale name with nothing
// on it, and agentbook turns off only what it opened. A route to the page someone made by hand is used as it is. Kept in
// cli/settings.json (`page_address`), it's the page's address from then on, as AGENTBOOK_SERVER_URL would have it. Where
// that names one, nothing here runs (webui.ts).

import type { AddressNow, PageAddress } from "../shared/page-address.ts";
import { APPROVAL, approvalIn, ASLEEP, isFree, isPublic, lastLine, leadsThere, onTailnet, portOf, refused, run, served, turns, unread, urlAt } from "./tailscale.ts";
import type { Served } from "./tailscale.ts";

// Funnel's ports (8443, 10000, 443) are left to what calls from the internet: 8443 is only for when the others are taken.
const PORTS = [4443, 10443, 8443];
const DOWNLOAD = "https://tailscale.com/download";
const DNS = "https://login.tailscale.com/admin/dns";
// The first call to a new address has Tailscale get its certificate, which takes up to a minute. 0: it isn't tried.
const CHECK_MS = Number(process.env.AGENTBOOK_ADDRESS_CHECK_MS ?? 60e3);

export interface KeptAddress {
  url: string;
  port: number;
  // agentbook opened it.
  made: boolean;
}
export const isKept = (x: unknown): x is KeptAddress => {
  const k = x as KeptAddress;
  return !!k && typeof k === "object" && typeof k.url === "string" && k.url.startsWith("https://") && URL.canParse(k.url) && Number.isInteger(k.port) && typeof k.made === "boolean";
};

interface Deps {
  // Where the page listens on this machine.
  target: number;
  kept: KeptAddress | null;
  keep(x: KeptAddress | null): void;
  // The page is at another address now, or has none but this machine's own.
  moved(url: string | null): void;
  log(line: string): void;
}

export function createPageAddress({ target, kept, keep, moved, log: say }: Deps): PageAddress {
  let error: string | null = null;
  let link: string | null = null;
  let opening = false;
  const inTurn = turns();
  const log = (line: string) => say(`the phone's address: ${line}`);
  const now = (): AddressNow => ({ at: kept?.url ?? null, ours: !!kept?.made, opening, error, link });
  const fail = (why: string, l: string | null = null): false => {
    error = why;
    link = l;
    return false;
  };
  const is = (x: KeptAddress | null) => {
    if (x?.url === kept?.url && x?.port === kept?.port && x?.made === kept?.made) return;
    const at = kept?.url;
    kept = x;
    keep(x);
    if (x?.url === at) return;
    log(x ? x.url : `${at} is off`);
    moved(x?.url ?? null);
  };

  // What this machine serves and its name on the tailnet, or null with why.
  async function read(): Promise<{ s: Served; name: string; found: boolean } | null> {
    error = link = null;
    // Whether it's up first: as Tailscale starts, what it serves reads as nothing.
    const me = await onTailnet();
    const { r, s } = await served();
    if (s && me) return { s, ...me };
    fail(s ? ASLEEP : unread(r), r.missing ? DOWNLOAD : null);
    return null;
  }
  // The ports that lead to the page, whole, under `name` (any with none given: the machine had another name before).
  const leading = (s: Served, name?: string) =>
    Object.entries(s.Web || {})
      .filter(([at, w]) => (!name || at === `${name}:${portOf(at)}`) && s.TCP?.[portOf(at)]?.HTTPS && leadsThere(w?.Handlers?.["/"]?.Proxy, target))
      .map(([at]) => portOf(at));
  // For the tailnet alone.
  const routes = (s: Served, name: string) => leading(s, name).filter((port) => !isPublic(s, port));

  // Turned on at `port`. -> whether Tailscale has it as asked now; if not, why is said.
  async function serve(name: string, port: number): Promise<boolean> {
    // Where the tailnet has no https yet, it prints a link and waits.
    const did = await run(["serve", "--bg", `--https=${port}`, `http://127.0.0.1:${target}`], { ms: 25e3, until: APPROVAL });
    const { s } = await served();
    if (s && routes(s, name).includes(port)) return true;
    const asks = approvalIn(did);
    if (asks) return fail("Tailscale wants your approval first.", asks);
    if (refused(did)) return fail(`Tailscale doesn't let agentbook open addresses on this machine.${process.platform === "linux" ? " Run sudo tailscale set --operator=$USER there." : ""}`);
    return fail(`Tailscale didn't open the address: ${lastLine(did)}.`);
  }
  // Why the page doesn't answer at `url`, or null when it does. A name this machine can't look up (its DNS isn't the
  // tailnet's) says nothing of what the phone finds there.
  async function silent(url: string): Promise<string | null> {
    const until = Date.now() + CHECK_MS;
    let why: string | null = null;
    while (Date.now() < until) {
      try {
        const r = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(Math.min(20e3, until - Date.now())) });
        if (r.ok) return null;
        why = `HTTP ${r.status}`;
      } catch (e) {
        const code = e.cause?.code;
        if (code === "ENOTFOUND" || code === "EAI_AGAIN") return null;
        why = e.name === "TimeoutError" ? "it took too long" : String(e.cause?.message || code || e.message);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    return why;
  }

  async function look() {
    const t = await read();
    // Kept as it was: Tailscale can be off for now.
    if (!t) return null;
    const ports = routes(t.s, t.name);
    // The machine has another name on the tailnet now, and the route is still at the one before.
    if (kept?.made && !ports.length && leading(t.s).includes(kept.port) && !isPublic(t.s, kept.port) && (await serve(t.name, kept.port))) ports.push(kept.port);
    const port = kept && ports.includes(kept.port) ? kept.port : ports[0];
    is(port ? { url: urlAt(t.name, port), port, made: !!kept?.made && kept.port === port } : null);
    return t;
  }
  async function open() {
    const t = await look();
    if (!t || kept || error) return;
    if (!t.found) return void fail("MagicDNS is off in Tailscale, so phones can't find this machine.", DNS);
    const port = PORTS.find((p) => isFree(t.s, p));
    if (!port) return void fail(`Ports ${PORTS.toSorted((a, b) => a - b).join(", ").replace(/, (\d+)$/, " and $1")} are in use in Tailscale on this machine.`);
    const x = { url: urlAt(t.name, port), port, made: true };
    // Kept before it's on: agentbook stopping meanwhile still knows it for its own.
    keep(x);
    const on = await serve(t.name, port);
    const why = on && (await silent(x.url));
    if (on && !why) return is(x);
    keep(null);
    // The port was free, so nothing else goes with it.
    await run(["serve", `--https=${port}`, "off"]);
    if (why) fail(`${x.url} didn't answer (${why}), so agentbook turned the address off.`);
  }
  async function close() {
    if (!kept?.made) return;
    const { port } = kept;
    const there = async () => {
      const { r, s } = await served();
      return { r, here: s && leading(s).includes(port), paths: Object.entries(s?.Web || {}).flatMap(([at, w]) => (portOf(at) === port ? Object.keys(w?.Handlers || {}) : [])) };
    };
    error = link = null;
    const was = await there();
    if (was.here === null) return void fail(unread(was.r));
    // Its person can have something else on the same port, at a path of its own.
    if (was.here) await run(["serve", `--https=${port}`, ...(was.paths.length > 1 ? ["--set-path=/"] : []), "off"]);
    if ((await there()).here !== false) return void fail(`Tailscale didn't turn the address off. Turn port ${port} off in Tailscale.`);
    is(null);
  }

  const act = (f: () => Promise<unknown>) =>
    inTurn(f).then(
      () => now(),
      (e) => (fail(e.message), now()),
    );
  return {
    now,
    look: () => (opening ? Promise.resolve(now()) : act(look)),
    async open() {
      if (opening) return now();
      opening = true;
      await act(open);
      opening = false;
      if (error) log(error);
      return now();
    },
    async close() {
      await act(close);
      if (error) log(error);
      return now();
    },
  };
}
