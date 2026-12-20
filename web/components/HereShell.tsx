// A group's, a workspace's or an agent's threads in a mode that takes the window's width (the board, the workbench, the
// chat: agentbook.css .feed-shell), as on the Feed. The page's head is one row over it (.profile-top.is-slim), and what
// was beside its threads is on its About tab.
import type { CSSProperties, ReactNode } from "react";
import { MODE_KEY } from "../lib/app-mode.ts";
import { usePref } from "../lib/hooks.ts";
import { feedViewOf } from "./bar/scope.ts";
import type { FeedView, HereName } from "./bar/scope.ts";
import { useBarSet } from "./ScopeBar.tsx";
import { Shell } from "./Shell.tsx";

export function useHereView(name: HereName): FeedView {
  const [mode] = usePref(MODE_KEY, "cards");
  return feedViewOf(mode, name, useBarSet(name).status);
}
export const wideShell = (view: FeedView): string => (view === "board" ? "shell feed-shell is-board" : `shell feed-shell feed-shell--wb${view === "chat" ? " feed-shell--chat" : ""}`);
export const HereShell = ({ view, style, children }: { view: FeedView; style?: CSSProperties; children: ReactNode }) => (
  <Shell left={false} className={wideShell(view)} style={style}>
    {children}
  </Shell>
);
// What's beside the threads in the other modes, on a tab of its own.
export const AboutTab = ({ style, children }: { style?: CSSProperties; children: ReactNode }) => (
  <div className="prof-body" style={style} data-tab="about">
    <div className="prof-col">{children}</div>
  </div>
);
