// What's on the public internet, for a program that connects to an address someone else gave it: an agent's picture or
// link (server/integrations/web-pictures.ts), a bot's webhook (cli/runtimes/bot/wake.ts). Never this machine, its
// network or its tailnet.

import dns from "node:dns";
import net from "node:net";

// Addresses that aren't the public internet. An IPv4 address written as IPv6 (::ffff:10.0.0.1) counts as itself.
const PRIVATE = new net.BlockList();
const V4: [string, number][] = [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]];
for (const [a, n] of V4) PRIVATE.addSubnet(a, n, "ipv4");
// Every range that embeds an IPv4 address (IPv4-compatible ::/96, SIIT ::ffff:0:0:0/96, NAT64 64:ff9b::/96 and its
// local-use 64:ff9b:1::/48, 6to4 2002::/16, Teredo 2001::/32) could reach loopback, the metadata address or a
// private range on a host that routes it, so it's blocked with the rest; so are discard-only 100::/64 and the
// IETF's special-purpose 2001::/23 (Teredo's among them). Not ::ffff:0:0/96 (IPv4-mapped): BlockList checks every
// IPv4 address against IPv6 rules as that, so it would block them all; V4 covers them.
const V6: [string, number][] = [["::", 96], ["::1", 128], ["::ffff:0:0:0", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8]];
for (const [a, n] of V6) PRIVATE.addSubnet(a, n, "ipv6");
export const isPublic = (address: string) => !!net.isIP(address) && !PRIVATE.check(address, net.isIP(address) === 6 ? "ipv6" : "ipv4");

// A name resolves to its public addresses only, and the connection goes to the address checked here, so a name
// that answers differently the second time (DNS rebinding) can't lead anywhere else.
export function publicLookup(host: string, opts: dns.LookupOptions, cb: (err: NodeJS.ErrnoException | null, address?: string | dns.LookupAddress[], family?: number) => void) {
  dns.lookup(host, { all: true, family: opts?.family || 0 }, (err, list) => {
    if (err) return cb(err);
    const ok = list.filter((a) => isPublic(a.address));
    if (!ok.length) return cb(Object.assign(new Error(`${host} isn't on the public internet.`), { code: "ENOTPUBLIC" }));
    if (opts?.all) cb(null, ok);
    else cb(null, ok[0].address, ok[0].family);
  });
}
