import { useEffect, useState } from "react";
import type { Book } from "./connection.ts";
import { Icon, Small } from "./parts.tsx";
import { runActions, runMinutes } from "./actions.ts";
import { requestRun } from "./run.ts";
import type { RunStatus } from "./run.ts";
import { tabName } from "./tabs.ts";

// This subscription is independent of the worker's channel. Reopening the
// panel reattaches to the running turn only for the original window and login.
export function useRun(book: Book, windowId: number, run: RunStatus | undefined, result: (s: RunStatus) => void) {
  useEffect(() => {
    let closed = false, changed = false;
    const receive = ({ runStatus: s }: { runStatus?: RunStatus }, sender: chrome.runtime.MessageSender) => {
      if (sender.id !== chrome.runtime.id || sender.tab || !s || s.user !== book.user || s.origin !== book.origin || s.windowId !== windowId) return;
      changed = true;
      result(s);
    };
    chrome.runtime.onMessage.addListener(receive);
    void requestRun({ op: "status", windowId, origin: book.origin, user: book.user! }).then(s => {
      if (!closed && !changed && s) result(s);
    }).catch(() => {});
    return () => { closed = true; chrome.runtime.onMessage.removeListener(receive); };
  }, [book, windowId]);

  // Chrome can discard a worker, losing its in-memory grant. Never leave a
  // stale progress bar or restart the task when the panel notices.
  useEffect(() => {
    if (!run?.active) return;
    let closed = false;
    const timer = setInterval(async () => {
      const current = await requestRun({ op: "status", windowId, user: book.user!, origin: book.origin }).catch(() => undefined);
      if (!closed && !current) result({ ...run, active: false, error: "Unattended run disconnected." });
    }, 6000);
    return () => { closed = true; clearInterval(timer); };
  }, [book, windowId, run]);
}

export function ConfirmRun({ pages, agent, attached, frame, pending, close, start }: {
  pages: chrome.tabs.Tab[]; agent: string; attached: boolean; frame?: string; pending: boolean; close: () => void; start: () => void;
}) {
  return <section className="confirm-run" role="dialog" aria-label="Run unattended">
    <div className="row"><strong>Run unattended</strong><Small name="close" label="Close" disabled={pending} onClick={close} /></div>
    <div className="scope">
      <div className="row"><Icon name="code" /><bdi>{agent}</bdi></div>
      {attached && <div className="row"><Icon name="camera" />Screenshot</div>}
      {pages.map(t => <div className="row" key={t.id}><Icon name="screen" /><bdi>{new URL(t.url!).origin}</bdi><span className="clip">{tabName(t)}</span></div>)}
      {frame && <div className="row"><Icon name="frame" /><bdi>{new URL(frame).origin}</bdi></div>}
    </div>
    <p>Allow reading, navigation, clicks and typing after the sidebar closes. Sites can autosave changes.</p>
    <div className="row"><span className="budget"><Icon name="clock" />{runMinutes} min · {runActions} actions</span>
      <button className="primary" disabled={pending} onClick={start}>{pending ? "Starting…" : "Run once"}</button>
    </div>
  </section>;
}

export function RunBar({ run, fail }: { run: RunStatus; fail: (e: Error) => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, Math.ceil((run.until - now) / 1000));
  const stop = () => void requestRun({ op: "stop", windowId: run.windowId, id: run.id }).catch(fail);
  return <div className="run-bar row">
    <Icon name="clock" /><strong>Unattended</strong>
    <time>{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</time>
    <button onClick={stop}><Icon name="stop" />Stop</button>
  </div>;
}
