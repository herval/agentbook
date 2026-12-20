// One of agentbook's programs on the internet, through Tailscale Funnel: the bot server (design/bots.md, "The bot
// server") and the app server (design/connected-apps.md). agentbook runs the tailscale command itself, and only for the
// program's own port. It takes a port of this machine's Tailscale name that has nothing on it, turns on one route, reads
// back that it's as asked, and turns off only that one. It never resets anything: Tailscale keeps every other address of
// this machine's in the same settings. What it can't read it says it can't: it never takes that for nothing being there.

import { execFile } from "node:child_process";
import fs from "node:fs";
import type { Opened } from "../shared/connected-apps/process.ts";

// The ports Funnel can have: 443 last, as the one something else most likely wants.
const ALL_PORTS = [8443, 10000, 443];
const BINS = ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale", "/usr/bin/tailscale"];
const bin = () => process.env.AGENTBOOK_TAILSCALE || BINS.find((b) => fs.existsSync(b)) || "tailscale";

interface Ran {
  ok: boolean;
  out: string;
  // What it said beside its answer: a warning (its version isn't its daemon's), or why it failed.
  err: string;
  missing: boolean;
}
const run = (args: string[], ms = 20e3): Promise<Ran> =>
  new Promise((resolve) => {
    const child = execFile(bin(), args, { timeout: ms, maxBuffer: 4 * 1024 * 1024 }, (e, stdout, stderr) => resolve({ ok: !e, out: String(stdout), err: String(stderr), missing: (e as NodeJS.ErrnoException)?.code === "ENOENT" }));
    // A question it would ask gets no answer.
    child.stdin?.end();
  });
interface Served {
  TCP?: Record<string, { TCPForward?: string } | null>;
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>;
  AllowFunnel?: Record<string, boolean>;
  // What a tailscale command open in a terminal serves meanwhile.
  Foreground?: Record<string, Served>;
}
export type { Opened };
const isObject = (x: unknown): x is object => !!x && typeof x === "object" && !Array.isArray(x);
// What it answered, or undefined when that isn't an object.
function json<T extends object>(r: Ran): T | undefined {
  try {
    const x = JSON.parse(r.out);
    return isObject(x) ? (x as T) : undefined;
  } catch {
    return undefined;
  }
}
const portOf = (at: string) => Number(at.slice(at.lastIndexOf(":") + 1));
const ASLEEP = "Tailscale isn't running on this machine, or isn't signed in.";

// `name`: what its lines in the log begin with. `who`: who calls there, in what its person reads. `ports`: the ones it may
// take, the first that's free. `again`: how its person tries again, after Tailscale's approval (`approved`) or when it's
// in doubt (`doubt`), and how it's opened again (`reopen`).
export interface AddressOptions {
  log: (line: string) => void;
  name?: string;
  who?: string;
  ports?: number[];
  again?: { approved: string; doubt: string; reopen: string };
}
const SWITCH = { approved: "then turn the address on again", doubt: "Turn the address off and on again.", reopen: "Turn the address off and on here to open the port again." };
export function createPublicAddress({ log, name: label = "bots", who = "Bots", ports: PORTS = ALL_PORTS, again = SWITCH }: AddressOptions) {
  let error: string | null = null;
  let link: string | null = null;
  const all = (s: Served): Served[] => [s, ...Object.values(s.Foreground || {}).filter(isObject)];
  // A route to the program, however it's written.
  const leadsThere = (to: string | undefined, target: number) => !!to && new RegExp(`^(https?(\\+insecure)?://)?(127\\.0\\.0\\.1|localhost|\\[::1\\]):${target}(/|$)`).test(to);
  const isPublic = (s: Served, port: number) => all(s).some((x) => Object.entries(x.AllowFunnel || {}).some(([k, v]) => v && portOf(k) === port));
  const isFree = (s: Served, port: number) => all(s).every((x) => !(String(port) in (x.TCP || {})) && !Object.keys(x.Web || {}).some((k) => portOf(k) === port)) && !isPublic(s, port);
  // Every way in to the program from the internet: its port, its path, and whether the port has others.
  const routes = (s: Served, targets: number[]) =>
    all(s).flatMap((x) => [
      ...Object.entries(x.Web || {}).flatMap(([at, w]) => Object.entries(w?.Handlers || {}).filter(([, h]) => targets.some((d) => leadsThere(h?.Proxy, d))).map(([mount]) => ({ port: portOf(at), mount: mount as string | null, alone: Object.keys(w.Handlers!).length === 1 }))),
      ...Object.entries(x.TCP || {}).filter(([, t]) => targets.some((d) => leadsThere(t?.TCPForward, d))).map(([port]) => ({ port: Number(port), mount: null, alone: true })),
    ]).filter((r) => isPublic(s, r.port));
  // What a port of this machine's Tailscale name leads to, as Tailscale has it.
  const leadsTo = (s: Served, port: number) => all(s).flatMap((x) => [...Object.entries(x.Web || {}).filter(([at]) => portOf(at) === port).flatMap(([, w]) => Object.values(w?.Handlers || {}).map((h) => h?.Proxy)), x.TCP?.[port]?.TCPForward]).find(Boolean)?.replace(/^https?(\+insecure)?:\/\//, "");
  const taken = (s: Served) => {
    if (PORTS.length > 1) return `Ports ${PORTS.toSorted((a, b) => a - b).join(", ").replace(/, (\d+)$/, " and $1")}, the ones Tailscale can open, are all in use on this machine.`;
    const to = leadsTo(s, PORTS[0]);
    return `Port ${PORTS[0]} is in use on this machine${to ? `: Tailscale sends the port to ${to}` : ""}.`;
  };
  async function served(): Promise<{ r: Ran; s: Served | null }> {
    const r = await run(["serve", "status", "--json"]);
    if (!r.ok) return { r, s: null };
    // With nothing ever served, it's null.
    return { r, s: r.out.trim() === "null" ? {} : (json<Served>(r) ?? null) };
  }
  const fail = (why: string, l: string | null = null): null => {
    error = why;
    link = l;
    log(`${label}: the public address: ${why}`);
    return null;
  };
  const unread = (r: Ran) => (r.missing ? "Tailscale isn't installed on this machine." : /not running|stopped|logged out|NeedsLogin|failed to connect/i.test(`${r.out}${r.err}`) ? ASLEEP : "Tailscale didn't say what this machine serves, so nothing was changed.");
  async function open(target: number): Promise<Opened | null> {
    error = link = null;
    const { r, s } = await served();
    if (!s) return fail(unread(r));
    const name = json<{ Self?: { DNSName?: string } }>(await run(["status", "--json"]))?.Self?.DNSName?.replace(/\.$/, "");
    if (!name) return fail(ASLEEP);
    // One of the program's own from before, or one with nothing on it.
    const mine = all(s).flatMap((x) => Object.entries(x.Web || {})).find(([at, w]) => PORTS.includes(portOf(at)) && Object.keys(w?.Handlers || {}).length === 1 && leadsThere(w.Handlers!["/"]?.Proxy, target));
    const port = mine ? portOf(mine[0]) : PORTS.find((p) => isFree(s, p));
    if (!port) return fail(taken(s));
    // It prints a link and waits when Funnel isn't allowed on your tailnet yet, so it has a while, not forever.
    const did = await run(["funnel", "--bg", `--https=${port}`, `http://127.0.0.1:${target}`], 25e3);
    const after = (await served()).s;
    if (after && routes(after, [target]).some((x) => x.port === port && x.mount === "/")) {
      const url = `https://${name}${port === 443 ? "" : `:${port}`}`;
      log(`${label}: on the internet at ${url}`);
      return { port, url, target };
    }
    if (!after || isPublic(after, port)) {
      // It can't be read, or the port is open some way that isn't known here. The port was free, or the program's own, so this
      // closes nothing else. Unless it's seen to be gone, it counts as on.
      await run(["funnel", `--https=${port}`, "off"]);
      const now = (await served()).s;
      if (now && !isPublic(now, port)) return fail("Tailscale didn't confirm the address opened, so agentbook turned the address off.");
      fail(`Tailscale doesn't say whether the address is open. ${again.doubt}`);
      return { port, url: `https://${name}${port === 443 ? "" : `:${port}`}`, target };
    }
    const said = `${did.out}\n${did.err}`;
    const asks = /https:\/\/login\.tailscale\.com\/[^\s"'<>]+/.exec(said)?.[0] || null;
    if (asks) return fail(`Tailscale wants your approval first. Approve, ${again.approved}.`, asks);
    if (/access denied|denied|permission/i.test(said)) return fail("Tailscale doesn't let agentbook open addresses on this machine.");
    return fail(`Tailscale didn't open the address: ${said.trim().split("\n").pop()?.slice(0, 200) || "no reason given"}.`);
  }
  // Turned off: every way in to the program, where it is and where it was when the address was turned on, and nothing else
  // on its port. -> whether none is left. `still`: asked as its turn comes, whether to.
  async function close(was: Opened | null, target: number, still: () => boolean): Promise<boolean> {
    if (!still()) return false;
    error = link = null;
    const targets = [...new Set([target, ...(was ? [was.target] : [])])];
    const { r, s } = await served();
    if (r.missing && !was) return true;
    if (!s) return !!fail(`${unread(r).replace(/, so nothing was changed\.$/, ".")} The address may still be open.`);
    for (const x of routes(s, targets)) if (x.mount) await run(["funnel", `--https=${x.port}`, ...(x.alone ? [] : [`--set-path=${x.mount}`]), "off"]);
    const after = (await served()).s;
    const left = after && routes(after, targets);
    if (!left) return !!fail("Tailscale didn't say what this machine serves now. The address may still be open.");
    if (left.length) return !!fail(`The address is still open on port ${left[0].port}. Turn that port off in Tailscale.`);
    log(`${label}: off the internet`);
    return true;
  }
  // One at a time: each reads what's there, then changes it.
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(f: () => Promise<T>): Promise<T> => {
    const p = turn.then(f, f);
    turn = p.catch(() => {});
    return p;
  };
  return {
    error: () => error,
    link: () => link,
    // Turned on, or not with why (error, link). What it is now is read and kept (`now`, `keep`) inside each turn, so the
    // next one sees it.
    open: (target: number, keep: (x: Opened) => void) =>
      inTurn(async () => {
        const got = await open(target);
        if (got) keep(got);
      }),
    // Turned off, or still on with why (error).
    close: (now: () => Opened | null, target: number, keep: (x: null) => void, still = () => true) =>
      inTurn(async () => {
        if (await close(now(), target, still)) keep(null);
      }),
    // Whether it's still as it was turned on, as the program comes up: said when it isn't, never changed.
    recheck: (now: () => Opened | null, target: number): Promise<void> =>
      inTurn(async () => {
        const was = now();
        const { r, s } = await served();
        if (!was) {
          const open = s && routes(s, [target])[0];
          if (open) fail(`Port ${open.port} is open in Tailscale, though the address is off here. Turn the address on, then off, to close the port.`);
          return;
        }
        if (!s) return void fail(unread(r).replace(/, so nothing was changed\.$/, "."));
        if (was.target !== target && routes(s, [was.target]).length) return void fail(`${who} answer on port ${target} now, and the address still leads to port ${was.target}. ${again.doubt}`);
        if (!routes(s, [target]).some((x) => x.port === was.port && x.mount === "/")) return void fail(`The address was turned off in Tailscale. ${again.reopen}`);
        error = link = null;
      }),
  };
}
export type PublicAddress = ReturnType<typeof createPublicAddress>;
