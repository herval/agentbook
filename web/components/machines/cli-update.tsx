// What a machine's agentbook-cli says of updating itself (plugin/cli/update.ts), in the same words on your Machines tab
// and on the Updates card in Settings: the version it runs, and how it stands with the newest. One that follows main
// (`agentbook-cli update main` there, or alpha releases, where one of agentbook's apps runs it) is told apart by commit,
// as main's commits share versions.
import type { ReactNode } from "react";
import { post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import { toast } from "../../lib/toast.ts";
import type { MachineRow } from "../../lib/types.ts";

const onMain = (u?: { track?: string } | null) => u?.track === "main";
// Why one isn't updated from here, as its agentbook-cli says it ("it runs from a folder someone develops in").
const whyNot = (why?: string) => (why ? `${why.replace(/^it(?:'s)? /, "").replace(/^./, (c) => c.toUpperCase())}.` : null);

export interface UpdateSays {
  version: ReactNode;
  // Where an update takes it: a version, or main's commit.
  to: string;
  end: ReactNode;
  note: ReactNode;
  // It tried and couldn't: why.
  failed: string | null;
  // Whether one is taken from here.
  can: boolean;
}

// `press`: the button that updates it, with what it says.
export function updateSays(m: Pick<MachineRow, "name" | "online" | "cli" | "update">, press: (label: string) => ReactNode): UpdateSays {
  const u = m.update;
  const to = !u ? "" : onMain(u) && u.head ? `main's ${u.head.slice(0, 7)}` : u.to || "";
  const version = m.cli ? (
    <code>
      {m.cli.replace(/^v/, "")}
      {onMain(u) && u?.commit ? ` · main ${u.commit.slice(0, 7)}` : ""}
    </code>
  ) : null;
  const can = !!m.online && (u?.mode === "auto" || u?.mode === "ask");
  const says = (end: ReactNode = null, note: ReactNode = null, failed: string | null = null): UpdateSays => ({ version, to, end, note, failed, can });
  if (!m.cli || !u) return says(null, `Too old to update from here: update on ${m.name} (docs/install.md).`);
  if (u.state === "updating") return says(`Updating to ${to}`);
  if (u.mode === "none" && u.alpha === false) return says("Updates with the app");
  if (u.mode === "none") return says("Not updated from here", whyNot(u.why));
  if (u.state === "failed") return says(null, null, u.error || `${m.name} gave no reason.`);
  if (u.state === "behind" && u.mode === "off")
    return says(
      `${to} is out`,
      <>
        Updates are off. To turn updates on, run <code>agentbook-cli update auto</code> on {m.name}.
      </>,
    );
  if (u.state === "behind") return says(can ? press(`Update to ${to}`) : null);
  return says(u.mode === "off" ? "Up to date, updates off" : "Up to date", u.checked?.error ? `Couldn't check ${agoText(u.checked.at)}: ${u.checked.error}` : null);
}

export async function updateCli(name: string) {
  const r = await post<{ started?: boolean }>(`/api/machines/${encodeURIComponent(name)}/update`, {});
  if (r.ok) toast(r.data.started === false ? `${name} is up to date already.` : `${name} is updating, and back in a moment.`);
}

// Alpha releases, where one of agentbook's apps runs agentbook: each commit on main as it's pushed, or the app's
// versions alone. -> whether it took.
export async function setAlpha(m: Pick<MachineRow, "name" | "cli">, on: boolean): Promise<boolean> {
  const r = await post(`/api/machines/${encodeURIComponent(m.name)}/alpha`, { on });
  // Off goes back to nothing: what runs there stays until the app has a newer one.
  if (r.ok && !on) toast(`${m.name} stays on ${m.cli?.replace(/^v/, "")} until the app's next release.`);
  return r.ok;
}
