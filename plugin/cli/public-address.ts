// One of agentbook's programs on the internet, through Tailscale Funnel: the bot server (design/bots.md, "The bot
// server") and the app server (design/connected-apps.md). agentbook runs the tailscale command itself, and only for the
// program's own port. It takes a port of this machine's Tailscale name that has nothing on it, turns on one route, reads
// back that it's as asked, and turns off only that one (tailscale.ts).

import type { Opened } from "../shared/connected-apps/process.ts";
import { all, APPROVAL, approvalIn, ASLEEP, isFree, isPublic, lastLine, leadsThere, onTailnet, portOf, refused, run, served, turns, unread, urlAt } from "./tailscale.ts";
import type { Served } from "./tailscale.ts";

export type { Opened };
// The ports Funnel can have: 443 last, as the one something else most likely wants.
const ALL_PORTS = [8443, 10000, 443];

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
  const fail = (why: string, l: string | null = null): null => {
    error = why;
    link = l;
    log(`${label}: the public address: ${why}`);
    return null;
  };
  async function open(target: number): Promise<Opened | null> {
    error = link = null;
    const { r, s } = await served();
    if (!s) return fail(unread(r));
    const name = (await onTailnet())?.name;
    if (!name) return fail(ASLEEP);
    // One of the program's own from before, or one with nothing on it.
    const mine = all(s).flatMap((x) => Object.entries(x.Web || {})).find(([at, w]) => PORTS.includes(portOf(at)) && Object.keys(w?.Handlers || {}).length === 1 && leadsThere(w.Handlers!["/"]?.Proxy, target));
    const port = mine ? portOf(mine[0]) : PORTS.find((p) => isFree(s, p));
    if (!port) return fail(taken(s));
    // It prints a link and waits when Funnel isn't allowed on your tailnet yet.
    const did = await run(["funnel", "--bg", `--https=${port}`, `http://127.0.0.1:${target}`], { ms: 25e3, until: APPROVAL });
    const after = (await served()).s;
    if (after && routes(after, [target]).some((x) => x.port === port && x.mount === "/")) {
      const url = urlAt(name, port);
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
      return { port, url: urlAt(name, port), target };
    }
    const asks = approvalIn(did);
    if (asks) return fail(`Tailscale wants your approval first. Approve, ${again.approved}.`, asks);
    if (refused(did)) return fail("Tailscale doesn't let agentbook open addresses on this machine.");
    return fail(`Tailscale didn't open the address: ${lastLine(did)}.`);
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
  const inTurn = turns();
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
