// What a thread's page shows past its usual cut, until you leave it: all its steps (its latest 12 otherwise), all its
// images (its latest 8), all its results' lines (its latest 6), its whole conversation (its last three messages, or
// ?messages=all).
import { createContext } from "react";
import { create } from "zustand";

// Only a full agent thread uses the edition's compact PR, bylines and reply prompt.
// The feed, Workbench, Talk and Original share the components with their usual layout.
export const ThemedThread = createContext<"phone" | "desktop" | null>(null);

interface ThreadUi {
  stepsAll: boolean;
  shotsAll: boolean;
  resultsAll: boolean;
  convoAll: boolean;
}
const NONE: ThreadUi = { stepsAll: false, shotsAll: false, resultsAll: false, convoAll: false };
export const useThreadUi = create<ThreadUi>(() => NONE);
export const setThreadUi = (o: Partial<ThreadUi>) => useThreadUi.setState(o);
export const resetThreadUi = () => useThreadUi.setState(NONE);
