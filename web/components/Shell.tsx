// A screen's layout: the left column (the app's mode, and the menu or your threads: SideColumn), the screen's middle, and its right column (`right`, "rail"),
// as agentbook.css lays out .shell. Below 1180px the left column is the menu drawer instead (App draws it), and below
// 860px the right column is a drawer behind ▥, or isn't there at all (`wideRight`: what it has is elsewhere on a phone:
// the Needs you sheet, the menu, the page itself). A screen with no left column of its own (a thread, a profile) passes
// left={false}, and the menu drawer has it at any width.
import { useEffect } from "react";
import type { ReactNode } from "react";
import { MENU, setChrome, useMedia } from "../lib/chrome.ts";
import { SideColumn, useSideThreads } from "./SideColumn.tsx";

export function Shell({ left = true, right = null, wideRight = false, children, mainClass = "feed", className = "shell", style }: { left?: boolean; right?: ReactNode; wideRight?: boolean; children: ReactNode; mainClass?: string; className?: string; style?: React.CSSProperties }) {
  const menu = useMedia(MENU);
  const sided = left && !menu;
  const threads = useSideThreads();
  useSided(sided && !threads);
  return (
    <div className={className} style={style}>
      {left && (
        <aside className={`col-side${sided && threads ? " col-side--threads" : ""}`}>
          {sided && <SideColumn />}
        </aside>
      )}
      <main className={mainClass}>{children}</main>
      {right != null && <aside className={`col-side rail${wideRight ? " rail--wide" : ""}`}>{right}</aside>}
    </div>
  );
}
// Whether this screen shows the menu itself: the menu drawer has it while it doesn't.
export function useSided(sided: boolean) {
  useEffect(() => {
    setChrome({ sided });
    return () => setChrome({ sided: false });
  }, [sided]);
}
// "Loading…", or a word that something isn't there, with the way back.
export function ShellMsg({ children, back = true }: { children: ReactNode; back?: boolean }) {
  return (
    <div className="shell-msg">
      {typeof children === "string" ? <p className="muted">{children}</p> : children}
      {back && (
        <a className="btn" href="#/">
          Back to the feed
        </a>
      )}
    </div>
  );
}
