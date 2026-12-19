// A yellow strip under the top bar, on every screen, while a machine of yours runs an older agentbook than it could:
// a newer one is out for it, as it says itself (plugin/cli/update.ts, updateInfo's `behind`), or it tried to update
// and couldn't (`failed`). It links to your Machines tab, at that machine when it's one, where Update is.
// Not for one that's off (it updates once it's back), one updating now, or one that isn't updated from here at all
// (`mode: none`: a folder someone develops in, a seat its owner updates): nothing on the Machines tab would fix those.
// One that follows main counts once main has a newer version, not at each commit, which it's behind most of the time.
// ✕ hides it on this browser until what's behind changes: another machine, another version, or one failing.
import { olderVersion, isVersion } from "../../../plugin/shared/versions.ts";
import { usePref } from "../../lib/hooks.ts";
import { personHref, useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import type { MachineRow } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";

export interface Behind {
  name: string;
  // The version it runs, when it says one.
  from: string | null;
  to: string;
  failed: boolean;
}

export function machinesBehind(machines: MachineRow[] | undefined): Behind[] {
  const out: Behind[] = [];
  for (const m of machines || []) {
    const u = m.update;
    if (!m.mine || !m.online || !u || u.mode === "none" || !isVersion(u.to)) continue;
    if (u.state !== "behind" && u.state !== "failed") continue;
    const v = m.cli?.replace(/^v/, "");
    const from = isVersion(v) ? v : null;
    if (u.track === "main" && u.state === "behind" && from && !olderVersion(from, u.to)) continue;
    out.push({ name: m.name, from, to: u.to, failed: u.state === "failed" });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const listed = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

export function UpdateBanner() {
  const me = useApp((s) => s.me?.username);
  const machines = useApp((s) => s.data?.machines);
  const route = useRoute();
  const [hidden, setHidden] = usePref("updateBannerHidden", "");
  const behind = machinesBehind(machines);
  const key = behind.map((b) => `${b.name}@${b.to}${b.failed ? "!" : ""}`).join(",");
  // Your Machines tab says it on each machine's row, with Update in its panel.
  const onMachines = route.name === "person" && route.id === me && route.tab === "machines";
  if (!me || !behind.length || hidden === key || onMachines) return null;
  const one = behind.length === 1 ? behind[0] : null;
  const href = personHref(me, "machines") + (one ? `?machine=${encodeURIComponent(one.name)}` : "");
  const failed = behind.some((b) => b.failed);
  return (
    <div className="update-banner" data-update-banner role="region" aria-label="agentbook updates">
      <div className="update-banner-in">
        <Icon name={failed ? "alert" : "sync"} />
        <p>
          {!one ? (
            <>
              <b>{behind.length} of your machines</b> run an older agentbook: {listed(behind.map((b) => b.name))}.
            </>
          ) : one.failed ? (
            <>
              <b>{one.name}</b> couldn't update to agentbook {one.to}.
            </>
          ) : (
            <>
              <b>{one.name}</b> runs {one.from ? `agentbook ${one.from}` : "an older agentbook"}, and {one.to} is out.
            </>
          )}
        </p>
        <a className="btn btn--sm btn--dark" href={href}>
          Go to Machines
        </a>
        <button className="install-x" type="button" aria-label="Hide until there's a newer version" title="Hide until there's a newer version" onClick={() => setHidden(key)}>
          <Icon name="x" />
        </button>
      </div>
    </div>
  );
}
