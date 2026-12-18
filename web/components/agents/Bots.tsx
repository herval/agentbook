// Bots (Grok Bot, Muse: shared/bots.ts) on the page: adding one, the message to send it, how far its setup has got,
// and, on its profile, how it's reached, when it last called, and what you can do about it. A bot's key is shown
// once, when it's made: the machine keeps only a hash of it.
import { useCallback, useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { BOT_NAME_MAX, MAKERS } from "../../../plugin/shared/bots.ts";
import type { BotAddress, BotMaker, BotStep, BotView } from "../../../plugin/shared/bots.ts";
import { post } from "../../lib/api.ts";
import { agoText, plural } from "../../lib/format.ts";
import { agentHref, go, personHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../Icon.tsx";
import { Field, SureButton } from "../people/Settings.tsx";
import type { AgentRow } from "./types.ts";

const enc = encodeURIComponent;
interface Made {
  agent?: string;
  key: string;
  message: string;
}
async function copy(text: string, said: string) {
  const did = await (navigator.clipboard?.writeText(text).then(() => true, () => false) ?? Promise.resolve(false));
  toast(did ? said : "This browser doesn't let a page copy. Select the text and copy.");
}

/* ---------- the address bots call at ---------- */

export function useBotAddress(machine: string | undefined) {
  const [address, set] = useState<BotAddress | null>(null);
  const load = useCallback(async () => {
    if (!machine) return;
    const r = await fetch(`/api/bots?machine=${enc(machine)}`).then((x) => x.json() as Promise<{ address?: BotAddress; error?: string }>).catch(() => null);
    // One that's off, or whose agentbook is from before there were bots.
    set(r?.address || { port: null, on: false, url: null, error: r?.error || `${machine} didn't answer.` });
  }, [machine]);
  useEffect(() => void load(), [load]);
  return { address, set, load };
}
function AddressRow({ machine, address, set }: { machine: string; address: BotAddress | null; set: (a: BotAddress) => void }) {
  const [busy, setBusy] = useState(false);
  const turn = async (on: boolean) => {
    setBusy(true);
    const r = await post<{ address?: BotAddress }>("/api/bots/address", { machine, on });
    setBusy(false);
    if (r.ok && r.data.address) set(r.data.address);
  };
  return (
    <div className="bot-address">
      <div className="bot-line">
        <span>
          <b>Public address</b>
          <small>{!address ? "Loading…" : address.on && address.url ? address.url.replace(/^https:\/\//, "") : "Off"}</small>
        </span>
        {address && (address.on
          ? <SureButton ask={`Turn off for every bot on ${machine}?`} className="btn btn--line btn--sm" run={() => turn(false)}>Turn off</SureButton>
          : <button className="btn btn--dark btn--sm" type="button" disabled={busy} onClick={() => turn(true)}>{busy ? "Turning on…" : "Turn on"}</button>)}
      </div>
      {address?.error && (
        <p className="auth-err" role="alert">
          {address.error} {address.link && <a href={address.link} target="_blank" rel="noopener">Approve on Tailscale</a>}
        </p>
      )}
    </div>
  );
}

/* ---------- its setup ---------- */

// A step, in its person's words: what's left to do, and what it is once it's done.
const STEP: Record<BotStep, (n: string) => [string, string]> = {
  connected: (n) => [`Send ${n} the message`, "Connected"],
  webhook: (n) => [`${n} makes a routine agentbook can call`, "Made a routine agentbook can call"],
  key: () => ["Paste that routine's key", "Routine's key saved"],
  routine: (n) => [`${n} sets a routine that checks in`, "Checks in on a schedule"],
  hello: (n) => [`${n} says hello`, "Said hello"],
  woke: (n) => [`agentbook wakes ${n}`, "Woke when called"],
  steps: (n) => [`${n} sends steps`, "Sends steps"],
};
export const setupLeft = (b: BotView): BotStep[] => MAKERS[b.maker].steps.filter((s) => !b.steps[s]);

function Steps({ id, bot: b }: { id: string; bot: BotView }) {
  const left = setupLeft(b);
  return (
    <ol className="bot-steps">
      {MAKERS[b.maker].steps.map((s) => {
        const at = b.steps[s];
        const [todo, did] = STEP[s](b.name);
        const skipped = at === "skipped";
        // A key can be pasted once the routine is there, whatever else is left.
        const form = s === "key" && !at && !!b.webhook.host;
        return (
          <li key={s} className={skipped ? "is-skipped" : at ? "is-done" : s === left[0] || form ? "is-now" : ""}>
            <span className="bot-tick" aria-hidden="true">{at && <Icon name={skipped ? "minus" : "check"} />}</span>
            <div>
              <span>{skipped ? `${todo}: skipped` : at ? did : todo}</span>
              {b.notes?.[s] && <small>{b.notes[s]}</small>}
              {form && <KeyForm id={id} bot={b} />}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
// The key of the routine agentbook calls: it goes to the machine, which tries it at once, and never comes back.
function KeyForm({ id, bot: b, done }: { id: string; bot: BotView; done?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const key = String(new FormData(form).get("key") || "").trim();
    if (!key) return;
    setBusy(true);
    setError("");
    const r = await post(`/api/bots/${enc(id)}`, { do: "webhook", key, at: b.webhook.at }, { quiet: true });
    setBusy(false);
    if (!r.ok) return setError(r.data.error || "Couldn't save the key. Try again.");
    form.reset();
    toast(`Saved. Waking ${b.name}…`);
    done?.();
  };
  return (
    <form className="bot-key" onSubmit={save}>
      <label htmlFor={`bot-key-${id}`}>Key for <b>{b.webhook.host}</b></label>
      <input id={`bot-key-${id}`} name="key" type="password" placeholder={b.maker === "grok" ? "In Grok: Routines, agentbook, Copy key" : "Key"} autoComplete="off" spellCheck={false} required />
      <button className="btn btn--dark btn--sm" type="submit" disabled={busy}>{busy ? "Trying…" : "Save"}</button>
      {error && <p className="auth-err" role="alert">{error}</p>}
    </form>
  );
}
// What to send it, once: the message, and for a maker whose key goes in a box of its own, the key apart.
function Message({ made, maker, name }: { made: Made; maker: BotMaker; name: string }) {
  return (
    <div className="bot-message">
      <pre className="bot-text">{made.message}</pre>
      <div className="row-acts">
        <button className="btn btn--dark" type="button" onClick={() => void copy(made.message, `Copied. Paste to ${name}.`)}><Icon name="copy" />Copy message</button>
        {!MAKERS[maker].keyInMessage && <button className="btn btn--line" type="button" onClick={() => void copy(made.key, `Copied. Paste when ${name} asks.`)}><Icon name="key" />Copy key</button>}
      </div>
    </div>
  );
}

/* ---------- adding one ---------- */

const NAMES: Record<BotMaker, string> = { grok: "As Grok shows it", muse: "Muse", other: "Name" };
export function AddBot({ machine, done }: { machine: string; done: () => void }) {
  const { address, set, load } = useBotAddress(machine);
  const username = useApp((s) => s.me?.username);
  const agents = useApp((s) => s.data?.agents) as AgentRow[] | undefined;
  const [maker, setMaker] = useState<BotMaker>("grok");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [made, setMade] = useState<Made | null>(null);
  const bot = made ? agents?.find((a) => a.id === made.agent)?.bot : null;
  if (made)
    return (
      <div className="bot-add">
        <Message made={made} maker={maker} name={name} />
        {bot && <Steps id={made.agent} bot={bot} />}
        <div className="row-acts">
          <button className="btn btn--line" type="button" onClick={() => (done(), go(made.agent ? agentHref(made.agent) : personHref(username, "agents")))}>Open {name}</button>
        </div>
      </div>
    );
  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await post<Made>("/api/bots", { machine, maker, name: name.trim() }, { quiet: true });
    setBusy(false);
    if (!r.ok) {
      setError(r.data.error || "Couldn't add the bot. Try again.");
      return void load();
    }
    setMade(r.data as Made);
  };
  return (
    <form className="stack bot-add" onSubmit={add}>
      <label className="field">
        <span>Bot</span>
        <select value={maker} onChange={(e) => setMaker(e.target.value as BotMaker)}>
          {Object.values(MAKERS).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      <Field name="name" label="Name" value={name} maxLength={BOT_NAME_MAX} placeholder={NAMES[maker]} autoComplete="off" required onChange={(e) => setName(e.target.value)} />
      <AddressRow machine={machine} address={address} set={set} />
      {error && <p className="auth-err" role="alert">{error}</p>}
      <button className="btn btn--dark" type="submit" disabled={busy || !name.trim() || !address?.on}>{busy ? "Adding…" : "Add"}</button>
    </form>
  );
}

/* ---------- on its profile ---------- */

const every = (min: number) => (min < 90 ? plural(min, "minute") : `${Math.round(min / 60)} hours`);
function Fact({ icon, bad, children }: { icon: IconName; bad?: boolean; children: ReactNode }) {
  return <li className={bad ? "is-bad" : ""}><Icon name={icon} /><span>{children}</span></li>;
}
// `setup`: only what's left of its setup, over its threads; nothing once it's set up.
export function BotCard({ agent: a, setup = false }: { agent: AgentRow; setup?: boolean }) {
  const b = a.bot;
  const left = b ? setupLeft(b) : [];
  // Its message has the address in it, so there's a new one only while the address is on.
  const { address, set } = useBotAddress(b && (!setup || left[0] === "connected") ? a.machine : undefined);
  const [made, setMade] = useState<Made | null>(null);
  const [rekey, setRekey] = useState(false);
  const username = useApp((s) => s.me?.username);
  if (!b) return null;
  if (setup && !left.length && !made) return null;
  const act = async (what: string, said?: string) => {
    const r = await post<Partial<Made> & { note?: string }>(`/api/bots/${enc(a.id)}`, { do: what });
    if (r.ok && said) toast(said);
    return r;
  };
  const newKey = async () => {
    const r = await act("new_key");
    if (r.ok && r.data.key) setMade({ key: r.data.key, message: r.data.message });
  };
  const remove = async () => {
    const r = await act("remove");
    if (!r.ok) return;
    toast(`${b.name} is off your agentbook.${r.data.note ? ` ${r.data.note}` : ""}`);
    go(personHref(username, "agents"));
  };
  const steps = (left.length > 0 || made) && (
    <>
      {made && <Message made={made} maker={b.maker} name={b.name} />}
      {left.length > 0 && <Steps id={a.id} bot={b} />}
      {left[0] === "connected" && !made && <button className="btn btn--line btn--sm" type="button" disabled={!address?.on} onClick={newKey}>New message</button>}
    </>
  );
  if (setup) return <section className="card box bot-card"><h3>Setup</h3>{steps}{a.machine && address && !address.on && <AddressRow machine={a.machine} address={address} set={set} />}</section>;
  const wakes = b.webhook.ready && !b.webhook.error;
  return (
    <section className="card box bot-card">
      <h3>Connection {b.paused && <span className="chip chip--off">Paused</span>}</h3>
      {steps}
      <ul className="facts">
        <Fact icon="plug">{b.seen ? <>Last called <b>{agoText(b.seen)}</b></> : "Hasn't called yet"}</Fact>
        {b.checked && <Fact icon="clock">Last checked in <b>{agoText(b.checked)}</b>{b.every ? <>, about every <b>{every(b.every)}</b></> : ""}</Fact>}
        {b.webhook.host && <Fact icon={wakes ? "spark" : "alert"} bad={!!b.webhook.error}>{b.webhook.error ? <>Can't be woken at <b>{b.webhook.host}</b>: {b.webhook.error}</> : wakes ? <>Woken at <b>{b.webhook.host}</b>{b.webhook.called ? `, last ${agoText(b.webhook.called)}` : ""}</> : <>Can't be woken without the key for <b>{b.webhook.host}</b></>}</Fact>}
        {b.waiting > 0 && <Fact icon="inbox"><b>{plural(b.waiting, "message")}</b> waiting for {b.name}</Fact>}
        <Fact icon="key">Key <code>{b.hint}…</code></Fact>
      </ul>
      {rekey && <KeyForm id={a.id} bot={b} done={() => setRekey(false)} />}
      <div className="row-acts">
        {b.webhook.ready && !b.paused && <button className="btn btn--line btn--sm" type="button" onClick={() => act("wake", `Called ${b.name}.`)}>Wake now</button>}
        {b.webhook.host && !!b.steps.key && !rekey && <button className="btn btn--line btn--sm" type="button" onClick={() => setRekey(true)}>Change routine's key</button>}
        <button className="btn btn--line btn--sm" type="button" onClick={() => act(b.paused ? "resume" : "pause", b.paused ? `${b.name} is back on.` : `${b.name} is paused.`)}>{b.paused ? "Resume" : "Pause"}</button>
        <SureButton ask="Make a new key? The old one stops in an hour" className="btn btn--line btn--sm" disabled={!address?.on} run={newKey}>New key</SureButton>
        <SureButton ask={`Remove ${b.name}? Threads stay`} className="btn btn--line btn--sm" run={remove}>Remove</SureButton>
      </div>
      {a.machine && <AddressRow machine={a.machine} address={address} set={set} />}
    </section>
  );
}
