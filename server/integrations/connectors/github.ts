// GitHub, as a connector: the issues assigned to you and the pull requests waiting for your review come into
// your Tasks, and its token is how agentbook reads GitHub as you: your workspaces' pull requests and your posts'
// (pulls.ts), and your repos, to add as workspaces. Through GitHub's API, with the token signing in with GitHub gets you (github-app.ts), or a personal
// access token (github.com › Settings › Developer settings › Personal access tokens). Ticking an issue's task can
// close it there, and unticking reopens it; a review's task just ticks, and goes once you've reviewed it.

import { graphql } from "../pulls.ts";
import type { ConnectorConf, SourceItem } from "../connectors.ts";
import type { TaskSource } from "../../../plugin/shared/types.ts";

export const kind = "github";
export const name = "GitHub";
export const STATES: Record<string, string> = { issues: "Issues assigned to you", reviews: "Pull requests waiting for your review" };
// Off by default: connecting GitHub reads your repos and pull requests without pulling issues into Tasks until you opt in.
export const DEFAULT_STATES: string[] = [];
// None of them is fine too: then it brings nothing into Tasks, and is only how agentbook reads GitHub as you.
export const OPTIONAL = true;
export const KEY = "token";

// Where it looks: "owner/name" for one repo, a name alone for all of an organization's. None: everywhere.
export const scopes = (list: string[]): string[] =>
  list
    .map((s) => String(s).trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/\/+$/, ""))
    .filter((s) => /^[\w.-]+(\/[\w.-]+)?$/.test(s));
const where = (c: ConnectorConf) => (c.teams || []).map((s) => (s.includes("/") ? `repo:${s}` : `org:${s}`)).join(" ");

const ISSUE = "number title url state stateReason updatedAt repository { nameWithOwner } assignees(first: 20) { nodes { login } }";
const PULL = "number title url state merged updatedAt repository { nameWithOwner } reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } } } }";
const NODE = `__typename ... on Issue { id ${ISSUE} } ... on PullRequest { id ${PULL} }`;

// An issue or a pull request as GitHub's GraphQL API says it (NODE).
interface GhNode {
  __typename?: string;
  id: string;
  number: number;
  title: string;
  url: string;
  state: string;
  stateReason?: string | null;
  merged?: boolean;
  updatedAt?: string;
  repository?: { nameWithOwner?: string } | null;
  assignees?: { nodes?: { login: string }[] };
  reviewRequests?: { nodes?: { requestedReviewer?: { __typename?: string; login?: string } | null }[] };
}
interface GhRepoNode {
  nameWithOwner?: string;
  isPrivate?: boolean;
  isFork?: boolean;
  isArchived?: boolean;
  pushedAt?: string | null;
  description?: string | null;
}
// What the queries below answer with, each what it asked for.
interface SearchConn {
  nodes?: (GhNode | null)[];
}
interface Answer {
  viewer?: {
    login?: string;
    name?: string | null;
    repositories?: { totalCount?: number; pageInfo?: { hasNextPage?: boolean; endCursor?: string | null }; nodes?: (GhRepoNode | null)[] };
  } | null;
  reviews?: SearchConn;
  issues?: SearchConn;
  nodes?: (GhNode | null)[];
  closeIssue?: { issue?: GhNode | null };
  reopenIssue?: { issue?: GhNode | null };
  [alias: string]: unknown;
}
const ask = (key: string, query: string, vars: Record<string, unknown> = {}) => graphql<Answer>(query, vars, { token: key });

// An issue, or a pull request waiting for your review, in agentbook's words. `me`: the token's login, to say
// whether it's still yours (assigned to you, or waiting for you or a team of yours).
function itemOf(n: GhNode, me: string | null): SourceItem {
  const pr = n.__typename === "PullRequest";
  const repo = n.repository?.nameWithOwner || "";
  const open = n.state === "OPEN";
  const done = pr ? !!n.merged : n.stateReason !== "NOT_PLANNED";
  return {
    id: n.id,
    key: `${repo}#${n.number}`,
    title: pr ? `Review: ${n.title}` : n.title,
    url: n.url,
    state: open ? (pr ? "Waiting for your review" : "Open") : pr ? (n.merged ? "Merged" : "Closed") : n.stateReason === "NOT_PLANNED" ? "Closed as not planned" : "Closed",
    state_type: open ? (pr ? "review" : "unstarted") : done ? "completed" : "canceled",
    state_id: pr ? "pull" : "issue",
    team: repo,
    updated: n.updatedAt || null,
    mine: pr ? (n.reviewRequests?.nodes || []).some((r) => r.requestedReviewer && (r.requestedReviewer.__typename !== "User" || r.requestedReviewer.login === me)) : (n.assignees?.nodes || []).some((a) => a.login === me),
  };
}

// Who the token signs in as, to show on the Connectors page.
export async function check(key: string): Promise<string> {
  const d = await ask(key, "query { viewer { login name } }");
  return d.viewer.name ? `${d.viewer.name} (@${d.viewer.login})` : `@${d.viewer.login}`;
}

// The repos you can see on GitHub, to pick one to add as a workspace: yours, your organizations' and the ones
// you're a collaborator on, the latest pushed to first, up to 1,000 of them. A sign-in with GitHub sees only the
// ones agentbook's GitHub App is installed on. { login, repos: [{ slug, private, fork, archived, pushed, about }], more }
const REPOS_MAX = 1000;
const MINE = "[OWNER, COLLABORATOR, ORGANIZATION_MEMBER]";
export interface Repo {
  slug: string;
  private: boolean;
  fork: boolean;
  archived: boolean;
  pushed: string | null;
  about: string | null;
}
export async function repos(key: string): Promise<{ login: string | null; repos: Repo[]; more: number }> {
  const out: Repo[] = [];
  let login: string | null = null;
  let after: string | null = null;
  for (;;) {
    const d = await ask(key, `query($after: String) { viewer { login repositories(first: 100, after: $after, affiliations: ${MINE}, ownerAffiliations: ${MINE}, orderBy: { field: PUSHED_AT, direction: DESC }) { totalCount pageInfo { hasNextPage endCursor } nodes { nameWithOwner isPrivate isFork isArchived pushedAt description } } } }`, { after });
    login = d.viewer?.login || login;
    const page = d.viewer?.repositories;
    for (const r of page?.nodes || []) if (r?.nameWithOwner) out.push({ slug: r.nameWithOwner, private: !!r.isPrivate, fork: !!r.isFork, archived: !!r.isArchived, pushed: r.pushedAt || null, about: r.description || null });
    if (!page?.pageInfo?.hasNextPage || out.length >= REPOS_MAX) return { login, repos: out.slice(0, REPOS_MAX), more: Math.max(0, (page?.totalCount || 0) - REPOS_MAX) };
    after = page.pageInfo.endCursor;
  }
}

// Pack repo:owner/name qualifiers into search strings under GitHub's 256-character query limit.
function chunkRepos(prefix: string, list: string[], maxLen = 200): string[] {
  const out: string[] = [];
  let cur = prefix;
  for (const slug of list) {
    const term = `repo:${slug}`;
    if (cur !== prefix && cur.length + 1 + term.length > maxLen) {
      out.push(cur);
      cur = `${prefix} ${term}`;
    } else {
      cur = `${cur} ${term}`;
    }
  }
  if (cur !== prefix) out.push(cur);
  return out;
}

function teamMatches(teams: string[] | undefined, slug: string): boolean {
  if (!teams?.length) return true;
  const low = slug.toLowerCase();
  const org = low.split("/")[0];
  return teams.some((t) => {
    const s = t.toLowerCase();
    return s.includes("/") ? s === low : s === org;
  });
}

function repoMode(c: ConnectorConf | undefined, repo: string | null | undefined): "off" | "assigned" | "all" {
  if (!c) return "off";
  const low = String(repo || "").toLowerCase();
  const rs = c.repoSync;
  if (low && rs) {
    if (rs.all.some((r) => r.toLowerCase() === low)) return "all";
    if (rs.assigned.some((r) => r.toLowerCase() === low)) return "assigned";
    if (rs.off.some((r) => r.toLowerCase() === low)) return "off";
  }
  if (c.states.includes("issues") && (!low || teamMatches(c.teams, low))) return "assigned";
  return "off";
}

// What's yours to do on GitHub: PR reviews waiting on you, legacy connector-scoped issues, and per-workspace
// opted-in repos ("assigned" or "all"). Null when nothing is enabled to bring into Tasks.
export async function pull(c: ConnectorConf): Promise<SourceItem[] | null> {
  const want = (c.states || []).filter((s) => STATES[s]);
  const rs = c.repoSync;
  const assignedRepos = rs?.assigned || [];
  const allRepos = rs?.all || [];
  const offRepos = rs?.off || [];
  const offSet = new Set(offRepos.map((s) => s.toLowerCase()));

  const specs: { alias: string; query: string; kind: "review" | "issue"; filterOff?: boolean }[] = [];
  if (want.includes("reviews")) {
    specs.push({ alias: "reviews", query: `is:pr is:open review-requested:@me archived:false sort:updated-desc ${where(c)}`.trim(), kind: "review" });
  }
  if (want.includes("issues")) {
    let q = `is:issue is:open assignee:@me archived:false sort:updated-desc ${where(c)}`.trim();
    for (const slug of offRepos) {
      const excl = ` -repo:${slug}`;
      if (q.length + excl.length <= 240) q += excl;
    }
    specs.push({ alias: "issues", query: q, kind: "issue", filterOff: true });
  }
  chunkRepos("is:issue is:open assignee:@me archived:false sort:updated-desc", assignedRepos).forEach((query, i) => {
    specs.push({ alias: `assigned_${i}`, query, kind: "issue" });
  });
  chunkRepos("is:issue is:open archived:false sort:updated-desc", allRepos).forEach((query, i) => {
    specs.push({ alias: `all_${i}`, query, kind: "issue" });
  });

  if (!specs.length) return rs?.hasOpenOff ? [] : null;

  let me: string | null = null;
  const reviewNodes: GhNode[] = [];
  const issueNodes = new Map<string, GhNode>();
  // Batch up to 6 search aliases per GraphQL request to stay well within complexity limits.
  for (let i = 0; i < specs.length; i += 6) {
    const batch = specs.slice(i, i + 6);
    const vars = Object.fromEntries(batch.map((s) => [s.alias, s.query]));
    const parts = batch.map((s) => `${s.alias}: search(query: $${s.alias}, type: ISSUE, first: 100) { nodes { ${NODE} } }`);
    const d = await ask(c.key, `query(${batch.map((s) => `$${s.alias}: String!`).join(", ")}) { viewer { login } ${parts.join(" ")} }`, vars);
    me = d.viewer?.login || me;
    for (const s of batch) {
      const nodes = ((d[s.alias] as SearchConn | undefined)?.nodes || []).filter((n): n is GhNode => !!n?.id);
      if (s.kind === "review") {
        reviewNodes.push(...nodes);
      } else {
        for (const n of nodes) {
          if (s.filterOff && offSet.has(String(n.repository?.nameWithOwner || "").toLowerCase())) continue;
          if (!issueNodes.has(n.id)) issueNodes.set(n.id, n);
        }
      }
    }
  }
  const issues = [...issueNodes.values()].sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  return [...reviewNodes, ...issues].map((n) => itemOf(n, me));
}

// Issues and pull requests by id, whatever their state, to learn why they left the pull. One GitHub doesn't
// return is gone, or the token can't see it any more.
export async function lookup(c: ConnectorConf, ids: string[]): Promise<SourceItem[]> {
  const ok = ids.filter((id) => /^[\w=+/-]+$/.test(String(id)));
  const found: SourceItem[] = [];
  for (let i = 0; i < ok.length; i += 50) {
    const d = await ask(c.key, `query { viewer { login } nodes(ids: ${JSON.stringify(ok.slice(i, i + 50))}) { ${NODE} } }`);
    found.push(...(d.nodes || []).filter((n) => n?.id).map((n) => itemOf(n, d.viewer?.login || null)));
  }
  return found;
}

// Why an issue or a review isn't among the ones pulled any more, in words.
export function goneWhy(item: SourceItem | undefined, c?: ConnectorConf): string {
  if (!item) return "Gone from GitHub, or the token can't see it any more";
  if (item.state_id === "pull") {
    if (item.state_type === "completed" || item.state_type === "canceled") return `${item.state} on GitHub`;
    if (c && !c.states.includes("reviews")) return "PR review sync turned off";
    return item.mine ? "Not in the repos the connector looks at" : "Not waiting for your review any more";
  }
  if (item.state_type === "completed" || item.state_type === "canceled") return `${item.state} on GitHub`;
  const mode = repoMode(c, item.team);
  if (mode === "off") {
    const low = String(item.team || "").toLowerCase();
    if (low && c?.repoSync?.off.some((r) => r.toLowerCase() === low)) return `Issue sync turned off for ${item.team}`;
    if (c && !c.states.includes("issues")) return c.repoSync?.assigned.length || c.repoSync?.all.length ? `Issue sync turned off for ${item.team || "this repo"}` : "Issue sync turned off";
    return "Not in the repos the connector looks at";
  }
  if (mode === "assigned" && !item.mine) return "Not assigned to you any more";
  return "Not in the repos the connector looks at";
}

// Only an issue closes from here: a review is done on GitHub, and its task goes once it is.
export const closes = (source: TaskSource | null | undefined) => source?.state_id === "issue";

export async function close(c: ConnectorConf, id: string): Promise<{ item: SourceItem; was: null }> {
  const d = await ask(c.key, `mutation($id: ID!) { closeIssue(input: { issueId: $id, stateReason: COMPLETED }) { issue { __typename id ${ISSUE} } } }`, { id });
  if (!d.closeIssue?.issue) throw new Error("GitHub didn't close the issue.");
  return { item: itemOf(d.closeIssue.issue, null), was: null };
}

// Open it again.
export async function reopen(c: ConnectorConf, id: string): Promise<SourceItem> {
  const d = await ask(c.key, `mutation($id: ID!) { reopenIssue(input: { issueId: $id }) { issue { __typename id ${ISSUE} } } }`, { id });
  if (!d.reopenIssue?.issue) throw new Error("GitHub didn't reopen the issue.");
  return itemOf(d.reopenIssue.issue, null);
}
