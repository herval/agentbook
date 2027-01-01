// GitHub, as a connector: the issues assigned to you and the pull requests waiting for your review come into
// your Tasks, watchers' searches are asked of it (`query`, design/watchers.md), and its token is how agentbook reads GitHub as you: your workspaces' pull requests and your posts'
// (pulls.ts), and your repos, to add as workspaces. Through GitHub's API, with the token signing in with GitHub gets you (github-app.ts), or a personal
// access token (github.com › Settings › Developer settings › Personal access tokens). Ticking an issue's task can
// close it there, and unticking reopens it; a review's task just ticks, and goes once you've reviewed it.

import { asWho, graphql, graphqlReply } from "../pulls.ts";
import { filesMatch, githubAsks, WATCH_CAP } from "../../../plugin/shared/watch.ts";
import type { ConnectorConf, SourceItem, WatchAnswer, WatchAsk } from "../connectors.ts";
import type { TaskSource } from "../../../plugin/shared/types.ts";
import { ownMcp } from "./mcp.ts";

export const kind = "github";
export const name = "GitHub";
export const STATES: Record<string, string> = { issues: "Issues assigned to you", reviews: "Pull requests waiting for your review" };
// Off by default: connecting GitHub reads your repos and pull requests without pulling issues into Tasks until you opt in.
export const DEFAULT_STATES: string[] = [];
// None of them is fine too: then it brings nothing into Tasks, and is only how agentbook reads GitHub as you.
export const OPTIONAL = true;
export const KEY = "token";
export const MCP = ownMcp("github", process.env.AGENTBOOK_GITHUB_API_URL || process.env.AGENTBOOK_GITHUB_URL, process.env.AGENTBOOK_GITHUB_MCP_URL);

// Where it looks: "owner/name" for one repo, a name alone for all of an organization's. None: everywhere.
export const scopes = (list: string[]): string[] =>
  list
    .map((s) => String(s).trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/\/+$/, ""))
    .filter((s) => /^[\w.-]+(\/[\w.-]+)?$/.test(s));
const where = (c: ConnectorConf) => (c.teams || []).map((s) => (s.includes("/") ? `repo:${s}` : `org:${s}`)).join(" ");

const ISSUE = "number title url state stateReason updatedAt repository { nameWithOwner } assignees(first: 20) { nodes { login } }";
const PULL = "number title url state merged updatedAt headRefOid repository { nameWithOwner } reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } } } }";
const NODE = `__typename ... on Issue { id ${ISSUE} } ... on PullRequest { id ${PULL} }`;
// The same, with a PR's changed files: for a watcher that filters on them.
const NODE_FILES = `__typename ... on Issue { id ${ISSUE} } ... on PullRequest { id ${PULL} files(first: 100) { nodes { path } } }`;

// An issue or a pull request as GitHub's GraphQL API says it (NODE).
interface GhNode {
  headRefOid?: string;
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
  files?: { nodes?: { path: string }[] } | null;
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
  issueCount?: number;
  nodes?: (GhNode | null)[];
}
interface RepoIssuesNode {
  isArchived?: boolean;
  issues?: SearchConn;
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
  node?: { body?: string | null } | null;
  closeIssue?: { issue?: GhNode | null };
  reopenIssue?: { issue?: GhNode | null };
  [alias: string]: unknown;
}
const ask = (key: string, query: string, vars: Record<string, unknown> = {}) => graphql<Answer>(query, vars, { token: key });
// Cache each token's GitHub login so aliased repository() queries can filter by assignee without an extra round trip.
const logins = new Map<string, string>();
function rememberLogin(key: string, login: string | null | undefined) {
  if (!login) return;
  if (logins.size >= 200) logins.clear();
  logins.set(asWho(key), login);
}

// An issue, or a pull request waiting for your review, in agentbook's words. `me`: the token's login, to say
// whether it's still yours (assigned to you, or waiting for you or a team of yours).
// `review`: a pull request as one waiting for your review ("Review: …"); a watcher that doesn't ask for reviews gets it as it is.
function itemOf(n: GhNode, me: string | null, review = true): SourceItem {
  const pr = n.__typename === "PullRequest";
  const repo = n.repository?.nameWithOwner || "";
  const open = n.state === "OPEN";
  const done = pr ? !!n.merged : n.stateReason !== "NOT_PLANNED";
  return {
    id: n.id,
    key: `${repo}#${n.number}`,
    title: pr && review ? `Review: ${n.title}` : n.title,
    url: n.url,
    state: open ? (pr && review ? "Waiting for your review" : "Open") : pr ? (n.merged ? "Merged" : "Closed") : n.stateReason === "NOT_PLANNED" ? "Closed as not planned" : "Closed",
    state_type: open ? (pr ? "review" : "unstarted") : done ? "completed" : "canceled",
    state_id: pr ? "pull" : "issue",
    ...(pr && n.headRefOid ? { head: n.headRefOid } : {}),
    team: repo,
    updated: n.updatedAt || null,
    mine: pr ? (n.reviewRequests?.nodes || []).some((r) => r.requestedReviewer && (r.requestedReviewer.__typename !== "User" || r.requestedReviewer.login === me)) : (n.assignees?.nodes || []).some((a) => a.login === me),
  };
}

// Who the token signs in as, to show on the Connectors page.
export async function check(key: string): Promise<string> {
  const d = await ask(key, "query { viewer { login name } }");
  rememberLogin(key, d.viewer?.login);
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

// Per-workspace opted-in repos are fetched via aliased GraphQL repository() fields so each repo gets
// its own 100-issue budget and avoids GitHub's 256-char search limit and Search API rate limit.
const REPO_BATCH = 15;
type RepoTarget = { owner: string; name: string; mode: "assigned" | "all" };
function parseRepoTarget(slug: string, mode: "assigned" | "all"): RepoTarget | null {
  const i = slug.indexOf("/");
  if (i <= 0 || i === slug.length - 1) return null;
  return { owner: slug.slice(0, i), name: slug.slice(i + 1), mode };
}

// What's yours to do on GitHub: PR reviews waiting on you, legacy connector-scoped issues, and per-workspace
// opted-in repos ("assigned" or "all"). Null when nothing is enabled to bring into Tasks.
export async function pull(c: ConnectorConf): Promise<SourceItem[] | null> {
  const want = (c.states || []).filter((s) => STATES[s]);
  const rs = c.repoSync;
  const offRepos = rs?.off || [];
  const offSet = new Set(offRepos.map((s) => s.toLowerCase()));
  const repoTargets: RepoTarget[] = [
    ...(rs?.assigned || []).map((s) => parseRepoTarget(s, "assigned")),
    ...(rs?.all || []).map((s) => parseRepoTarget(s, "all")),
  ].filter((x): x is RepoTarget => !!x);

  const searchSpecs: { alias: string; query: string; kind: "review" | "issue"; filterOff?: boolean }[] = [];
  if (want.includes("reviews")) {
    searchSpecs.push({ alias: "reviews", query: `is:pr is:open review-requested:@me archived:false sort:updated-desc ${where(c)}`.trim(), kind: "review" });
  }
  if (want.includes("issues")) {
    let q = `is:issue is:open assignee:@me archived:false sort:updated-desc ${where(c)}`.trim();
    for (const slug of offRepos) {
      const excl = ` -repo:${slug}`;
      if (q.length + excl.length <= 240) q += excl;
    }
    searchSpecs.push({ alias: "issues", query: q, kind: "issue", filterOff: true });
  }

  if (!searchSpecs.length && !repoTargets.length) return rs?.hasOpenOff ? [] : null;

  let me: string | null = logins.get(asWho(c.key)) || null;
  const reviewNodes: GhNode[] = [];
  const issueNodes = new Map<string, GhNode>();

  if (searchSpecs.length) {
    const vars = Object.fromEntries(searchSpecs.map((s) => [s.alias, s.query]));
    const parts = searchSpecs.map((s) => `${s.alias}: search(query: $${s.alias}, type: ISSUE, first: 100) { nodes { ${NODE} } }`);
    const d = await ask(c.key, `query(${searchSpecs.map((s) => `$${s.alias}: String!`).join(", ")}) { viewer { login } ${parts.join(" ")} }`, vars);
    if (d.viewer?.login) {
      me = d.viewer.login;
      rememberLogin(c.key, me);
    }
    for (const s of searchSpecs) {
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

  if (repoTargets.length) {
    if (!me && repoTargets.some((t) => t.mode === "assigned")) {
      const v = await ask(c.key, "query { viewer { login } }");
      me = v.viewer?.login || null;
      rememberLogin(c.key, me);
    }
    for (let i = 0; i < repoTargets.length; i += REPO_BATCH) {
      const batch = repoTargets.slice(i, i + REPO_BATCH);
      const needsMe = !!me && batch.some((t) => t.mode === "assigned");
      const varDecls: string[] = [];
      const vars: Record<string, unknown> = {};
      if (needsMe) {
        varDecls.push("$me: String");
        vars.me = me;
      }
      const parts = batch.map((t, j) => {
        varDecls.push(`$o${j}: String!`, `$n${j}: String!`);
        vars[`o${j}`] = t.owner;
        vars[`n${j}`] = t.name;
        const filter = t.mode === "assigned" && needsMe ? ", filterBy: { assignee: $me }" : "";
        return `r${j}: repository(owner: $o${j}, name: $n${j}) { isArchived issues(states: [OPEN], first: 100, orderBy: { field: UPDATED_AT, direction: DESC }${filter}) { nodes { __typename id ${ISSUE} } } }`;
      });
      const d = await ask(c.key, `query(${varDecls.join(", ")}) { viewer { login } ${parts.join(" ")} }`, vars);
      if (d?.viewer?.login) {
        me = d.viewer.login;
        rememberLogin(c.key, me);
      }
      for (let j = 0; j < batch.length; j++) {
        const r = d?.[`r${j}`] as RepoIssuesNode | null | undefined;
        if (!r || r.isArchived) continue;
        for (const n of r.issues?.nodes || []) {
          if (n?.id && !issueNodes.has(n.id)) issueNodes.set(n.id, n);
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

// An issue's description, or a pull request's, in Markdown.
export async function body(c: ConnectorConf, id: string): Promise<string> {
  const d = await ask(c.key, "query($id: ID!) { node(id: $id) { ... on Issue { body } ... on PullRequest { body } } }", { id });
  if (!d.node) throw new Error("GitHub has no such issue any more");
  return d.node.body || "";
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

// Watchers' questions (design/watchers.md): each a GitHub search, all of a connector's asked as aliased
// fields of one GraphQL query. GitHub nulls the whole answer when one search is refused (a repo it can't see), and
// says which: that one gets GitHub's words, and the rest are asked again without it. A watcher with a files filter
// gets each PR's changed files with it, and keeps the PRs that change one under its folders.
const ASKS_AT_ONCE = 20;
export async function query(c: ConnectorConf, asks: WatchAsk[]): Promise<Record<string, WatchAnswer>> {
  const out: Record<string, WatchAnswer> = {};
  for (let i = 0; i < asks.length; i += ASKS_AT_ONCE) Object.assign(out, await queryBatch(c, asks.slice(i, i + ASKS_AT_ONCE)));
  return out;
}
async function queryBatch(c: ConnectorConf, asks: WatchAsk[]): Promise<Record<string, WatchAnswer>> {
  const out: Record<string, WatchAnswer> = {};
  let left = asks.map((a, i) => ({ a, alias: `w${i}` }));
  for (let tries = 0; left.length && tries < 3; tries++) {
    const vars = Object.fromEntries(left.map((x) => [x.alias, x.a.query.includes("sort:") ? x.a.query : `${x.a.query} sort:updated-desc`]));
    const parts = left.map((x) => `${x.alias}: search(query: $${x.alias}, type: ISSUE, first: ${WATCH_CAP}) { issueCount nodes { ${x.a.files?.length ? NODE_FILES : NODE} } }`);
    const r = await graphqlReply<Answer>(`query(${left.map((x) => `$${x.alias}: String!`).join(", ")}) { viewer { login } ${parts.join(" ")} }`, vars, { token: c.key });
    const bad = new Map<string, string>();
    for (const e of r.errors) {
      const alias = String(e.path?.[0] ?? "");
      if (left.some((x) => x.alias === alias)) bad.set(alias, e.message || "GitHub refused the search.");
    }
    if (!r.data) {
      if (!bad.size) throw new Error(r.errors[0]?.message || "GitHub refused the query.");
      for (const x of left) if (bad.has(x.alias)) out[x.a.id] = { error: `GitHub said: ${bad.get(x.alias)}` };
      left = left.filter((x) => !bad.has(x.alias));
      continue;
    }
    const me = r.data.viewer?.login || logins.get(asWho(c.key)) || null;
    rememberLogin(c.key, me);
    for (const x of left) {
      if (bad.has(x.alias) && !r.data[x.alias]) {
        out[x.a.id] = { error: `GitHub said: ${bad.get(x.alias)}` };
        continue;
      }
      const conn = (r.data[x.alias] as SearchConn | undefined) || {};
      const nodes = (conn.nodes || []).filter((n): n is GhNode => !!n?.id);
      const review = githubAsks(x.a.query).reviews;
      const items: SourceItem[] = [];
      const why: Record<string, string> = {};
      const missed: Record<string, string> = {};
      for (const n of nodes) {
        const item = itemOf(n, me, review);
        if (x.a.files?.length) {
          const paths = (n.files?.nodes || []).map((f) => f.path);
          const hit = n.__typename === "PullRequest" ? filesMatch(paths, x.a.files) : null;
          if (!hit) {
            missed[item.id] = n.__typename === "PullRequest" ? `no files under ${x.a.files.join(" or ")}` : "not a pull request";
            (out[x.a.id] ||= {}).misses = [...(out[x.a.id]?.misses || []), item];
            continue;
          }
          why[item.id] = `changes ${hit}`;
        }
        items.push(item);
      }
      out[x.a.id] = { ...(out[x.a.id] || {}), items, total: conn.issueCount ?? nodes.length, why, missed };
    }
    left = [];
  }
  for (const x of left) out[x.a.id] ||= { error: "GitHub refused the search." };
  return out;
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
