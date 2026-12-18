import { useEffect, useState } from "react";
import { workspaceHref } from "../../lib/route.ts";
import { signedOut } from "../../lib/session.ts";
import type { PipelineCheckout, PipelineStatus } from "../../../plugin/shared/pipelines.ts";

export type Location = { workspace: string; source: PipelineCheckout };
export const endpoint = (workspace: string) => `/api/workspaces/${encodeURIComponent(workspace)}/pipelines`;
export function address({ source: { machine, folder } }: Location) {
  return { machine, folder };
}
export function href(loc: Location, page: { path?: string; run?: string; view?: "runs" } = {}) {
  return workspaceHref(loc.workspace, "pipelines") + "?" + new URLSearchParams({ ...address(loc), ...page });
}
export function request(loc: Location, view: string, extra: Record<string, string> = {}) {
  return endpoint(loc.workspace) + "?" + new URLSearchParams({ ...address(loc), view, ...extra });
}

export const labels: Record<PipelineStatus, string> = {
  running: "Running", waiting: "Needs you", succeeded: "Completed", failed: "Failed", stopped: "Stopped", rejected: "Rejected",
};

// Only the visible run or history polls, one read at a time. A late response
// from the previous checkout must not put prompts on the current screen.
export function useRead<T>(url: string, interval?: (v: T) => number) {
  const [rev, setRev] = useState(0);
  const [answer, set] = useState<{ url: string; data?: T; error?: string }>({ url: "" });
  const refresh = () => setRev((n) => n + 1);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let timer: number;
    const reload = () => {
      if (!document.hidden) refresh();
    };
    async function load() {
      if (interval && document.hidden) return;
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (res.status === 401) signedOut();
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok) throw Error(data.error || `Couldn't load the workflow (${res.status}).`);
        set({ url, data });
        const next = interval?.(data);
        if (next) timer = window.setTimeout(load, next);
      } catch (e) {
        if (controller.signal.aborted) return;
        set((prev) => ({ url, data: prev.url === url ? prev.data : undefined, error: e.message }));
        if (interval) timer = window.setTimeout(load, 8000);
      }
    }
    if (interval) document.addEventListener("visibilitychange", reload);
    if (!interval || !document.hidden) void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", reload);
    };
  }, [url, rev]);
  return { ...(answer.url === url ? answer : {}), refresh };
}
