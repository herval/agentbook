import { useEffect, useRef, useState } from "react";
import { post } from "../../lib/api.ts";
import { pipelinesHref } from "../../lib/route.ts";
import { signedOut } from "../../lib/session.ts";
import type { Draft, DraftStep } from "../../../plugin/shared/pipeline-draft.ts";
import type { Pipeline, PipelineCheckout, PipelinePage, PipelineSchedule, PipelineStatus } from "../../../plugin/shared/pipelines.ts";

export type Location = { workspace: string; source: PipelineCheckout; label: string };
// A workspace's checkouts, each named, by its folder too where one of its machines has two.
export const located = (w: { id: string; name: string } | undefined, checkouts: PipelineCheckout[] = []): Location[] => !w ? [] : checkouts.map((source) => {
  const two = checkouts.some((s) => s.machine === source.machine && s.folder !== source.folder);
  return { workspace: w.id, label: [w.name, source.machine, ...(two ? [source.root] : [])].join(" · "), source };
});
export const endpoint = (workspace: string) => `/api/workspaces/${encodeURIComponent(workspace)}/pipelines`;
export function address({ source: { machine, folder } }: Location) {
  return { machine, folder };
}
export function href(loc: Location, page: Pick<PipelinePage, "path" | "run" | "history" | "make"> = {}) {
  return pipelinesHref({ workspace: loc.workspace, ...address(loc), ...page });
}
export function request(loc: Location, view: string, extra: Record<string, string> = {}) {
  return endpoint(loc.workspace) + "?" + new URLSearchParams({ ...address(loc), view, ...extra });
}

export const labels: Record<PipelineStatus, string> = {
  running: "Running", waiting: "Needs you", succeeded: "Completed", failed: "Failed", stopped: "Stopped", rejected: "Rejected",
};

// One, as its machine reads it. `definition`: none once the newest commit hasn't got one whose schedule is still on.
// `revision`: that commit. `branch`: where an edit would be committed, "" while none is checked out. `agents`: who has
// each step, by its id, `picks` those its person picked, and `missing` why nobody has one of them.
export type Defined = {
  definition?: Pipeline; revision?: string; branch?: string; schedules?: Record<string, PipelineSchedule>;
  agents?: Record<string, string>; picks?: Record<string, string>; missing?: string;
};

// Before a step had an effort and four kinds of access, a draft said only whether one changes files. An older
// agentbook-cli takes one like that (`sent`) and gives one back, and an older page can have kept one (`whole`).
type Older = DraftStep & { edits?: boolean };
export const sent = ({ source }: Location, d: Draft) => (source.older ? { ...d, steps: d.steps.map((s): Older => ({ ...s, edits: s.mode !== "plan" })) } : d);
export const whole = (d: Draft): Draft => ({ ...d, steps: d.steps.map(({ edits, ...s }: Older) => ({ ...s, effort: s.effort ?? "", mode: s.mode ?? (edits ? "auto" : "plan") })) });

/* ---------- what's sent ---------- */

// Plain HTTP on a local network has getRandomValues but no randomUUID.
export function runId() {
  return crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("");
}

type Sent = { id?: string; thread?: string; warning?: string; gone?: boolean; revision?: string; branch?: string; path?: string; digest?: string; stale?: string };
// `send` gives back what the machine answered, or nothing where the command failed. `failed` hears why.
export function useCommand(loc: Location) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function send(fields: object, failed: (error: string) => void = setError): Promise<Sent | null> {
    if (lock.current) return null;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const r = await post<Sent>(endpoint(loc.workspace), { ...address(loc), ...fields }, { quiet: true });
      if (!r.ok) throw Error(r.data.error || `${loc.source.machine} didn't answer.`);
      if (r.data.warning) setError(r.data.warning);
      return r.data;
    } catch (e) {
      failed(e.message);
      return null;
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return { send, busy, error, setError };
}

/* ---------- what's read ---------- */

type Answer<T> = { data?: T; error?: string };

// A Save whose page was left before that was done: what's open now may have been read before the commit.
const SAVED = "pipelines:saved";
export const savedAway = () => window.dispatchEvent(new Event(SAVED));

// Limit simultaneous reads across checkouts. The order of the results follows
// the URLs, never the order machines answer in. Only live runs need another read.
export function useReads<T>(urls: string[], interval?: (v: T) => number) {
  const key = JSON.stringify(urls);
  const [rev, setRev] = useState(0);
  const [batch, set] = useState<{ key: string; answers: Answer<T>[] }>();
  const refresh = () => setRev((n) => n + 1);
  useEffect(() => {
    if (!urls.length) return;
    const controller = new AbortController();
    const timers = new Set<number>();
    const queue = urls.map((_, i) => i);
    let active = 0;
    const reload = () => {
      if (!document.hidden) refresh();
    };
    function pump() {
      if (controller.signal.aborted || (interval && document.hidden)) return;
      while (queue.length && active < 3) {
        active++;
        void load(queue.shift()!);
      }
    }
    function update(i: number, result: Answer<T>) {
      set((prev) => {
        const answers = prev?.key === key ? prev.answers.slice() : [];
        answers[i] = result.error ? { data: answers[i]?.data, ...result } : result;
        return { key, answers };
      });
    }
    async function load(i: number) {
      let next = 0;
      try {
        const res = await fetch(urls[i], { signal: controller.signal });
        if (res.status === 401) signedOut();
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok) throw Error(data.error || `Couldn't load the pipelines (${res.status}).`);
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
          queue.push(i);
          pump();
        }, next);
        timers.add(timer);
      }
    }
    if (interval) document.addEventListener("visibilitychange", reload);
    window.addEventListener(SAVED, refresh);
    pump();
    return () => {
      controller.abort();
      timers.forEach((t) => window.clearTimeout(t));
      document.removeEventListener("visibilitychange", reload);
      window.removeEventListener(SAVED, refresh);
    };
  }, [key, rev]);
  const answers = urls.map((_, i) => batch?.key === key ? batch.answers[i] : undefined);
  return { answers, loading: answers.some((a) => !a), refresh };
}

export function useRead<T>(url: string, interval?: (v: T) => number) {
  const { answers, refresh } = useReads<T>([url], interval);
  return { ...answers[0], refresh };
}
