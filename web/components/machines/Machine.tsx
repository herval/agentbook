// Parts of a machine of yours, for its card and sheet on the Machines tab (people/MachinesTab.tsx,
// MachineSheet.tsx): how its agentbook-cli updates; the cloud sandbox it runs in and, for one agentbook made, where it
// came from and its secrets; a shared machine's people and your secrets on a seat of one; whether one takes only what
// you sign (SignState) or is linked to this page's (LinkedState); and the machines shared with you (BoxInvites).
import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import { untilText, signMachine } from "../../lib/passkeys.ts";
import { connectorsHref, go } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import { cloudOf } from "../../lib/images.ts";
import type { CloudView, ImageSummary } from "../../lib/images.ts";
import type { BoxRow, MachineBoxes, MachineUsage, MachineView, Linked } from "../../lib/types.ts";
import { ErrorBox } from "../ErrorBox.tsx";
import { Icon } from "../Icon.tsx";
import { UpdateButton } from "./Image.tsx";
import { Opt } from "./Opt.tsx";
import { boatDollars, day, machineTime } from "./words.ts";

const enc = encodeURIComponent;
// A machine on its page, as /api/machines/<name> has it: what the chrome's row has, and how its agentbook-cli updates
// itself, a shared machine's seat and people, your secrets on a seat, and whether git there signs in to GitHub as you.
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

// A button that stays pressed while what it does is under way, as the old page's `button.disabled = true` did.
export function Act({ className = "btn btn--sm", disabled = false, title, run, children }: { className?: string; disabled?: boolean; title?: string; run: () => Promise<unknown>; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={className}
      type="button"
      title={title}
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

// Whether a machine of yours takes what can run something only when you sign it: Signed; no need, when its server
// is itself (agentbook up); else a button that hands it your passkeys, as it takes nothing that can run something
// until then. There's no turning it off. `then`: what to read again once it's signed.
export function SignState({ name, signs, here, then }: { name: string; signs: boolean; here: boolean; then?: () => void }) {
  if (signs)
    return (
      <span className="chip chip--done sign-chip" title="It takes a start, a message or an Allow only when your passkey signs it">
        <Icon name="key" />
        Signed
      </span>
    );
  if (here)
    return (
      <span className="chip sign-chip" title="It runs its own agentbook page, and takes what that page sends without your passkey">
        Runs its own page
      </span>
    );
  return (
    <Act title="It takes nothing that can run something until it keeps your passkeys" run={async () => (await signMachine(name), then?.())}>
      <Icon name="key" />
      Sign it
    </Act>
  );
}

// Another machine of yours linked to this page's (linked: server/mesh.ts): each takes your passkeys on the other's
// page by itself, as they link or as you first steer it (plugin/cli/page-keys.ts), once. Sign once is how this
// page's machine takes that one's page again after that, once its passkeys there were all taken off.
export function LinkedState({ name, linked, then }: { name: string; linked: Linked; then?: () => void }) {
  return (
    <>
      {linked.why && (
        <span className="chip" title={linked.why}>
          Sends here only
        </span>
      )}
      {linked.signs ? (
        <span className="chip chip--done sign-chip" title={`It takes what you sign on this page${linked.iroh ? ". They talk over iroh, encrypted between the two machines" : ""}`}>
          <Icon name="key" />
          Linked
        </span>
      ) : linked.url ? (
        <span className="chip" title={`${name} takes what you sign on this page once it has your passkeys here, which it takes by itself as they link or as you first steer it from here`}>
          Not yet
        </span>
      ) : (
        <span className="chip" title={`${name} has no page of its own: it takes what you sign on this page, and takes your passkeys here as you first steer it`}>
          No page
        </span>
      )}
      {linked.iroh && !linked.path && linked.why && (
        <span className="chip chip--err" title={`${linked.why}${linked.linked_at ? ` They last linked ${agoText(linked.linked_at)}.` : ""}`}>
          Not connected
        </span>
      )}
      {linked.iroh && linked.path && (
        <span className="chip" title={linked.path === "direct" ? "The two machines reach each other directly, encrypted between them" : "The two machines can't reach each other directly, so what they say goes through the iroh relay, which can't read it"}>
          {linked.path === "direct" ? "Direct" : "Relayed"}
        </span>
      )}
      {!linked.takes && linked.url && (
        <Act title={`So this page's machine takes what you sign on ${name}'s page: it took your passkeys there by itself as they linked, and takes them again, once they were all taken off there, only as you press this`} run={async () => ((await post(`/api/mesh/${encodeURIComponent(name)}/vouch`, {})).ok && toast(`This machine takes what you sign on ${name}'s page now.`), then?.())}>
          <Icon name="key" />
          Sign once
        </Act>
      )}
    </>
  );
}

// What a machine says of updating its own agentbook-cli, under its version, with Update where pressing it does
// something: your passkey signs it, and the machine fetches and checks the release itself. One that says nothing is
// older than updating itself.
export function MachineUpdate({ m, reload }: { m: MachineFull; reload: Reload }) {
  const u = m.update;
  if (!u) return null;
  const to = u.to || "";
  const update = async () => {
    const r = await post<{ started?: boolean }>(`/api/machines/${enc(m.name)}/update`, {});
    if (!r.ok && !r.data.passkey) toast(r.data.error || "Couldn't start the update.");
    if (r.ok) toast(r.data.started === false ? `${m.name} has the newest agentbook-cli already.` : `${m.name} is updating agentbook-cli. It's back in a moment.`);
    reload();
  };
  const button = (label: string) =>
    u.mode === "auto" || u.mode === "ask" ? (
      <>
        {" "}
        <Act disabled={!m.online} run={update}>
          {label}
        </Act>
      </>
    ) : null;
  const line = (text: ReactNode, extra: ReactNode = null) => (
    <>
      <br />
      <small className="muted">{text}</small>
      {extra}
    </>
  );
  if (u.state === "updating") return line(`Updating to ${to} now.`);
  if (u.state === "failed")
    return (
      <ErrorBox
        className="err-box--compact"
        title={`Couldn't update to ${to}`}
        text={u.error || "It didn't say why."}
        actions={
          u.mode === "auto" || u.mode === "ask" ? (
            <Act className="btn btn--sm btn--dark" disabled={!m.online} run={update}>
              <Icon name="sync" />
              Try again
            </Act>
          ) : undefined
        }
      />
    );
  if (u.state === "behind") {
    if (u.mode === "none") return line(`${to} is out. It isn't updated from here: ${u.why || ""}.`);
    if (u.mode === "off")
      return line(
        <>
          {to} is out. Updates are off on it: <code>agentbook-cli update auto</code> there turns them on.
        </>,
      );
    if (u.mode === "ask") return line(`${to} is out. It updates when you say.`, button(`Update to ${to}`));
    return line(`${to} is out: it updates itself once no agent is mid-turn.`, button("Update now"));
  }
  const how = u.mode === "auto" ? "It updates itself" : u.mode === "ask" ? "It updates when you say" : u.mode === "off" ? "Updates are off on it" : "";
  return how || u.at ? line([how, u.at ? `${how ? "last" : "Last updated"} ${agoText(u.at)}` : ""].filter(Boolean).join(", ") + ".") : null;
}

// When boat stops a cloud machine that's on (cloud.ts, "sleeping"): soon once it's idle, late while it's busy.
function MachineSleep({ m }: { m: MachineFull }) {
  const s = m.online ? m.cloud?.sleep : null;
  if (!s) return null;
  if (s.error) return <ErrorBox className="err-box--compact" title="Auto-stop schedule unavailable" text={`agentbook couldn't set when the sandbox stops, so boat's own auto-stop stands. ${s.error}`} />;
  // One that holds itself awake says when it lets go, and only once it's idle (plugin/cli/hold.ts).
  if (!s.until) return s.busy && m.cloud?.kind === "sprites" ? <p className="muted">Busy, so it stays awake</p> : null;
  if (m.cloud?.kind === "sprites")
    return (
      <p className="muted">
        Idle, sleeps at <b>{untilText(s.until)}</b>
      </p>
    );
  return (
    <p className="muted">
      {s.busy ? (
        <>
          Busy, stays up until <b>{untilText(s.until)}</b> at the latest{s.capped ? ", the most boat's free trial allows" : ""}.
        </>
      ) : (
        <>
          Idle, stops at <b>{untilText(s.until)}</b>
        </>
      )}
    </p>
  );
}
function MachineUsageLine({ u }: { u: MachineUsage | null }) {
  if (!u || (!u.usage && !u.error)) return null;
  if (u.error) return <p className="muted">Couldn't read usage. {u.error}</p>;
  const w = u.wallet;
  const left = !w ? "" : w.hours_left != null ? ` Your plan has ${machineTime(w.hours_left * 3600)} left${w.period_end ? ` until ${day(w.period_end)}` : ""}${w.balance != null ? `, and ${boatDollars(w.balance)} in the wallet` : ""}.` : w.balance != null ? ` ${boatDollars(w.balance)} in the wallet.` : "";
  return (
    <p className="muted">
      This month it ran <b>{machineTime(u.usage.seconds)}</b> of {u.usage.size || "default"} machine time, {boatDollars(u.usage.dollars)} at boat's price.{left}
      {w && !w.can_start ? " boat won't start a machine now: the plan's hours and the wallet are used up." : ""}
    </p>
  );
}

// What one on Fly.io cost this month by Fly's own count, and the most it may: at that limit Fly stops it until the month
// ends, so the limit is raised here.
const SPEND_LIMITS = [10, 25, 50, 100];
function MachineSpend({ m, u, reload }: { m: MachineFull; u: MachineUsage | null; reload: Reload }) {
  const [set, setSet] = useState<number | null>(null);
  const s = u?.spend;
  if (!s) return null;
  const limit = set ?? s.limit;
  const choices = [...new Set([...SPEND_LIMITS, ...(limit ? [limit] : [])])].sort((a, b) => a - b);
  const pick = async (v: string) => {
    const r = await post<{ limit: number }>(`/api/machines/${enc(m.name)}/cloud/limit`, { dollars: Number(v) });
    if (!r.ok) return void (r.data.passkey || toast(r.data.error || "Couldn't change the limit."));
    setSet(r.data.limit);
    toast(`${m.name} can cost ${boatDollars(r.data.limit)} a month at most.`);
    reload();
  };
  return (
    <p className="muted cloud-spend">
      {s.spent == null ? (
        "Not counted yet this month"
      ) : (
        <>
          <b>{boatDollars(s.spent)}</b> this month
        </>
      )}{" "}
      {m.cloud?.made ? (
        <Opt className="cloud-opt" name="limit" label="most it can cost" face={limit ? `up to $${limit} a month` : "no limit"} value={String(limit ?? "")} options={choices.map((n) => ({ value: String(n), text: `$${n} a month` }))} onChange={pick} />
      ) : limit ? (
        `up to $${limit} a month`
      ) : null}
    </p>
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
  if (r.ok) toast(kind === "wake" ? (r.data?.on ? `${name} is on.` : `Waking ${name}.`) : kind === "link" ? `agentbook wakes ${name} when you send it something.` : `${name} isn't linked to a sandbox any more.`);
  return r.ok;
}

// The sandbox a machine of yours runs in (cloud.ts): linked, agentbook wakes it when something waits for it. Not
// linked yet, your boat sandboxes to say which one (`boxes`).
export function MachineCloud({ m, usage, boxes, images, deleting, setDeleting, reload, unlinked }: { m: MachineFull; usage: MachineUsage | null; boxes: MachineBoxes | null; images: ImageSummary[]; deleting: boolean; setDeleting: (v: boolean) => void; reload: Reload; unlinked: () => void }) {
  const c = m.cloud;
  const wake = (className = "btn btn--sm") => (
    <Act className={className} run={async () => (await cloudAct("wake", m.name), reload())}>
      Wake it now
    </Act>
  );
  const wakeErr = !m.online && !c?.waking && !!c?.error;
  const state = (c: CloudView) =>
    m.online ? null : c.waking ? (
      <div className="live live--step">
        <i className="pulse" />
        <b>Waking it</b>
        {c.error && <span className="live-n">{c.error}</span>}
      </div>
    ) : c.error ? (
      <ErrorBox title="Couldn't wake this machine" text={c.error} actions={wake("btn btn--sm btn--dark")} />
    ) : null;
  // Your seat on someone else's shared machine: its sandbox is theirs. What it says of waking and sleeping is yours too.
  if (c?.shared)
    return (
      <section className="card box">
        <h3>Sandbox</h3>
        <p className="muted">
          On @{c.shared.owner || "the owner"}'s boat account, with {c.shared.machine || "their machine"}. Stops when idle, and wakes when you send it something.
        </p>
        {state(c)}
        <MachineSleep m={m} />
        {m.online || c.waking || wakeErr ? null : <div className="row-acts">{wake()}</div>}
      </section>
    );
  const words = cloudOf(c?.kind);
  if (c)
    return (
      <>
        <section className="card box">
          <h3>{words.tab}</h3>
          <p className="muted">
            {c.sandbox === m.name ? null : (
              <>
                <code>{c.sandbox}</code> ·{" "}
              </>
            )}
            {words.runs}
          </p>
          {state(c)}
          <MachineSleep m={m} />
          <MachineUsageLine u={usage} />
          <MachineSpend m={m} u={usage} reload={reload} />
          <div className="row-acts">
            {m.online || c.waking || wakeErr ? null : wake()}
            {!c.made && (
              <Act className="btn btn--line btn--sm" run={async () => (await cloudAct("unlink", m.name), unlinked(), reload())}>
                Unlink
              </Act>
            )}
          </div>
          <ul className="rows">
            <li>
              <span className="ico">
                <Icon name="repo" />
              </span>
              <span>
                <b>git there signs in to GitHub as you</b>
                <small>
                  {!c.github ? (
                    "Off: git on it has no GitHub sign-in from agentbook, so it clones only public repos."
                  ) : c.github_connected ? (
                    "With your GitHub connector's sign-in, asked for one git command at a time and never kept on disk. Agents there can clone what that connector reads."
                  ) : (
                    <>
                      On, but you have no GitHub connector: <a href={connectorsHref()}>connect GitHub</a> and git there can clone your private repos.
                    </>
                  )}
                </small>
              </span>
              <Act run={async () => (await cloudAct("github", m.name, { on: !c.github }), reload())}>{c.github ? "Turn off" : "Turn on"}</Act>
            </li>
          </ul>
        </section>
        <MadeMachine m={m} img={images.find((i) => i.id === c.image) || null} deleting={deleting} setDeleting={setDeleting} reload={reload} />
      </>
    );
  const on = (m.boat || []).find((x) => x.id === boxes?.connector);
  // Your account there has none: nothing to say which.
  if (!on || !boxes || boxes.list?.length === 0) return null;
  const where = cloudOf(on.kind);
  return (
    <section className="card box">
      <h3>{where.tab}</h3>
      <p className="muted">If {m.name} runs in {where.one}, say which one: agentbook then wakes it when you send it something, instead of waiting for it.</p>
      {boxes.error ? (
        <p className="auth-err">{boxes.error}</p>
      ) : !boxes.list ? (
        <p className="muted">Reading your {where.them}…</p>
      ) : boxes.list.length ? (
        <ul className="rows">
          {boxes.list.map((x) => (
            <li key={x.id}>
              <span className="ico">
                <Icon name="laptop" />
              </span>
              <span>
                <b>{x.name || x.id}</b>
                <small>
                  <code>{x.id}</code>, {x.state}
                </small>
              </span>
              <Act run={async () => (await cloudAct("link", m.name, { sandbox: x.id, connector: boxes.connector }), reload())}>It runs in this one</Act>
            </li>
          ))}
        </ul>
      ) : (
        null
      )}
    </section>
  );
}

// A cloud machine agentbook made, on its page: where it came from, how its setup or update is going, its secrets,
// and Delete. `img`: its image as the chrome has it (briefly), or null.
export function MadeMachine({ m, img, deleting, setDeleting, reload }: { m: MachineFull; img: ImageSummary | null; deleting: boolean; setDeleting: (v: boolean) => void; reload: Reload }) {
  const c = m.cloud;
  if (!c?.made) return null;
  if (cloudOf(c.kind).setup) return <MadeBySetup m={m} deleting={deleting} setDeleting={setDeleting} reload={reload} />;
  const behind = img?.built && c.v != null && c.v < img.built;
  const setSecret = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const r = await post(`/api/machines/${enc(m.name)}/cloud/secrets`, { name: String(fd.get("name") || "").trim(), value: String(fd.get("value") || "") });
    if (!r.ok) return void toast(r.data.error || "Couldn't set it.");
    toast(`Set on boat. New sessions on ${m.name} get it once agentbook-cli starts again.`);
    form.reset();
    reload();
  };
  const { lack, del } = useDelete(m, deleting, setDeleting, `Deleted ${m.name}, and the sandbox on boat.`);
  return (
    <section className="card box">
      <h3>Made by agentbook</h3>
      <p className="muted">
        From {img ? <a href={`#/images/${enc(img.id)}`}>{img.name}</a> : "an image that's gone"}
        {c.v ? `, v${c.v}` : ", unbuilt"} · {c.size || "default"}.{behind ? ` v${img.built} is built since.` : ""}
      </p>
      {c.updating ? (
        <div className="live live--step">
          <i className="pulse" />
          <b>Updating to v{c.updating}</b>
          <span className="live-n">running the image's script</span>
        </div>
      ) : c.setting ? (
        <div className="live live--step">
          <i className="pulse" />
          <b>Setting itself up</b>
          <span className="live-n">installing what the image has</span>
        </div>
      ) : c.setup_error ? (
        <ErrorBox title="Setup failed" text={c.setup_error} />
      ) : null}
      {behind && (
        <>
          <div className="row-acts">
            <UpdateButton className="btn btn--sm btn--dark" name={m.name} disabled={!m.online || !!c.updating} label={`Update to v${img.built}`} onDone={reload} />
          </div>
          <p className="muted im-note">
            Update installs what's new in v{img.built}, and keeps the work there.{m.online ? "" : " Wake it first."}
          </p>
        </>
      )}
      <h3 className="im-sub">Secrets</h3>
      {c.secrets?.length ? (
        <ul className="rows">
          {c.secrets.map((k) => (
            <li key={k}>
              <span className="ico">
                <Icon name="key" />
              </span>
              <span>
                <b>
                  <code>{k}</code>
                </b>
                <small>The value is on boat, not here.</small>
              </span>
              <Act
                run={async () => {
                  const r = await post(`/api/machines/${enc(m.name)}/cloud/secrets`, { name: k });
                  if (!r.ok) toast(r.data.error || "Couldn't take it away.");
                  reload();
                }}
              >
                Take away
              </Act>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">None set.</p>
      )}
      <SecretForm onSubmit={setSecret} />
      <p className="muted im-note">New sessions get a secret once agentbook-cli starts again, at the next wake or sooner.</p>
      <div className="set-row made-del">
        <p>{lack || (deleting ? `Delete ${m.name}? The sandbox, disk and secrets are deleted from boat. Work that isn't pushed is lost. Threads stay here, ended.` : "Delete this machine: the sandbox and secrets on boat, and the login here.")}</p>
        <button className={`btn btn--sm${deleting ? " btn--dark" : ""}`} type="button" onClick={del}>
          {lack ? "Delete anyway" : deleting ? `Delete ${m.name}` : "Delete"}
        </button>
      </div>
    </section>
  );
}
// Delete, on a second press; and on a third when your hubs lack some of what it did, which the server says (`lack`).
function useDelete(m: MachineFull, deleting: boolean, setDeleting: (v: boolean) => void, done: string) {
  const [lack, setLack] = useState<string | null>(null);
  const del = async () => {
    if (!deleting) return setDeleting(true);
    const r = await post<{ sure?: boolean }>(`/api/machines/${enc(m.name)}/cloud/delete`, lack ? { sure: true } : {}, { quiet: true });
    if (!r.ok && r.data.sure) return setLack(r.data.error);
    setDeleting(false);
    setLack(null);
    if (!r.ok) return void (r.data.passkey || toast(r.data.error || `Couldn't delete ${m.name}.`));
    toast(done);
    go(connectorsHref());
  };
  return { lack, del };
}
// One agentbook made that set itself up (exe.dev's, Fly.io's): how that is going, the code its login waits on (said yes
// to on the relay's page, where it shows the same code), Try again when it stopped, and Delete.
function MadeBySetup({ m, deleting, setDeleting, reload }: { m: MachineFull; deleting: boolean; setDeleting: (v: boolean) => void; reload: Reload }) {
  const c = m.cloud;
  const words = cloudOf(c.kind);
  const { lack, del } = useDelete(m, deleting, setDeleting, `Deleted ${m.name}, and the ${words.tab} on ${words.name}.`);
  return (
    <section className="card box">
      <h3>Made by agentbook</h3>
      <p className="muted">
        Get a shell with <code>{words.setup.shell(c.sandbox)}</code>
      </p>
      {m.online ? null : c.login ? (
        <div className="live live--step">
          <i className="pulse" />
          <a href={c.login.url} target="_blank" rel="noreferrer">
            <b>Say yes to {c.login.code}</b>
          </a>
          <span className="live-n">on agentbook's sign-in page</span>
        </div>
      ) : c.setting ? (
        <div className="live live--step">
          <i className="pulse" />
          <b>Setting itself up</b>
          <span className="live-n">a code to say yes to comes next</span>
        </div>
      ) : c.setup_error ? (
        <ErrorBox
          title="Setup failed"
          text={c.setup_error}
          actions={
            <Act
              className="btn btn--sm btn--dark"
              run={async () => {
                const r = await post(`/api/machines/${enc(m.name)}/cloud/setup`, {});
                if (!r.ok) toast(r.data.error || "Couldn't start it again.");
                reload();
              }}
            >
              <Icon name="sync" />
              Try again
            </Act>
          }
        />
      ) : null}
      <div className="set-row made-del">
        <p>{lack || (deleting ? `Delete ${m.name}? The ${words.tab} and disk are deleted from ${words.name}. Work that isn't pushed is lost. Threads stay here, ended.` : `Delete this machine: the ${words.tab} on ${words.name}, and the login here.`)}</p>
        <button className={`btn btn--sm${deleting ? " btn--dark" : ""}`} type="button" onClick={del}>
          {lack ? "Delete anyway" : deleting ? `Delete ${m.name}` : "Delete"}
        </button>
      </div>
    </section>
  );
}
function SecretForm({ onSubmit }: { onSubmit: (e: FormEvent<HTMLFormElement>) => void }) {
  return (
    <form className="im-add" onSubmit={onSubmit}>
      <input name="name" placeholder="NAME" aria-label="A secret's name" autoComplete="off" autoCapitalize="characters" spellCheck={false} required />
      <input name="value" type="password" placeholder="value" aria-label="Value" autoComplete="off" spellCheck={false} required />
      <button className="btn btn--sm" type="submit">
        <Icon name="plus" />
        Set
      </button>
    </form>
  );
}

// Leave a shared machine you're on (or, `decline`, turn down one shared with you): its Linux user and home there
// are deleted. Says whether it did.
async function leaveBox(id: string, decline: boolean) {
  const r = await post<{ left?: string }>(`/api/boxes/${enc(id)}/leave`, {});
  if (!r.ok) return void toast(r.data.error || "Couldn't leave it.");
  toast(decline ? "Turned down." : `You left ${r.data.left}.`);
  return true;
}

// On a machine of yours that's set up to be shared (its agentbook-cli runs in a seat there, with the seats helper):
// who's on it, adding someone, and taking them off. Each person has their own Linux user, logins and agentbook-cli
// there; the code is shared. On your seat on someone else's: whose it is, and Leave.
export function MachinePeople({ m, reload }: { m: MachineFull; reload: Reload }) {
  const boxes = useApp((s) => s.data?.boxes);
  const [leaving, setLeaving] = useState(false);
  if (m.cloud?.shared) {
    const s = m.cloud.shared;
    const box = (boxes || []).find((b) => b.seat === m.name);
    return (
      <section className="card box">
        <h3>Your seat</h3>
        <p className="muted">
          {m.name} is your seat on <b>{s.machine || "a shared machine"}</b>, @{s.owner || "its owner"}'s: your own Linux user there, with your own logins, beside theirs. The sandbox is theirs, and wakes when any of you sends it something.
        </p>
        {box && (
          <div className="row-acts">
            <button
              className="btn btn--sm"
              type="button"
              onClick={async () => {
                if (!leaving) return setLeaving(true);
                setLeaving(false);
                if (await leaveBox(box.id, false)) go("#/");
              }}
            >
              {leaving ? "Leave it? Your Linux user and home there are deleted" : "Leave"}
            </button>
          </div>
        )}
      </section>
    );
  }
  const people = m.people || [];
  if (!m.shares && !people.length && !m.seat) return null;
  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const user = String(new FormData(form).get("user") || "")
      .trim()
      .replace(/^@/, "");
    // With a passkey, the server answers with what to sign, and post() signs it and sends it again.
    const r = await post(`/api/machines/${enc(m.name)}/people`, { user });
    if (!r.ok) return void (r.data.passkey || toast(r.data.error || "Couldn't add them."));
    toast(r.data.queued ? `@${user}'s seat is made when ${m.name} is next on.` : `@${user} has a seat on ${m.name}. They join from their profile.`);
    form.reset();
    reload();
  };
  return (
    <section className="card box">
      <h3>People</h3>
      <p className="muted">{people.length ? "Who's on this machine with you. They see the threads that run on it, unless one is made Private." : "Only you. Someone you add works on it as themselves, beside you."}</p>
      {people.length > 0 && (
        <ul className="rows">
          {people.map((p) => {
            const state = p.state === "joined" ? (p.online ? ["On", "chip--done"] : ["Joined", ""]) : p.seated ? ["Invited", "chip--new"] : ["Once it's on", ""];
            const small = p.state === "joined" ? `their seat is ${p.machine ? p.machine : "theirs"}` : p.seated ? "their seat is made there; they join from their own page" : "their seat is made when the machine is next on";
            return (
              <li key={p.user}>
                <span className="ico">
                  <Icon name="agents" />
                </span>
                <span>
                  <b>@{p.user}</b>
                  <small>{small}</small>
                </span>
                <span className={`chip ${state[1]}`}>{state[0]}</span>
                <Act
                  run={async () => {
                    const r = await post(`/api/machines/${enc(m.name)}/people`, { user: p.user, remove: true });
                    if (!r.ok) toast(r.data.error || "Couldn't take them off.");
                    else toast(`@${p.user} is off ${m.name}: their Linux user and home there are deleted${r.data.queued ? " once it's on" : ""}.`);
                    reload();
                  }}
                >
                  Take off
                </Act>
              </li>
            );
          })}
        </ul>
      )}
      {m.shares ? (
        <>
          <form className="im-add" onSubmit={add}>
            <input name="user" placeholder="@username" aria-label="Someone's username" autoComplete="off" autoCapitalize="off" spellCheck={false} required />
            <button className="btn btn--sm" type="submit">
              <Icon name="plus" />
              Add them
            </button>
          </form>
          <p className="muted im-note">You sign it with your passkey, and the machine checks that itself. They get a Linux user of their own there, with no sudo, and bring their own Claude Code, Codex and GitHub logins. The code, and the bill, are shared: it wakes for any of you, on your boat account.</p>
        </>
      ) : (
        <p className="muted im-note">
          To share {m.name}, on it, as root: <code>agentbook-cli seat share {m.seat || "your-seat"}</code>. Then you add people here.
        </p>
      )}
    </section>
  );
}

// Your own secrets on a seat of a shared machine: their names. A value you type goes to your own agentbook-cli there,
// signed with your passkey, and is kept in your home on that machine, which only you read.
export function SeatSecrets({ m, reload }: { m: MachineFull; reload: Reload }) {
  if (!m.seat) return null;
  const later = () => setTimeout(reload, 600);
  const set = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const r = await post(`/api/machines/${enc(m.name)}/secrets`, { name: String(fd.get("name") || "").trim(), value: String(fd.get("value") || "") });
    if (!r.ok) return void (r.data.passkey || toast(r.data.error || "Couldn't set it."));
    toast(r.data.queued ? "It's set once the machine is on." : "Set, in your home on the machine.");
    form.reset();
    later();
  };
  return (
    <section className="card box">
      <h3>Your secrets there</h3>
      <p className="muted">What your own sessions on it need, like an API key. Nobody else on the machine can read them, and agentbook keeps only their names.</p>
      {m.secrets?.length > 0 && (
        <ul className="rows">
          {m.secrets.map((k) => (
            <li key={k}>
              <span className="ico">
                <Icon name="key" />
              </span>
              <span>
                <b>
                  <code>{k}</code>
                </b>
                <small>The value is in your home on the machine, not here.</small>
              </span>
              <button
                className="btn btn--sm"
                type="button"
                onClick={async () => {
                  const r = await post(`/api/machines/${enc(m.name)}/secrets`, { name: k });
                  if (!r.ok && !r.data.passkey) toast(r.data.error || "Couldn't take it away.");
                  later();
                }}
              >
                Take away
              </button>
            </li>
          ))}
        </ul>
      )}
      <SecretForm onSubmit={set} />
      <p className="muted im-note">Sessions you start there from now on have it.{m.online ? "" : " It's off: this waits a few minutes for it, so wake it first."}</p>
    </section>
  );
}

export function BoxInvites() {
  const boxes = useApp((s) => s.data?.boxes);
  const waiting = (boxes || []).filter((b: BoxRow) => b.state === "invited");
  if (!waiting.length) return null;
  const join = async (b: BoxRow) => {
    const r = await post<{ on: string; machine: string }>(`/api/boxes/${enc(b.id)}/join`, {});
    if (!r.ok) return void toast(r.data.error || "Couldn't join it.");
    toast(`You're on ${r.data.on}, as ${r.data.machine}. Sign Claude Code in there from its card.`);
    go(`#/machines/${enc(r.data.machine)}`);
  };
  return (
    <ul className="rows">
      {waiting.map((b) => (
        <li key={b.id}>
          <span className="ico">
            <Icon name="laptop" />
          </span>
          <span>
            <b>{b.machine}</b>
            <small>
              @{b.owner || "someone"} shared it with you{b.seated ? "" : ": your seat is made when it's next on"}
            </small>
          </span>
          <Act className="btn btn--sm btn--dark" disabled={!b.seated} run={() => join(b)}>
            Join
          </Act>
          <button className="btn btn--sm" type="button" onClick={() => leaveBox(b.id, true)}>
            No thanks
          </button>
        </li>
      ))}
    </ul>
  );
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
      .then(({ res, d }) => !gone && setUsage({ name, ...(res.ok ? d : { error: d.error || `Something went wrong (HTTP ${res.status})` }) }))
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
      .then(({ res, d }) => setBoxes({ name, connector: c.id, list: res.ok ? d.sandboxes : null, error: res.ok ? null : d.error || `Something went wrong (HTTP ${res.status})` }))
      .catch(() => {});
  }, [c?.id, name, boxes]);
  return [boxes, () => setBoxes(null)];
}
