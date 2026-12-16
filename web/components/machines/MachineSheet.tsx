// A machine of yours, opened from its card on the Machines tab (people/MachinesTab.tsx), in a sheet from the right:
// what it lets this page do (Access), what it did with what it was asked (Activity), what waits for it, the sandbox it
// runs in, and the people on it, a tab each. Its card loaded the machine already; the sheet reads its usage and your
// boat sandboxes only while it's open.
import { useState } from "react";
import type { ReactNode } from "react";
import { post } from "../../lib/api.ts";
import { tildeOn } from "../../lib/agents.ts";
import { agoText, plural } from "../../lib/format.ts";
import { threadHref } from "../../lib/route.ts";
import { cloudOf } from "../../lib/images.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { AuditLine } from "../../lib/types.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { Act, MachineCloud, MachinePeople, SeatSecrets, SignState, useBoxes, useUsage } from "./Machine.tsx";
import type { MachineFull, Reload } from "./Machine.tsx";
import { OUTCOME, kindWords } from "./words.ts";

const enc = encodeURIComponent;
export const SHEET_TABS = ["access", "activity", "waiting", "sandbox", "people"] as const;
export type SheetTab = (typeof SHEET_TABS)[number];
export const isSheetTab = (t: unknown): t is SheetTab => SHEET_TABS.includes(t as SheetTab);

// Whether a machine has people on it: a seat on someone's shared machine, one you share, or one with people.
export const hasPeople = (m: MachineFull) => !!(m.cloud?.shared || m.shares || m.people?.length || m.seat);

export function MachineSheet({ m, tab, head, onTab, onClose, reload }: { m: MachineFull; tab: SheetTab | null; head: ReactNode; onTab: (t: SheetTab) => void; onClose: () => void; reload: Reload }) {
  return (
    <Dialog open={!!tab} onClose={onClose} label={m.name} className="mc-sheet">
      <header className="mc-sheet-h">
        {head}
        <button className="icon-btn" type="button" aria-label="Close" onClick={onClose}>
          <Icon name="x" />
        </button>
      </header>
      {tab && <SheetBody m={m} tab={tab} onTab={onTab} reload={reload} />}
    </Dialog>
  );
}

function SheetBody({ m, tab, onTab, reload }: { m: MachineFull; tab: SheetTab; onTab: (t: SheetTab) => void; reload: Reload }) {
  const images = useApp((s) => s.data?.images) || [];
  const [deleting, setDeleting] = useState(false);
  const usage = useUsage(m);
  const [boxes, unlinked] = useBoxes(m);
  const sandbox = !!m.cloud || !!boxes?.error || !!boxes?.list?.length;
  const tabs: [SheetTab, string, number?][] = [
    ["access", "Access"],
    ["activity", "Activity", m.audit?.length || 0],
    ...(m.waiting?.length ? [["waiting", "Waiting", m.waiting.length] as [SheetTab, string, number]] : []),
    ...(sandbox ? [["sandbox", m.cloud || m.runs_on ? cloudOf((m.cloud || m.runs_on).kind).tab : "Sandbox"] as [SheetTab, string]] : []),
    ...(hasPeople(m) ? [["people", m.cloud?.shared ? "Your seat" : "People"] as [SheetTab, string]] : []),
  ];
  const on = tabs.some(([t]) => t === tab) ? tab : "access";
  return (
    <>
      <nav className="mc-sheet-tabs" role="tablist" aria-label={`${m.name}'s details`}>
        {tabs.map(([t, label, n]) => (
          <button key={t} type="button" role="tab" aria-selected={on === t} className={on === t ? "is-on" : ""} onClick={() => onTab(t)}>
            {label}
            {n ? <span className="n">{n}</span> : null}
          </button>
        ))}
      </nav>
      <div className="mc-sheet-b" role="tabpanel">
        {on === "access" && <Access m={m} reload={reload} />}
        {on === "activity" && <Activity m={m} />}
        {on === "waiting" && <Waiting m={m} reload={reload} />}
        {on === "sandbox" && <MachineCloud m={m} usage={usage} boxes={boxes} images={images} deleting={deleting} setDeleting={setDeleting} reload={reload} unlinked={unlinked} />}
        {on === "people" && (
          <>
            <MachinePeople m={m} reload={reload} />
            <SeatSecrets m={m} reload={reload} />
          </>
        )}
      </div>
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
const GROUPS: Record<string, string> = { post: "anything on threads", read: "reading its threads", routine: "routines", group: "groups", term: "terminals", chatgpt: "reading ChatGPT" };
const offWords = (k: string) => GROUPS[k] || kindWords(k);

function Access({ m, reload }: { m: MachineFull; reload: Reload }) {
  const me = useApp((s) => s.me?.username);
  const [all, setAll] = useState(false);
  const g = m.gate;
  if (!g) return <p className="mc-sum">{m.name} hasn't said yet: agentbook-cli there tells this page once it's connected.</p>;
  const roots = folderRoots(g.shared, m.home);
  const home = roots.some((r) => r.root === "~");
  const others = roots.reduce((n, r) => n + r.covers, 0);
  const keys = g.signed?.keys?.length || 0;
  return (
    <>
      <p className="mc-sum">
        {m.name} decides what this page may do on it, in <code>gate.json</code> there. Change it there with <code>agentbook-cli allow</code>, <code>deny</code> and <code>gate</code>.
      </p>
      <dl className="mc-kv">
        <dt>Steered by</dt>
        <dd>{g.owner ? (g.owner === me ? "you only" : `@${g.owner} only`) : "the owner"}</dd>
        <dt>New threads</dt>
        <dd>at most {g.starts_per_hour} an hour</dd>
        <dt>Turned off</dt>
        <dd>{g.off?.length ? g.off.map(offWords).join(", ") : "nothing"}</dd>
        {g.ask_here?.length > 0 && (
          <>
            <dt>Asks there first</dt>
            <dd>
              {g.ask_here.map(offWords).join(", ")}
              {g.waiting ? <small>{plural(g.waiting, "command")} waiting for an OK there</small> : null}
            </dd>
          </>
        )}
        <dt>Your passkey</dt>
        <dd>
          {keys ? (
            <>
              needed for what can run something
              <small>It takes a start, a message or an Allow only when {keys === 1 ? "your passkey signs it" : `one of your ${keys} passkeys signs it`}.</small>
            </>
          ) : g.server_here ? (
            "not needed: its own page runs on it"
          ) : (
            <>
              not yet: it takes nothing that can run something until it keeps your passkeys <SignState name={m.name} signs={false} here={false} then={reload} />
            </>
          )}
          {g.signed?.sites?.length > 0 && (
            <small>
              It also takes what you sign on{" "}
              {g.signed.sites.map((x, i) => (
                <span key={x.origin}>
                  {i ? (i === g.signed.sites.length - 1 ? " and " : ", ") : ""}
                  <a href={x.origin} target="_blank" rel="noreferrer">
                    {x.name ? `${x.name}'s page` : x.origin.replace(/^https?:\/\//, "")}
                  </a>
                </span>
              ))}
              .
            </small>
          )}
        </dd>
      </dl>
      <section className="mc-sec">
        <h4>
          Folders it opens <small>{!roots.length ? "none yet" : home ? `all of your home folder${roots.length > 1 ? `, and ${roots.length - 1} more` : ""}` : plural(roots.length, "folder")}</small>
        </h4>
        {roots.length > 0 && (
          <ul className="mc-folders">
            {roots.map((r) => (
              <li key={r.root}>
                <code title={tildeOn(m.name, r.root)}>{r.root}</code>
                <small>{r.root === "~" ? "your home folder, and everything in it" : r.covers ? `and ${plural(r.covers, "folder")} inside it` : ""}</small>
              </li>
            ))}
          </ul>
        )}
        {others > 0 && (
          <p className="mc-note">
            The other {plural(others, "folder")} on its list {others === 1 ? "is" : "are"} inside these already.{" "}
            <button type="button" className="mc-inline" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Hide them" : "See them"}
            </button>
          </p>
        )}
        {all && (
          <ul className="mc-folders mc-folders--all">
            {[...new Set(g.shared)].map((f) => (
              <li key={f}>
                <code>{f}</code>
              </li>
            ))}
          </ul>
        )}
      </section>
      {g.never?.length > 0 && (
        <section className="mc-sec">
          <h4>
            Kept out <small>even inside a folder it opens</small>
          </h4>
          <ul className="mc-folders">
            {g.never.map((f) => (
              <li key={f}>
                <code>{f}</code>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

// A gate's reason, as a sentence: "reached its limit" is "Reached its limit."
const sentence = (s: string) => s.replace(/^./, (c) => c.toUpperCase()).replace(/([^.!?])$/, "$1.");

// What it did with the last commands from your pages (its gate's log, newest 100): how many ran and were refused,
// what was refused and why, what ran by kind, then each one.
function Activity({ m }: { m: MachineFull }) {
  const me = useApp((s) => s.me?.username);
  const [more, setMore] = useState(false);
  const log = [...(m.audit || [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (!log.length) return <p className="mc-sum">Nothing yet: what your pages ask {m.name} to do shows here, with what it did.</p>;
  const ran = log.filter((l) => l.outcome === "ran" || l.outcome === "approved");
  const refused = log.filter((l) => l.outcome === "refused");
  const asked = log.filter((l) => l.outcome === "asked").length;
  // What was refused, the same kind for the same reason together, newest first.
  const refusals = [...refused.reduce((acc, l) => {
    const k = `${l.kind}\n${l.reason || ""}`;
    const had = acc.get(k);
    acc.set(k, had ? { ...had, n: had.n + 1 } : { l, n: 1 });
    return acc;
  }, new Map<string, { l: AuditLine; n: number }>()).values()];
  const tally = [...ran.reduce((acc, l) => acc.set(l.kind, (acc.get(l.kind) || 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  const top = tally.slice(0, tally.length > 7 ? 6 : 7);
  const rest = tally.slice(top.length).reduce((n, [, c]) => n + c, 0);
  const shown = more ? log : log.slice(0, 8);
  return (
    <>
      <p className="mc-sum">
        Of the last {plural(log.length, "command")} from your pages, since {agoText(log[log.length - 1].at)}, {m.name} <b>ran {ran.length}</b>
        {refused.length ? (
          <>
            {" "}
            and <b>refused {refused.length}</b>
          </>
        ) : null}
        {asked ? `; ${asked} asked there first` : ""}.
      </p>
      {refusals.length > 0 && (
        <section className="mc-sec">
          <h4>
            Refused <small>{refused.length}</small>
          </h4>
          <ul className="mc-log">
            {refusals.map(({ l, n }) => (
              <li key={`${l.kind}${l.reason}`}>
                <span>
                  <span className="x">Refused</span> {kindWords(l.kind)}
                  {n > 1 ? `, ${n} times` : ""}
                </span>
                <time dateTime={l.at}>{agoText(l.at)}</time>
                {l.reason && <small>{sentence(l.reason)}</small>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {top.length > 0 && (
        <section className="mc-sec">
          <h4>
            Ran <small>{ran.length}</small>
          </h4>
          <ul className="mc-tally">
            {top.map(([k, n]) => (
              <li key={k}>
                {kindWords(k)} <b>{n}</b>
              </li>
            ))}
            {rest > 0 && (
              <li>
                Other <b>{rest}</b>
              </li>
            )}
          </ul>
        </section>
      )}
      <section className="mc-sec">
        <h4>
          Each one <small>newest first</small>
        </h4>
        <ul className="mc-log">
          {shown.map((l, i) => {
            const [word] = OUTCOME[l.outcome] || [l.outcome];
            const where = l.root || l.path;
            return (
              <li key={i}>
                <span>
                  {l.outcome !== "ran" && <span className={`mc-out mc-out--${l.outcome}`}>{word}</span>} {kindWords(l.kind)}
                  {where ? (
                    <>
                      {" "}
                      <code>{tildeOn(m.name, where)}</code>
                    </>
                  ) : null}
                  {l.by && l.by !== me ? ` from @${l.by}` : ""}
                </span>
                <time dateTime={l.at}>{agoText(l.at)}</time>
                {l.reason && l.outcome !== "ran" && <small>{sentence(l.reason)}</small>}
              </li>
            );
          })}
        </ul>
        {log.length > 8 && (
          <button type="button" className="mc-link mc-more" onClick={() => setMore(!more)}>
            {more ? "Show fewer" : `Show ${log.length - 8} more`}
          </button>
        )}
      </section>
    </>
  );
}

// What waits for it: each command with what it says, when it was sent, its thread, and Take it back.
function Waiting({ m, reload }: { m: MachineFull; reload: Reload }) {
  const list = m.waiting || [];
  return (
    <>
      {!m.online && <p className="mc-sum">{m.name} is off. What you send it waits until it's back: messages for a week, a start for an hour, a stop for a minute.</p>}
      <ul className="mc-log">
        {list.map((c) => (
          <li key={c.cid} className="mc-log-act">
            <span>
              {kindWords(c.kind)}
              <small>
                {c.text ? `“${c.text.slice(0, 120)}”, ` : ""}sent {agoText(c.at)}
                {c.post && (
                  <>
                    , on <a href={threadHref(c.post)}>its thread</a>
                  </>
                )}
              </small>
            </span>
            <TakeBack name={m.name} cid={c.cid} reload={reload} />
          </li>
        ))}
      </ul>
    </>
  );
}

export function TakeBack({ name, cid, reload }: { name: string; cid: string; reload: Reload }) {
  return (
    <Act
      className="btn btn--sm btn--line"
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
