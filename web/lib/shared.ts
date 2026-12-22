// What people on other agentbooks shared with you (data.shared, server/api/people-spaces.ts), by the screen that lists
// each: pages and docs in Artifacts, groups in Groups, tasks in Tasks. What you're asked into goes on top there, with Accept
// and Decline (components/people/SharedAsk.tsx); what you accepted, among the rest.
import type { SharedRow } from "../../plugin/shared/api.ts";

export type SharedScreen = "artifacts" | "groups" | "tasks";
export const SHARED_SCREEN: Record<SharedRow["kind"], SharedScreen> = { page: "artifacts", note: "artifacts", group: "groups", task: "tasks" };
export const SCREEN_NAME: Record<SharedScreen, string> = { artifacts: "Artifacts", groups: "Groups", tasks: "Tasks" };
type Has = { shared?: SharedRow[] } | null | undefined;
const on = (d: Has, screen: SharedScreen, state: SharedRow["state"]) => (d?.shared || []).filter((x) => x.state === state && SHARED_SCREEN[x.kind] === screen);
export const sharedAsks = (d: Has, screen: SharedScreen): SharedRow[] => on(d, screen, "asked").sort((a, b) => b.at.localeCompare(a.at));
export const sharedIn = (d: Has, screen: SharedScreen): SharedRow[] => on(d, screen, "in").sort((a, b) => sharedAt(b).localeCompare(sharedAt(a)));
// When anything last happened to it, as far as their agentbook said.
export const sharedAt = (x: SharedRow) => x.updated || x.at;
// Why there's nothing of it to show yet.
export const sharedSays = (x: SharedRow) => (x.here ? "" : x.off ? "agentbook offline" : "on the way");
