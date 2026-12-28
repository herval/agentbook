import { useEffect, useState } from "react";
import { pipelinesHref } from "../../lib/route.ts";
import { signedOut } from "../../lib/session.ts";
import type { PipelineCheckout, PipelinePage, PipelineStatus } from "../../../plugin/shared/pipelines.ts";

export type Location = { workspace: string; source: PipelineCheckout; label: string };
export const endpoint = (workspace: string) => `/api/workspaces/${encodeURIComponent(workspace)}/pipelines`;
export function address({ source: { machine, folder } }: Location) {
  return { machine, folder };
}
export function href(loc: Location, page: Pick<PipelinePage, "path" | "run" | "history" | "edit" | "make"> = {}) {
  return pipelinesHref({ workspace: loc.workspace, ...address(loc), ...page });
}
export function request(loc: Location, view: string, extra: Record<string, string> = {}) {
  return endpoint(loc.workspace) + "?" + new URLSearchParams({ ...address(loc), view, ...extra });
}

export const labels: Record<PipelineStatus, string> = {
  running: "Running", waiting: "Needs you", succeeded: "Completed", failed: "Failed", stopped: "Stopped", rejected: "Rejected",
};

type Answer<T> = { data?: T; error?: string };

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
        if (!res.ok) throw Error(data.error || `Couldn't load the workflow (${res.status}).`);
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
    pump();
    return () => {
      controller.abort();
      timers.forEach((t) => window.clearTimeout(t));
      document.removeEventListener("visibilitychange", reload);
    };
  }, [key, rev]);
  const answers = urls.map((_, i) => batch?.key === key ? batch.answers[i] : undefined);
  return { answers, loading: answers.some((a) => !a), refresh };
}

export function useRead<T>(url: string, interval?: (v: T) => number) {
  const { answers, refresh } = useReads<T>([url], interval);
  return { ...answers[0], refresh };
}
