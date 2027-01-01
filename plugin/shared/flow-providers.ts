// Provider IDs are unique in their source. Keep separate installations apart
// without counting two agents observing the same gateway or cloud trigger.
type Job = {
  past?: boolean;
  id: string; source?: string; group?: string; running?: string | null; occurrence?: string;
  last?: string | null; status?: string | null;
};
export const providerKey = (actor: string, x: Job) => x.source ? `provider:${x.source}:${x.id}`
  : x.group === "cloud" ? `cloud:${x.id}` : `ext:${actor}:${x.id}`;

export function providerJobs<T extends Job>(jobs: Record<string, T[]> | null, offline: (agent: string) => boolean) {
  const unique = new Map<string, { agent: string; job: T }>();
  const at = (x: Job) => [x.running || "", x.last || ""].sort()[1];
  const newer = (agent: string, job: T, prior: { agent: string; job: T }) => {
    if (!!prior.job.past !== !!job.past) return !job.past;
    if (offline(agent) !== offline(prior.agent)) return !offline(agent);
    if (at(job) !== at(prior.job)) return at(job) > at(prior.job);
    if (!!prior.job.running !== !!job.running) return !job.running && !!job.status;
    return agent < prior.agent;
  };
  for (const [agent, rows] of Object.entries(jobs || {})) for (const job of rows) {
    const k = providerKey(agent, job);
    const old = unique.get(k);
    if (!old || newer(agent, job, old)) unique.set(k, { agent, job });
  }
  return unique;
}
