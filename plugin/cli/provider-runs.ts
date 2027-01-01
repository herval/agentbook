// Collect new occurrences when the source changes even with the library
// closed. One job at a time per driver. Resume at the head after a reconnect,
// following pages through the known boundary. Opening a job hydrates further
// pages and brings over any richer evidence the source still has.
import type { ProviderRuns } from "../shared/storage/provider-runs.ts";

type Page = Parameters<ProviderRuns["page"]>[3];
type Job = { id: string; name?: string; source?: string; running?: string; last?: string; status?: string; builtin?: boolean; occurrence?: string };
export function collect(history: ProviderRuns) {
  const seen = new Map<string, string>();
  let tail = Promise.resolve();
  return (jobs: Job[], read: (job: Job, offset: number) => Promise<Page>) => {
    if (!history) return;
    history.remember(jobs);
    for (const j of jobs) {
      if (!j.source || j.builtin || !(j.last || j.running)) continue;
      const key = JSON.stringify([j.source, j.id]);
      const stamp = JSON.stringify([j.last, j.running, j.status, j.occurrence]);
      if (seen.get(key) === stamp) continue;
      seen.set(key, stamp);
      tail = tail.then(async () => {
        if (seen.get(key) !== stamp) return;
        const pages = new Set<string>();
        for (let offset = 0; ; ) {
          const p = await read(j, offset);
          if (p.error) throw Error(p.error);
          const n = history.record(j.source, j.id, p.runs);
          const last = p.runs.at(-1)?.id;
          if (!p.more || !last || pages.has(last) || (!n && pages.size > 0) || seen.get(key) !== stamp) break;
          pages.add(last);
          offset += p.runs.length;
        }
      }).catch(() => {
        // Retry on the next source update without losing existing evidence.
        if (seen.get(key) === stamp) seen.delete(key);
      });
    }
    return tail;
  };
}
