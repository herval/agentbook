import type { Activity } from "./actions.ts";
import type { RunScope } from "./tabs.ts";
import type { ChromeStart } from "../plugin/shared/chrome.ts";

// Only the panel can create a run. The agent sees its remaining budget via
// tabs, but has no command for starting, extending or broadening a run.
export interface StartRun {
  op: "run";
  account: { id: string; origin: string; user: string };
  books: string[];
  // The panel's tab. A run belongs to that tab, and reaches the window's.
  tab: number;
  title: string;
  windowId: number;
  agent: string;
  text: string;
  post?: string;
  // A new thread's settings, and the files the hub already has.
  how?: ChromeStart;
  files?: string[];
  scope: RunScope;
}

export type RunMessage = StartRun
  | { op: "status"; tab: number; user: string; origin: string }
  | { op: "stop"; tab: number; id: string };

export interface RunStatus {
  id: string;
  tab: number;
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
