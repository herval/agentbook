import { agentWhere, appName, archivedNow, drivenBy, inCloud, runtimeOfRow, threadLabelled } from "../lib/agents.ts";
import { machineHref } from "../lib/route.ts";
import { useApp } from "../lib/store.ts";
import { statusSubOf } from "../lib/sub-status.ts";
import { liveSubWords, needsYouIn } from "../lib/subs.ts";
import type { LaunchRow, Thread } from "../lib/types.ts";
import { Icon } from "./Icon.tsx";

// The machine a thread runs on, as a pill going to its page; an OpenClaw agent's gateway ("tower"), which agentbook
// reaches through a machine of yours. None for one in a cloud, whose Cloud pill says where.
// Its `thread`: a thread, or one starting (a launch).
export function MachineChip({ thread: s }: { thread: Pick<Thread, "agent" | "machine" | "cloud" | "rt" | "mine"> }) {
  if (inCloud(s)) return null;
  const w = agentWhere(s.agent);
  const name = w.machine || s.machine;
  if (!name) return null;
  const face = (
    <>
      <Icon name="laptop" />
      <span>{name}</span>
    </>
  );
  if (w.via)
    return (
      <span className="chip chip--machine" title={`On OpenClaw's gateway ${name}, which agentbook reaches through ${w.via}`}>
        {face}
      </span>
    );
  if (s.mine === false)
    return (
      <span className="chip chip--machine" title={`Runs on ${name}`}>
        {face}
      </span>
    );
  return (
    <a className="chip chip--machine" href={machineHref(name)} title={`Runs on ${name}`}>
      {face}
    </a>
  );
}

export function LiveChip({ sub }: { sub: Thread | LaunchRow | null }) {
  return (
    <span className="chip chip--live" title={sub ? liveSubWords(sub, threadLabelled(sub)) : undefined}>
      <i className="pulse" />
      Live
    </span>
  );
}

// `idle`: whether one that's idle says so. Where most rows are, the chip is only noise (a compact feed).
export function StatusChip({ thread: s, idle = true }: { thread: Thread; idle?: boolean }) {
  const sub = useApp((st) => statusSubOf(s, st));
  if (s.offline && s.effective !== "done" && !s.finished)
    return (
      <span className="chip chip--off" title={`${s.machine || "The machine"} is off: what it's doing now shows once it's back`}>
        Off
      </span>
    );
  if (s.effective === "needs" || (sub && needsYouIn(sub)))
    return (
      <span className="chip chip--sun" title={sub ? `${threadLabelled(sub) || "A subthread"} needs you` : undefined}>
        Needs you
      </span>
    );
  if (s.effective === "working" || sub) return <LiveChip sub={sub} />;
  if (s.effective === "waiting") return <span className="chip">Waiting</span>;
  if (archivedNow(s))
    return (
      <span className="chip" title="Archived: writing to it picks it back up">
        Archived
      </span>
    );
  if (s.finished)
    return (
      <span className="chip chip--done" title="Planned work is done. Writing to it picks it back up.">
        <Icon name="check" />
        Done
      </span>
    );
  if (!idle) return null;
  // One that's asleep or ended is idle too: writing to it wakes it, or picks it back up.
  if (s.effective === "done")
    return (
      <span className="chip" title={s.asleep ? `${s.sleep_reason ? `${s.sleep_reason}, so the process stopped` : "The process stopped"}. The conversation is kept: writing to it wakes it.` : undefined}>
        Idle
      </span>
    );
  return <span className="chip">Idle</span>;
}

// Where a session runs, when it isn't obvious: in the background (no terminal), or in a terminal that
// gets what you send only between turns.
export function WhereChip({ thread: s }: { thread: Thread }) {
  // The first time agentbook reads it, its conversation and steps are still being copied over.
  if (s.rt?.syncing)
    return (
      <span className="chip chip--sync" title={`Copying its conversation and steps from ${s.rt.name}`}>
        <i className="pulse" />
        Syncing
      </span>
    );
  if (s.effective === "done" || s.offline) return null;
  const rt = s.rt;
  if (rt?.kind === "cloud")
    return (
      <span className="chip" title={runtimeOfRow(s).placeWords?.chip}>
        Cloud
      </span>
    );
  if (rt?.kind === "background")
    return (
      <span className="chip" title="Runs in the background, with no terminal of its own">
        Background
      </span>
    );
  if (rt?.remote)
    return (
      <span className="chip" title={`Runs in ${rt.name}'s cloud, not on your machines`}>
        Cloud
      </span>
    );
  if (drivenBy(s) || s.channel || s.pipeline) return null;
  if (appName(s))
    return (
      <span className="chip" title={`Runs in ${s.app === "desktop" ? "Claude Desktop" : appName(s)}: what you send reaches it when its turn ends`}>
        In {appName(s)}
      </span>
    );
  return (
    <span className="chip" title="Runs in a terminal without agentbook's channel: what you send reaches it when its turn ends">
      In a terminal
    </span>
  );
}
