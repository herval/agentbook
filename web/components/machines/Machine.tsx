// Parts of a machine of yours, for its panel on the Machines tab (people/MachinesTab.tsx, MachinePanel.tsx): the cloud
// sandbox it runs in, with what it costs and, for one agentbook made, its image and secrets; a shared machine's people,
// and your secrets on a seat of one; and the machines shared with you (BoxInvites). Each is rows (people/SetRows.tsx).
import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { post } from "../../lib/api.ts";
import { signMachine } from "../../lib/passkeys.ts";
import { connectorsHref, go, machineHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import { cloudOf } from "../../lib/images.ts";
import type { CloudView, ImageSummary } from "../../lib/images.ts";
import type { BoxRow, MachineBoxes, MachineUsage, MachineView } from "../../lib/types.ts";
import { Cmd } from "../ModalForm.tsx";
import { SureButton } from "../people/Settings.tsx";
import { SetRow, SetRows, SetSwitch } from "../people/SetRows.tsx";
import { UpdateButton } from "./Image.tsx";
import { Opt } from "./Opt.tsx";
import { boatDollars, day, machineTime } from "./words.ts";

const enc = encodeURIComponent;
// A machine, as /api/machines/<name> has it: what the chrome's row has, and how its agentbook-cli updates itself, a
// shared machine's seat and people, your secrets on a seat, and whether git there signs in to GitHub as you.
export type MachineFull = Omit<MachineView, "people" | "agents" | "cloud"> & {
  agents?: number;
  update?: { mode?: string; state?: string; to?: string; at?: string; error?: string; why?: string } | null;
  seat?: string | null;
  shares?: boolean;
  secrets?: string[];
  people?: { user: string; state: string; seated?: boolean; machine?: string | null; online?: boolean; at?: string }[];
  cloud?: (CloudView & { github?: boolean; github_connected?: boolean }) | null;
  // How each kind of agent it runs is doing there, by runtime (its agentbook-cli's driverHealth()): an error is why
  // that kind can't start a thread.
  drivers?: Record<string, { enabled?: boolean; connected?: boolean; installed?: boolean; error?: string | null }>;
};
// What the page does after a change: asks for the machine again.
export type Reload = () => void;

// A button that's off while what it does is under way.
export function Act({ className = "btn btn--sm", disabled = false, title, label, run, children }: { className?: string; disabled?: boolean; title?: string; label?: string; run: () => Promise<unknown>; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={className}
      type="button"
      title={title}
      aria-label={label}
      disabled={disabled || busy}
      onClick={async () => {
        setBusy(true);
        try {
          await run();
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
    </button>
  );
}

// Hands a machine your passkeys: until it has them, it takes nothing that can run something. There's no turning it off.
export function SignButton({ name, then }: { name: string; then: () => void }) {
  return (
    <Act className="btn btn--sm btn--sun" run={async () => (await signMachine(name), then())}>
      Sign
    </Act>
  );
}

// Wake it, link it to a sandbox, unlink it, or turn git's GitHub sign-in there on or off: then it's read again.
export async function cloudAct(kind: "wake" | "link" | "unlink" | "github", name: string, args: { sandbox?: string; connector?: string; on?: boolean } = {}) {
  if (kind === "github") {
    const r = await post(`/api/machines/${enc(name)}/cloud/github`, { on: !!args.on });
    if (r.ok) toast(args.on ? `git on ${name} signs in to GitHub as you.` : `git on ${name} no longer signs in to GitHub as you.`);
    return r.ok;
  }
  const r = kind === "wake" ? await post<{ on?: boolean }>(`/api/machines/${enc(name)}/wake`, {}) : await post<{ on?: boolean }>(`/api/machines/${enc(name)}/cloud`, kind === "link" ? { connector: args.connector, sandbox: args.sandbox } : {});
  if (r.ok) toast(kind === "wake" ? (r.data?.on ? `${name} is on.` : `Waking ${name}.`) : kind === "link" ? `Linked ${name} to ${args.sandbox}.` : `Unlinked ${name} from the sandbox.`);
  return r.ok;
}

// A secret's name and value, and Add.
function SecretForm({ save }: { save: (name: string, value: string) => Promise<boolean> }) {
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    if (await save(String(fd.get("name") || "").trim(), String(fd.get("value") || ""))) form.reset();
  };
  return (
    <form className="set-form" onSubmit={submit}>
      <input name="name" className="mono" placeholder="NAME" aria-label="Secret name" autoComplete="off" autoCapitalize="characters" spellCheck={false} required />
      <input name="value" type="password" placeholder="Value" aria-label="Value" autoComplete="off" spellCheck={false} required />
      <button className="btn" type="submit">
        Add
      </button>
    </form>
  );
}
function Secrets({ names, save, remove }: { names: string[]; save: (name: string, value: string) => Promise<boolean>; remove: (name: string) => Promise<unknown> }) {
  return (
    <>
      <h4 className="conn-panel-h">Secrets</h4>
      {names.length ? (
        <SetRows>
          {names.map((k) => (
            <SetRow
              key={k}
              mono
              name={k}
              end={
                <SureButton className="btn btn--sm" ask="Remove?" run={() => remove(k)}>
                  Remove
                </SureButton>
              }
            />
          ))}
        </SetRows>
      ) : null}
      <SecretForm save={save} />
    </>
  );
}

// What one on Fly.io cost this month by Fly's own count, and the most it may: at that limit Fly stops it until the month
// ends, so the limit is raised here.
const SPEND_LIMITS = [10, 25, 50, 100];
function MonthLimit({ m, limit: was, reload }: { m: MachineFull; limit: number | null; reload: Reload }) {
  const [set, setSet] = useState<number | null>(null);
  const limit = set ?? was;
  const choices = [...new Set([...SPEND_LIMITS, ...(limit ? [limit] : [])])].sort((a, b) => a - b);
  const pick = async (v: string) => {
    const r = await post<{ limit: number }>(`/api/machines/${enc(m.name)}/cloud/limit`, { dollars: Number(v) });
    if (!r.ok) return;
    setSet(r.data.limit);
    toast(`${m.name} can cost ${boatDollars(r.data.limit)} a month at most.`);
    reload();
  };
  return <SetRow name="Month limit" end={m.cloud?.made ? <Opt className="cloud-opt" name="limit" label="Month limit" face={limit ? `$${limit}` : "None"} value={String(limit ?? "")} options={choices.map((n) => ({ value: String(n), text: `$${n}` }))} onChange={pick} /> : limit ? `$${limit}` : "None"} />;
}

// The sandbox a machine of yours runs in (cloud.ts). Read as it opens: what it cost.
export function MachineSandbox({ m, images, reload, unlinked }: { m: MachineFull; images: ImageSummary[]; reload: Reload; unlinked: () => void }) {
  const usage = useUsage(m);
  const c = m.cloud;
  if (!c) return null;
  const words = cloudOf(c.kind);
  const img = images.find((i) => i.id === c.image) || null;
  const behind = !!img?.built && c.v != null && c.v < img.built;
  // Its image's, on boat: what came from it, and the secrets set there.
  const imaged = !!c.made && !words.setup;
  const u = usage?.usage;
  const w = usage?.wallet;
  const s = usage?.spend;
  const secret = async (name: string, value?: string) => {
    const r = await post(`/api/machines/${enc(m.name)}/cloud/secrets`, value === undefined ? { name } : { name, value });
    if (r.ok) {
      if (value !== undefined) toast(`${name} is set for new sessions after the next wake.`);
      reload();
    }
    return r.ok;
  };
  return (
    <>
      <SetRows>
        {c.sandbox !== m.name || !c.made ? (
          <SetRow
            name="Name"
            end={
              <>
                <code>{c.sandbox}</code>
                {c.made ? null : <Act run={async () => (await cloudAct("unlink", m.name), unlinked(), reload())}>Unlink</Act>}
              </>
            }
          />
        ) : null}
        {usage?.error ? <SetRow name="This month" note={usage.error} /> : null}
        {s ? <SetRow name="This month" end={s.spent == null ? "Not counted yet" : boatDollars(s.spent)} /> : null}
        {s ? <MonthLimit m={m} limit={s.limit} reload={reload} /> : null}
        {u ? <SetRow name="This month" end={`${machineTime(u.seconds)}, ${boatDollars(u.dollars)}`} /> : null}
        {w && w.hours_left != null ? <SetRow name="Plan" end={`${machineTime(w.hours_left * 3600)} left${w.period_end ? ` until ${day(w.period_end)}` : ""}`} /> : null}
        {w && w.balance != null ? <SetRow name="Wallet" end={boatDollars(w.balance)} note={w.can_start ? null : "boat starts no machine: the plan's hours and the wallet are used up."} /> : null}
        {imaged ? (
          <SetRow
            name="Image"
            sub={c.v ? `v${c.v}` : null}
            end={
              <>
                {img ? <a href={`#/images/${enc(img.id)}`}>{img.name}</a> : "Deleted"}
                {behind ? <UpdateButton name={m.name} disabled={!m.online || !!c.updating} label={`Update to v${img!.built}`} onDone={reload} /> : null}
              </>
            }
            note={behind && !m.online ? `Wake ${m.name} to update.` : null}
          />
        ) : null}
        {imaged ? <SetRow name="Size" end={c.size || "default"} /> : null}
        <SetSwitch name="Sign git in to GitHub" on={!!c.github} change={async (on) => (await cloudAct("github", m.name, { on }), reload())} />
        {c.github && !c.github_connected ? <SetRow name="GitHub" end={<a href={connectorsHref()}>Connect</a>} /> : null}
      </SetRows>
      {c.made && words.setup ? (
        <>
          <h4 className="conn-panel-h">Shell</h4>
          <Cmd text={words.setup.shell(c.sandbox)} />
        </>
      ) : null}
      {imaged ? <Secrets names={c.secrets || []} save={secret} remove={(k) => secret(k)} /> : null}
    </>
  );
}

// Your sandboxes on the cloud connected here, to say which one a machine runs in, when agentbook can't tell: linked,
// agentbook wakes it when something waits for it.
export function PickSandbox({ m, boxes, reload }: { m: MachineFull; boxes: MachineBoxes; reload: Reload }) {
  if (boxes.error) return <p className="auth-err">{boxes.error}</p>;
  return (
    <SetRows>
      {(boxes.list || []).map((x) => (
        <SetRow
          key={x.id}
          name={x.name || x.id}
          sub={x.state}
          end={
            <Act label={`Link ${m.name} to ${x.name || x.id}`} run={async () => (await cloudAct("link", m.name, { sandbox: x.id, connector: boxes.connector }), reload())}>
              Link
            </Act>
          }
        />
      ))}
    </SetRows>
  );
}

// Leave a shared machine you're on (or, `decline`, turn down one shared with you): its Linux user and home there
// are deleted. Says whether it did.
async function leaveBox(id: string, decline: boolean) {
  const r = await post<{ left?: string }>(`/api/boxes/${enc(id)}/leave`, {});
  if (r.ok) toast(decline ? "Declined." : `You left ${r.data.left}.`);
  return r.ok;
}

// On a machine of yours that's set up to be shared (its agentbook-cli runs in a seat there, with the seats helper):
// who's on it, adding someone, and taking them off. Each person has their own Linux user, logins and agentbook-cli
// there; the code is shared. On your seat on someone else's: whose it is, and Leave.
export function MachinePeople({ m, reload, left }: { m: MachineFull; reload: Reload; left: () => void }) {
  const boxes = useApp((s) => s.data?.boxes);
  const s = m.cloud?.shared;
  if (s) {
    const box = (boxes || []).find((b) => b.seat === m.name);
    return (
      <SetRows>
        <SetRow name="Owner" end={s.owner ? `@${s.owner}` : "Unknown"} />
        {s.machine ? <SetRow name="Machine" end={s.machine} /> : null}
        {box ? (
          <SetRow
            name="Your seat"
            note="Leaving deletes your Linux user and home there."
            end={
              <SureButton className="btn btn--sm set-red" ask={`Leave ${s.machine || "this machine"}?`} run={async () => (await leaveBox(box.id, false)) && left()}>
                Leave
              </SureButton>
            }
          />
        ) : null}
      </SetRows>
    );
  }
  const people = m.people || [];
  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const user = String(new FormData(form).get("user") || "")
      .trim()
      .replace(/^@/, "");
    // With a passkey, the server answers with what to sign, and post() signs it and sends it again.
    const r = await post(`/api/machines/${enc(m.name)}/people`, { user });
    if (!r.ok) return;
    toast(r.data.queued ? `@${user} can join once ${m.name} is on.` : `@${user} can join ${m.name} from their profile.`);
    form.reset();
    reload();
  };
  const remove = async (user: string) => {
    const r = await post(`/api/machines/${enc(m.name)}/people`, { user, remove: true });
    if (r.ok) toast(r.data.queued ? `@${user} goes once ${m.name} is on.` : `@${user} is off ${m.name}.`);
    reload();
  };
  return (
    <>
      {people.length ? (
        <SetRows>
          {people.map((p) => (
            <SetRow
              key={p.user}
              name={`@${p.user}`}
              sub={p.state === "joined" ? (p.online ? "Online" : "Joined") : p.seated ? "Invited" : `Invited once ${m.name} is on`}
              end={
                <SureButton className="btn btn--sm" ask="Delete their home there?" run={() => remove(p.user)}>
                  Remove
                </SureButton>
              }
            />
          ))}
        </SetRows>
      ) : null}
      {m.shares ? (
        <>
          <form className="set-form" onSubmit={add}>
            <input name="user" placeholder="@username" aria-label="Username" autoComplete="off" autoCapitalize="off" spellCheck={false} required />
            <button className="btn" type="submit">
              Add
            </button>
          </form>
          <p className="set-foot">People here share the code, the bill on your account, and every thread that isn't Private.</p>
        </>
      ) : (
        <>
          <h4 className="conn-panel-h">To add people, run as root on {m.name}</h4>
          <Cmd text={`agentbook-cli seat share ${m.seat || "your-seat"}`} />
        </>
      )}
    </>
  );
}

// Your own secrets on a seat of a shared machine: their names. A value you type goes to your own agentbook-cli there,
// signed with your passkey, and is kept in your home on that machine, which only you read.
export function SeatSecrets({ m, reload }: { m: MachineFull; reload: Reload }) {
  if (!m.seat) return null;
  const later = () => setTimeout(reload, 600);
  const save = async (name: string, value: string) => {
    const r = await post(`/api/machines/${enc(m.name)}/secrets`, { name, value });
    if (r.ok) toast(r.data.queued ? `${name} is set once ${m.name} is on.` : `${name} is set for new sessions.`);
    if (r.ok) later();
    return r.ok;
  };
  const remove = async (name: string) => {
    await post(`/api/machines/${enc(m.name)}/secrets`, { name });
    later();
  };
  return <Secrets names={m.secrets || []} save={save} remove={remove} />;
}

// The machines someone shared with you, waiting for your yes.
export function BoxInvites() {
  const boxes = useApp((s) => s.data?.boxes);
  const join = async (b: BoxRow) => {
    const r = await post<{ on: string; machine: string }>(`/api/boxes/${enc(b.id)}/join`, {});
    if (!r.ok) return;
    toast(`You're on ${r.data.on}. Sign Claude Code in there next.`);
    go(machineHref(r.data.machine));
  };
  return (boxes || [])
    .filter((b: BoxRow) => b.state === "invited")
    .map((b) => (
      <SetRow
        key={b.id}
        name={b.machine}
        sub={`From @${b.owner || "someone"}`}
        note={b.seated ? null : `Join once ${b.machine} is on.`}
        end={
          <>
            <button className="btn btn--sm" type="button" onClick={() => leaveBox(b.id, true)}>
              Decline
            </button>
            <Act className="btn btn--sm btn--sun" disabled={!b.seated} run={() => join(b)}>
              Join
            </Act>
          </>
        }
      />
    ));
}

export function useUsage(m: MachineFull | null): MachineUsage | null {
  const [usage, setUsage] = useState<MachineUsage | null>(null);
  const asked = useRef(false);
  const cloud = !!m?.cloud && !m.cloud.shared;
  const name = m?.name;
  useEffect(() => {
    if (!cloud || asked.current) return;
    asked.current = true;
    let gone = false;
    fetch(`/api/machines/${enc(name)}/cloud/usage`)
      .then(async (res) => ({ res, d: await res.json().catch(() => ({})) }))
      .then(({ res, d }) => !gone && setUsage({ name, ...(res.ok ? d : { error: d.error || `Couldn't read what ${name} cost (HTTP ${res.status}).` }) }))
      .catch(() => {});
    return () => void (gone = true);
  }, [cloud, name]);
  return usage;
}

export function useBoxes(m: MachineFull | null): [MachineBoxes | null, () => void] {
  const [boxes, setBoxes] = useState<MachineBoxes | null>(null);
  // One that says whose VM it is asks that provider's connector, not whichever comes first.
  const kind = m?.runs_on?.kind;
  const c = m && !m.cloud ? (m.boat || []).find((x) => !x.off && (!kind || (x.kind || "boat") === kind)) : null;
  const name = m?.name;
  useEffect(() => {
    if (!c || boxes) return;
    setBoxes({ name, connector: c.id, list: null, error: null });
    fetch(`/api/machines/${enc(name)}/cloud/sandboxes?connector=${enc(c.id)}`)
      .then(async (res) => ({ res, d: await res.json().catch(() => ({})) }))
      .then(({ res, d }) => setBoxes({ name, connector: c.id, list: res.ok ? d.sandboxes : null, error: res.ok ? null : d.error || `Couldn't list the sandboxes (HTTP ${res.status}).` }))
      .catch(() => {});
  }, [c?.id, name, boxes]);
  return [boxes, () => setBoxes(null)];
}
