import type { Activity } from "./actions.ts";
import type { RunScope } from "./tabs.ts";

// Only the panel can create a run. The agent sees its remaining budget via
// tabs, but has no command for starting, extending or broadening a run.
export interface StartRun {
  op: "run";
  account: { origin: string; user: string; tab: number; documentId: string };
  windowId: number;
  agent: string;
  text: string;
  post?: string;
  scope: RunScope;
}

export type RunMessage = StartRun
  | { op: "status"; windowId: number; user: string; origin: string }
  | { op: "stop"; windowId: number; id: string };

export interface RunStatus {
  id: string;
  windowId: number;
  origin: string;
  user: string;
  agent: string;
  post?: string;
  active: boolean;
  until: number;
  events: Activity[];
  error?: string;
}

export async function requestRun(message: RunMessage): Promise<RunStatus | undefined> {
  const response = await chrome.runtime.sendMessage(message);
  if (!response) throw new Error("Chrome worker disconnected.");
  if (response.error) throw new Error(response.error);
  return response.run;
}
