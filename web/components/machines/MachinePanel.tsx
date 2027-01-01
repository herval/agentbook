// A machine of yours, opened from its row on the Machines tab (people/MachinesTab.tsx): what waits for you there, how it's
// doing, its role, what it has, and what it is, as rows; and at the foot, what takes it off your agentbook. What it lets
// this page do (Access), what it did with what it was asked (Activity), what waits for it, the sandbox it runs in and
// the people on it are steps of the same modal, each at an address of its own (?machine=<name>&open=<step>).
import { useState } from "react";
import type { ReactNode } from "react";
import { isLocalhost } from "../../../plugin/shared/hosts.ts";
import { post } from "../../lib/api.ts";
import { tildeOn } from "../../lib/agents.ts";
import { agoText, plural } from "../../lib/format.ts";
import { threadHref } from "../../lib/route.ts";
import { cloudOf } from "../../lib/images.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { AuditLine, DeviceRow } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import { ModalHead } from "../ModalForm.tsx";
import { LeaveButton } from "../people/Machines.tsx";
import { SetNeeds, SetRow, SetRows } from "../people/SetRows.tsx";
import type { RowState } from "../people/SetRows.tsx";
import { Act, MachinePeople, MachineSandbox, PickSandbox, SeatSecrets, SignButton, useBoxes } from "./Machine.tsx";
import type { MachineFull, Reload } from "./Machine.tsx";
import { UnlinkMachine, leaveWord } from "./UnlinkMachine.tsx";
import type { CloudView } from "../../lib/images.ts";
import type { MachineRow } from "../../lib/types.ts";
import { OUTCOME, kindWords } from "./words.ts";

const enc = encodeURIComponent;
const STEPS = ["access", "activity", "waiting", "sandbox", "people"] as const;
export type Step = (typeof STEPS)[number];
export const isStep = (t: unknown): t is Step => STEPS.includes(t as Step);

// Something there waits for you: what its row in the list says of it (`short`), and in its panel what, why and the
// button that fixes it.
export interface Need {
  key: string;
  short: string;
  tone?: RowState["tone"];
  name: ReactNode;
  note?: ReactNode;
  act?: ReactNode;
}

// Whether a machine has people on it: a seat on someone's shared machine, one you share, or one with people.
const hasPeople = (m: MachineFull) => !!(m.cloud?.shared || m.shares || m.people?.length || m.seat);

// Who it takes commands from.
const whose = (m: MachineFull, me?: string) => (!m.gate?.owner || m.gate.owner === me ? "Only you" : `Only @${m.gate.owner}`);

// `m`: what it answered itself; null while that's asked, or for one this page only knows the name of. `rows` and `facts`:
// what its row on the tab worked out already. `leave`: how it goes off your agentbook: a step of its own for one in a
// cloud's VM, which can go with it.
export function MachinePanel({ name, m, needs, rows, facts, device, cloud, runsOn, vm, step, to, onClose, reload, gone }: {
  name: string;
  m: MachineFull | null;
  needs: Need[];
  rows: ReactNode;
  facts: ReactNode;
  device: DeviceRow | null;
  cloud: CloudView | null;
  runsOn: MachineRow["runs_on"];
  vm: boolean;
  step: Step | null;
  to: (s: Step | null) => void;
  onClose: () => void;
  reload: Reload;
  gone: () => void;
}) {
  const images = useApp((s) => s.data?.images) || [];
  const me = useApp((s) => s.me?.username);
  const [leaving, setLeaving] = useState(false);
  const [boxes, unlinked] = useBoxes(m);
  const nav = { onClose, onBack: () => to(null) };
  if (leaving) return <UnlinkMachine name={name} d={device} m={m} cloud={cloud} runsOn={runsOn} done={gone} onClose={onClose} onBack={() => setLeaving(false)} />;

  // Not for your seat on someone else's machine: the sandbox is theirs to link and to set.
  const box = m && !m.cloud?.shared && (m.cloud || boxes?.error || boxes?.list?.length) ? cloudOf((m.cloud || m.runs_on)?.kind).tab : null;
  const people = m && hasPeople(m) ? (m.cloud?.shared ? "Your seat" : "People") : null;
  const audit = m?.audit || [];
  const refused = audit.filter((l) => l.outcome === "refused").length;
  const body = (title: string, children: ReactNode) => (
    <>
      <ModalHead title={title} {...nav} />
      <div className="modal-body conn-panel" aria-label={title}>
        {children}
      </div>
    </>
  );
  if (m && step === "access") return body("Access", <Access m={m} reload={reload} />);
  if (m && step === "activity") return body("Activity", <Activity m={m} />);
  if (m && step === "waiting") return body("Waiting", <Waiting m={m} reload={reload} />);
  if (m && step === "sandbox" && box) return body(m.cloud ? box : `Which one does ${name} run in?`, m.cloud ? <MachineSandbox m={m} images={images} reload={reload} unlinked={unlinked} /> : <PickSandbox m={m} boxes={boxes!} reload={reload} />);
  if (m && step === "people" && people)
    return body(
      people,
      <>
        <MachinePeople m={m} reload={reload} left={gone} />
        <SeatSecrets m={m} reload={reload} />
      </>,
    );

  const goes = (device || cloud?.made) && vm ? (
    <button className="btn set-red" type="button" onClick={() => setLeaving(true)}>
      {leaveWord(device, m, cloud)}
    </button>
  ) : device ? (
    <LeaveButton d={device} done={gone} />
  ) : null;
  return (
    <>
      <ModalHead mark={<Icon name={cloud || runsOn ? "cloud" : "laptop"} />} title={name} onClose={onClose} />
      <div className="modal-body conn-panel" aria-label={name}>
        {needs.length ? (
          <SetNeeds>
            {needs.map((n) => (
              <SetRow key={n.key} name={n.name} note={n.note} end={n.act} />
            ))}
          </SetNeeds>
        ) : null}
        <SetRows>
          {rows}
          {m ? <SetRow name="Access" end={m.gate ? whose(m, me) : null} open={() => to("access")} /> : null}
          {m ? <SetRow name="Activity" end={refused ? <span className="mc-bad">{refused} refused</span> : audit.length || null} open={() => to("activity")} /> : null}
          {m?.waiting?.length ? <SetRow name="Waiting" end={m.waiting.length} open={() => to("waiting")} /> : null}
          {box ? <SetRow name={box} end={m?.cloud ? null : "Not linked"} open={() => to("sandbox")} /> : null}
          {people ? <SetRow name={people} end={m?.people?.length || null} open={() => to("people")} /> : null}
          {facts}
        </SetRows>
      </div>
      {goes ? <footer className="modal-f">{goes}</footer> : null}
    </>
  );
}

// The folders a gate opens, as their roots: a folder inside another on its list adds nothing, since the gate counts
// all of a listed folder's insides as in it (plugin/cli/gate.ts, inside()). Each root, with how many of the list it
// covers.
// The gate shortens what's inside its home folder to ~/…, but not the home folder itself: that's ~ here too.
const inside = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith("/") ? dir : `${dir}/`);
export function folderRoots(shared: string[], home?: string | null): { root: string; covers: number }[] {
  const list = [...new Set(shared.map((p) => (home && inside(p, home) ? `~${p.slice(home.length)}` : p)))];
  const roots = list.filter((p) => !list.some((d) => d !== p && inside(p, d))).sort((a, b) => Number(b === "~") - Number(a === "~") || a.localeCompare(b));
  return roots.map((root) => ({ root, covers: list.filter((p) => p !== root && inside(p, root)).length }));
}

// What its gate turns off, in words: a command's kind, or one of the gate's groups of them.
const GROUPS: Record<string, string> = { post: "Threads", read: "Reading threads", routine: "Flow scripts", group: "Groups", term: "Terminals", chatgpt: "Reading ChatGPT" };
const offWords = (k: string) => GROUPS[k] || kindWords(k);

function Access({ m, reload }: { m: MachineFull; reload: Reload }) {
  const me = useApp((s) => s.me?.username);
  const g = m.gate;
  if (!g) return <p className="set-none">Shows once {m.name} connects.</p>;
  const roots = folderRoots(g.shared, m.home);
  const keys = g.signed?.keys?.length || 0;
  const sites = g.signed?.sites || [];
  return (
    <>
      <SetRows>
        <SetRow name="Commands from" end={whose(m, me)} />
        <SetRow name="Passkey" end={keys ? "Required" : g.server_here ? "Not required" : <SignButton name={m.name} then={reload} />} />
        {sites.length ? (
          <SetRow
            name="Also signed on"
            end={
              <span>
                {sites.map((x, i) => {
                  const name = x.name || x.origin.replace(/^https?:\/\//, "");
                  return (
                    <span key={x.machine || x.origin}>
                      {i ? ", " : ""}
                      {isLocalhost(x.origin) ? (
                        name
                      ) : (
                        <a href={x.origin} target="_blank" rel="noreferrer">
                          {name}
                        </a>
                      )}
                    </span>
                  );
                })}
              </span>
            }
          />
        ) : null}
        <SetRow name="New threads" end={`${g.starts_per_hour} an hour at most`} />
        {g.off?.length ? <SetRow name="Turned off" end={<span>{g.off.map(offWords).join(", ")}</span>} /> : null}
        {g.ask_here?.length ? <SetRow name={`Asks on ${m.name} first`} end={<span>{g.ask_here.map(offWords).join(", ")}</span>} /> : null}
      </SetRows>
      <h4 className="conn-panel-h">Folders</h4>
      {roots.length ? (
        <SetRows>
          {roots.map((r) => (
            <SetRow key={r.root} mono name={tildeOn(m.name, r.root)} end={r.root === "~" ? "Home folder" : r.covers ? `and ${plural(r.covers, "folder")} inside` : null} />
          ))}
        </SetRows>
      ) : (
        <p className="set-none">None shared yet.</p>
      )}
      {g.never?.length ? (
        <>
          <h4 className="conn-panel-h">Kept out</h4>
          <SetRows>
            {g.never.map((f) => (
              <SetRow key={f} mono name={f} />
            ))}
          </SetRows>
        </>
      ) : null}
      <p className="set-foot">
        To change access, run <code>agentbook-cli gate</code> on {m.name}.
      </p>
    </>
  );
}

// A gate's reason, as a sentence: "reached its limit" is "Reached its limit."
const sentence = (s: string) => s.replace(/^./, (c) => c.toUpperCase()).replace(/([^.!?])$/, "$1.");
const SHOWN = 10;

// What it did with the last commands from your pages (its gate's log, newest 100): what was refused and why, the same
// kind for the same reason together, then what ran.
function Activity({ m }: { m: MachineFull }) {
  const me = useApp((s) => s.me?.username);
  const [all, setAll] = useState(false);
  const log = [...(m.audit || [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (!log.length) return <p className="set-none">Nothing yet.</p>;
  const refused = [...log.filter((l) => l.outcome === "refused").reduce((acc, l) => {
    const k = `${l.kind}\n${l.reason || ""}`;
    const had = acc.get(k);
    acc.set(k, had ? { ...had, n: had.n + 1 } : { l, n: 1 });
    return acc;
  }, new Map<string, { l: AuditLine; n: number }>()).values()];
  const rest = log.filter((l) => l.outcome !== "refused");
  const row = (l: AuditLine, key: string, n = 1) => {
    const where = l.root || l.path;
    const [word] = OUTCOME[l.outcome] || [l.outcome];
    const sub = [n > 1 ? `${n} times` : "", l.by && l.by !== me ? `@${l.by}` : "", l.outcome === "ran" || l.outcome === "refused" ? "" : word].filter(Boolean).join(" · ");
    return <SetRow key={key} name={kindWords(l.kind)} sub={sub || null} end={<time dateTime={l.at}>{agoText(l.at)}</time>} note={l.reason && l.outcome !== "ran" ? sentence(l.reason) : where && l.outcome !== "refused" ? <code>{tildeOn(m.name, where)}</code> : null} />;
  };
  return (
    <>
      {refused.length ? (
        <>
          <h4 className="conn-panel-h">Refused</h4>
          <SetRows>{refused.map(({ l, n }) => row(l, `${l.kind}${l.reason}`, n))}</SetRows>
        </>
      ) : null}
      {rest.length ? (
        <>
          {refused.length ? <h4 className="conn-panel-h">Ran</h4> : null}
          <SetRows>{rest.slice(0, all ? undefined : SHOWN).map((l, i) => row(l, String(i)))}</SetRows>
          {rest.length > SHOWN && !all ? (
            <button type="button" className="btn btn--sm mc-all" onClick={() => setAll(true)}>
              Show {rest.length - SHOWN} more
            </button>
          ) : null}
        </>
      ) : null}
    </>
  );
}

// What waits for it: each command with what it says, when it was sent, its thread, and Take back.
function Waiting({ m, reload }: { m: MachineFull; reload: Reload }) {
  const list = m.waiting || [];
  if (!list.length) return <p className="set-none">Nothing waits for {m.name}.</p>;
  return (
    <>
      <SetRows>
        {list.map((c) => (
          <SetRow
            key={c.cid}
            name={c.post ? <a href={threadHref(c.post)}>{kindWords(c.kind)}</a> : kindWords(c.kind)}
            sub={agoText(c.at)}
            note={c.text ? `“${c.text.slice(0, 120)}”` : null}
            end={<TakeBack name={m.name} cid={c.cid} reload={reload} />}
          />
        ))}
      </SetRows>
      {m.online ? null : <p className="set-foot">While {m.name} is off, messages wait a week, starts an hour, stops a minute.</p>}
    </>
  );
}

function TakeBack({ name, cid, reload }: { name: string; cid: string; reload: Reload }) {
  return (
    <Act
      run={async () => {
        const r = await post(`/api/machines/${enc(name)}/commands/${enc(cid)}/cancel`, {});
        if (r.ok) toast("Taken back.");
        reload();
      }}
    >
      Take back
    </Act>
  );
}
