// What the pipelines' pages read and send. A pipeline, its versions and the list are the server's own to answer. What a
// repository has, a run's steps and an answer to "Ask for a change" are on a machine, at one of the workspace's checkouts.
import { useEffect, useRef, useState } from "react";
import { post } from "../../lib/api.ts";
import { pipelinesHref } from "../../lib/route.ts";
import { signedOut } from "../../lib/session.ts";
import { useApp } from "../../lib/store.ts";
import type { PipelineCheckout, PipelinePage, PipelineRow, PipelineStatus } from "../../../plugin/shared/pipelines.ts";

/* ---------- where ---------- */

// `label`: the workspace and the machine. `place`: the machine alone, for where the workspace is said already. Each with
// the folder where one of its machines has two.
export type Location = { workspace: string; source: PipelineCheckout; label: string; place: string };
export const located = (w: { id: string; name: string }, checkouts: PipelineCheckout[]): Location[] => checkouts.map((source) => {
  const two = checkouts.some((s) => s.machine === source.machine && s.folder !== source.folder);
  const place = [source.machine, ...(two ? [source.root] : [])].join(" · ");
  return { workspace: w.id, label: `${w.name} · ${place}`, place, source };
});
type At = { workspace: string; source: Pick<PipelineCheckout, "machine" | "folder"> };
export const address = ({ source: { machine, folder } }: At) => ({ machine, folder });
export const isAt = ({ source }: Location, x: { machine?: string; folder?: string }) => source.machine === x.machine && source.folder === x.folder;

// Why nothing starts there now.
export const cantRun = ({ source: s }: Location) => (!s.online ? `${s.machine} is offline.` : s.older ? `Update agentbook-cli on ${s.machine}.` : "");
// Where a pipeline goes when nobody says: one the address names, else where a schedule of its is on, else where it last
// ran. A machine that's off, or can't run one, only where there's no other.
export function placeFor(p: Pick<PipelineRow, "on" | "last">, all: Location[], at: { machine?: string; folder?: string } = {}): Location | undefined {
  const rank = (l: Location) => (l.source.online ? 0 : 8) + (l.source.older ? 4 : 0) + (p.on.some((s) => isAt(l, s)) ? 0 : p.last && isAt(l, p.last) ? 1 : 2);
  return all.find((l) => isAt(l, at)) || [...all].sort((a, b) => rank(a) - rank(b))[0];
}

/* ---------- addresses ---------- */

export const LIST = "/api/pipelines";
export const kept = (id: string, more = "") => `${LIST}/${encodeURIComponent(id)}${more}`;
export const endpoint = (workspace: string) => `/api/workspaces/${encodeURIComponent(workspace)}/pipelines`;
// What a workspace's repository has. `again`: read now, not up to a minute ago.
export const inRepo = (workspace: string, again = false) => `${endpoint(workspace)}/found${again ? "?again=1" : ""}`;
export const request = (loc: At, view: string, extra: Record<string, string> = {}) => `${endpoint(loc.workspace)}?${new URLSearchParams({ ...address(loc), view, ...extra })}`;
// A machine's runs. Without a workspace, those in all of them.
export const runsOn = (machine: string, { workspace = "", before = "", filter = "" }) => `/api/pipeline-runs?${new URLSearchParams({ machine, workspace, before, filter })}`;
export const href = (loc: Location, page: Pick<PipelinePage, "run" | "make"> = {}) => pipelinesHref({ workspace: loc.workspace, ...address(loc), ...page });
export const pipelineAt = (id: string, loc?: Location) => `#/flows/pipeline:${encodeURIComponent(id)}${loc ? `?${new URLSearchParams(address(loc))}` : ""}`;

export const labels: Record<PipelineStatus, string> = {
  running: "Running", waiting: "Needs you", succeeded: "Completed", failed: "Failed", stopped: "Stopped", rejected: "Rejected",
  replaced: "Replaced", skipped: "Skipped",
};

/* ---------- what's sent ---------- */

// Plain HTTP on a local network has getRandomValues but no randomUUID.
export function runId() {
  return crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("");
}

// What's sent one at a time, and why the last one failed. `send` gives back the answer, or nothing where there's none.
// `kept`: that changes what's kept here, rather than what a machine does with it.
export function useSend(kept = true) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function send<T extends object>(url: string, fields: object, failed: (error: string, data?: Record<string, unknown>) => void = setError): Promise<T | null> {
    if (lock.current) return null;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const r = await post<T>(url, fields, { quiet: true });
      if (r.ok) return r.data;
      failed(r.data.error || "agentbook didn't answer.", r.data as Record<string, unknown>);
      return null;
    } catch (e) {
      failed(e.message);
      return null;
    } finally {
      if (kept) forget();
      setBusy(false);
      lock.current = false;
    }
  }
  return { send, busy, error, setError };
}

type Sent = { id?: string; thread?: string; warning?: string; gone?: boolean };
// The same, to the machine of a checkout.
export function useCommand(loc: Location) {
  const { send: to, ...now } = useSend(false);
  async function send(fields: object, failed?: (error: string) => void): Promise<Sent | null> {
    const r = await to<Sent>(endpoint(loc.workspace), { ...address(loc), id: runId(), version: 0, ...fields }, failed);
    if (r?.warning) now.setError(r.warning);
    return r;
  }
  return { send, ...now };
}

/* ---------- what's read ---------- */

// `old`: from the last time, with the answer still on its way.
type Answer<T> = { data?: T; error?: string; old?: true };

// What an address said last, for the reads that show that at once when you're back (`again`), while they ask again. Not
// after a change to what's kept, which would show the list from before that for a moment, nor to anyone else who signs
// in. An answer that's on its way then goes with the map it was asked for.
let last = new Map<string, unknown>();
const forget = () => void (last = new Map());
useApp.subscribe((s, was) => s.me?.id !== was.me?.id && forget());

// Something was saved from a page that was left before that was done: what's open now may have been read before that.
const SAVED = "pipelines:saved";
export function savedAway() {
  forget();
  window.dispatchEvent(new Event(SAVED));
}
// Whether the page something was sent from is still open.
export function useHere() {
  const here = useRef(true);
  useEffect(() => () => void (here.current = false), []);
  return here;
}

// Limit simultaneous reads across checkouts. The order of the results follows
// the URLs, never the order machines answer in. Only live runs need another read.
export function useReads<T>(urls: string[], interval?: (v: T) => number, again = false, paginate = false) {
  const key = JSON.stringify(urls);
  const [rev, setRev] = useState(0);
  const [batch, set] = useState<{ key: string; answers: Answer<T>[] }>();
  // Local to a mounted history. Extending one cursor mustn't reset all the
  // other lists or repeatedly fetch the prefix of a long run history.
  const [pages, setPages] = useState(() => new Map<string, Answer<T>>());
  const loaded = useRef(new Set<string>());
  const refresh = () => { loaded.current.clear(); setRev((n) => n + 1); };
  const before = (url: string) => (again ? (last.get(url) as T | undefined) : undefined);
  useEffect(() => {
    if (!urls.length) return;
    const controller = new AbortController();
    const timers = new Set<number>();
    const queue = urls.map((_, i) => i).filter((i) => !paginate || !loaded.current.has(urls[i]));
    let active = 0;
    const reload = () => {
      if (!document.hidden) refresh();
    };
    function pump() {
      if (controller.signal.aborted) return;
      while (queue.length && active < 3) {
        active++;
        void load(queue.shift()!);
      }
    }
    function update(i: number, result: Answer<T>) {
      if (paginate) {
        const url = urls[i];
        loaded.current.add(url);
        setPages((prev) => new Map(prev).set(url, result.error ? { data: prev.get(url)?.data, ...result } : result));
        return;
      }
      set((prev) => {
        const answers = prev?.key === key ? prev.answers.slice() : [];
        answers[i] = result.error ? { data: answers[i]?.data ?? before(urls[i]), ...result } : result;
        return { key, answers };
      });
    }
    async function load(i: number) {
      const to = last;
      let next = 0;
      try {
        const res = await fetch(urls[i], { signal: controller.signal });
        if (res.status === 401) signedOut();
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok) throw Error(data.error || `Couldn't load the pipelines (${res.status}).`);
        if (again) to.set(urls[i], data);
        update(i, { data });
        next = interval?.(data) || 0;
      } catch (e) {
        if (controller.signal.aborted) return;
        update(i, { error: e.message });
        if (interval) next = 8000;
      } finally {
        active--;
        pump();
      }
      if (next) {
        const timer = window.setTimeout(() => {
          timers.delete(timer);
          // Only pause polling. A mounted library needs every source even
          // when another window is focused. Visibility resumes via reload.
          if (document.hidden) return;
          queue.push(i);
          pump();
        }, next);
        timers.add(timer);
      }
    }
    if (interval || paginate) document.addEventListener("visibilitychange", reload);
    window.addEventListener(SAVED, refresh);
    pump();
    return () => {
      controller.abort();
      timers.forEach((t) => window.clearTimeout(t));
      document.removeEventListener("visibilitychange", reload);
      window.removeEventListener(SAVED, refresh);
    };
  }, [key, rev]);
  const answers = urls.map((url, i): Answer<T> | undefined => {
    if (paginate) return pages.get(url);
    const now = batch?.key === key ? batch.answers[i] : undefined;
    const data = now ? undefined : before(url);
    return now || (data && { data, old: true });
  });
  return { answers, loading: answers.some((a) => !a), refresh };
}

export function useRead<T>(url: string, interval?: (v: T) => number, again = false) {
  const { answers, refresh } = useReads<T>([url], interval, again);
  return { ...answers[0], refresh };
}
