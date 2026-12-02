// What the server read of a web page's head (unfurl.ts): a link an agent wrote (Bubble.tsx's cards), or a page one
// of its steps read or went to (StepName.tsx). Asked once a page load, per thread and address.
import { useEffect } from "react";
import { create } from "zustand";

export interface LinkSeen {
  title?: string;
  text?: string;
  site?: string;
  image?: string;
  error?: boolean;
}
// "thread url" -> undefined (not asked), null (asked), its card, or { error }
const useLinks = create<Record<string, LinkSeen | null>>(() => ({}));
// While `on`.
export function useLinkSeen(thread: string, url: string, on = true): LinkSeen | null | undefined {
  const key = `${thread} ${url}`;
  const c = useLinks((st) => (on ? st[key] : undefined));
  useEffect(() => {
    if (!on || useLinks.getState()[key] !== undefined) return;
    useLinks.setState({ [key]: null });
    fetch(`/api/sessions/${encodeURIComponent(thread)}/link?url=${encodeURIComponent(url)}`)
      .then(async (res) => useLinks.setState({ [key]: res.ok ? await res.json() : { error: true } }))
      .catch(() => useLinks.setState({ [key]: { error: true } }));
  }, [key, on]);
  return c;
}
