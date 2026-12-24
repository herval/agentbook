// A post's page (#/feed/posts/:id): its card by itself, where a bell line or a poster's link goes. Once it has the post it
// hears of each change to it on the page's stream, so what's said under it, and what its poster changes, shows as it
// comes. The thread behind it comes with it, for the box under it, which writes to that thread.
import { useEffect, useLayoutEffect } from "react";
import { dropWatch, getJSON } from "../../lib/api.ts";
import { useLoad } from "../../lib/hooks.ts";
import { onHello, onStream } from "../../lib/live.ts";
import { useRoute } from "../../lib/route.ts";
import { getApp, setApp } from "../../lib/store.ts";
import type { FPostRow, Thread } from "../../lib/types.ts";
import { Loading } from "../../components/Loading.tsx";
import { Shell, ShellMsg } from "../../components/Shell.tsx";
import { FeedPostCard } from "../../components/post/FeedPostCard.tsx";

// What the page has of it: null once it's gone, or isn't theirs to see any more.
interface Got {
  post: FPostRow | null;
  thread?: Thread | null;
}

export function PostPage() {
  const route = useRoute();
  const id = route.id || "";
  const url = id ? `/api/posts/${encodeURIComponent(id)}` : null;
  const got = useLoad<Got>(url);
  const { set } = got;
  const loaded = !!got.data;
  useEffect(() => {
    if (!url || !loaded) return;
    let here = true;
    let watching: { live: string; v: number } | null = null;
    const drop = () => watching && dropWatch({ ...watching, drop: "post" });
    const watch = async () => {
      const live = getApp().liveId;
      const now = live ? await getJSON<Got & { watching?: number }>(`${url}?live=${encodeURIComponent(live)}`).catch(() => null) : null;
      if (!now) return;
      if (now.watching) watching = { live, v: now.watching };
      if (here) set(() => ({ post: now.post, thread: now.thread }));
      else drop();
    };
    void watch();
    const off = [onHello(() => void watch()), onStream("post", (d) => (d as Got & { id: string }).id === id && set(() => ({ post: (d as Got).post, thread: (d as Got).thread })))];
    return () => {
      here = false;
      for (const fn of off) fn();
      drop();
    };
  }, [url, id, loaded, set]);
  // Before it's drawn: the box reads the thread from there, as every box finds its thread (threadForReply).
  const thread = got.data?.thread || null;
  useLayoutEffect(() => setApp({ behind: thread }), [thread]);
  useLayoutEffect(() => () => setApp({ behind: null }), []);
  if (got.missing || (got.data && !got.data.post)) return <ShellMsg>No such post, or it isn't shared with you.</ShellMsg>;
  if (!got.data) return got.error ? <ShellMsg back={false}>{got.error}</ShellMsg> : <Loading />;
  return (
    <Shell>
      <FeedPostCard fpost={got.data.post} />
    </Shell>
  );
}
