// Where a machine runs, when that's a cloud provider's VM: what it says of itself (plugin/shared/where.ts), in its info,
// and what a hub makes of one whose agentbook-cli is too old to say (server/api/machines.ts's runsOn).

// `kind`: the provider, as its connector's kind ("boat", "exe", "sprites"). `sandbox`: which VM there, when known.
export interface RunsOn {
  kind: string;
  sandbox?: string;
}
// The home folder each provider's own image gives its user. boat's (/home/user) is anyone's, so it isn't here.
const HOMES: Record<string, string> = { "/home/sprite": "sprites", "/home/exedev": "exe" };
export const cloudByHome = (home: string | null | undefined): string | null => HOMES[String(home || "").replace(/\/$/, "")] || null;
