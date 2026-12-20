// A screen's left column (Shell.tsx, a note's page): the app's mode over the menu (LeftNav). In the Workbench and the
// Chat your threads are what's there, as on the Feed, and the menu is behind ☰. People keeps the menu: the page has one
// feed at a time (lib/feed.ts), and that screen's is its own.
import { MODE_KEY } from "../lib/app-mode.ts";
import { FEED_N, useFeedList } from "../lib/feed.ts";
import { usePref } from "../lib/hooks.ts";
import { useRoute } from "../lib/route.ts";
import { ChatSide } from "../views/feed/Chat.tsx";
import { WorkbenchSide } from "../views/feed/Workbench.tsx";
import { useStreamAsk } from "./bar/scope.ts";
import { LeftNav } from "./LeftNav.tsx";
import { ModePicker } from "./ModePicker.tsx";

export function useSideThreads(): "workbench" | "chat" | null {
  const [mode] = usePref(MODE_KEY, "cards");
  const { name } = useRoute();
  return name !== "people" && (mode === "workbench" || mode === "chat") ? mode : null;
}
function Threads({ mode }: { mode: "workbench" | "chat" }) {
  const F = useFeedList(useStreamAsk("feed", "", mode, ""), Math.max(FEED_N, 100));
  return mode === "chat" ? <ChatSide feed={F} /> : <WorkbenchSide feed={F} />;
}
export function SideColumn() {
  const mode = useSideThreads();
  if (mode) return <Threads mode={mode} />;
  return (
    <>
      <ModePicker />
      <LeftNav />
    </>
  );
}
