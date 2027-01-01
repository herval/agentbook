// A destination lives as long as its draft. Only picking a row sets one.
// Keep destinations out of the text so a pasted @name can't run anything.
import { create } from "zustand";
import type { FlowMention } from "../../plugin/shared/api.ts";

type Selection = { row: FlowMention; url: string; busy?: boolean; attempt?: { input: string; own: string; request: string } };
export const useSelection = create<Record<string, Selection>>(() => ({}));
export const selectionOf = (draft: string) => useSelection.getState()[draft];
export function removeFlow(draft: string) {
  if (selectionOf(draft)) useSelection.setState(({ [draft]: _, ...rest }) => rest, true);
}
