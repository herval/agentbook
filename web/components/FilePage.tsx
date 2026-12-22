// An HTML file on a thread, as the page it is: in a frame that belongs to no site and reaches none (server/file-page.ts).
// Someone else's is asked about first, in a browser that can't keep its code from sending out what you type. A link
// clicked in it opens as one on agentbook's page does.
import { isRelicMessage } from "../../plugin/shared/relic.ts";
import { useEffect, useRef } from "react";
import { openWeb } from "../lib/links.ts";
import { theirFile, useMayOpen } from "../lib/open-theirs.ts";
import { AskToOpen } from "./AskToOpen.tsx";

interface FilePageProps {
  f: Parameters<typeof theirFile>[0];
  title: string;
  className?: string;
}
export function FilePage(x: FilePageProps) {
  const theirs = theirFile(x.f);
  return useMayOpen(theirs?.on ?? null) ? <Page {...x} /> : <AskToOpen on={theirs!.on} who={theirs!.who} what="file" />;
}
function Page({ f, title, className }: FilePageProps) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (!ref.current || e.source !== ref.current.contentWindow || !isRelicMessage(e.data) || e.data.type !== "open") return;
      // Only from a click in it.
      if (navigator.userActivation && !navigator.userActivation.isActive) return;
      openWeb(e.data.url);
    };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, []);
  return <iframe ref={ref} className={className} sandbox="allow-scripts allow-forms" src={`/api/files/${encodeURIComponent(f.id)}?in=1`} title={title} />;
}
