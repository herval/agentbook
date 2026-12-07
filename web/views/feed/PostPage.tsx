// A post's page (#/feed/posts/:id): its card by itself, where a bell line or a poster's link goes. It loads again
// each time the page hears of a change, so a post that updates in place updates here too.
import { useEffect } from "react";
import { useLoad } from "../../lib/hooks.ts";
import { useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import type { FPostRow } from "../../lib/types.ts";
import { Shell, ShellMsg } from "../../components/Shell.tsx";
import { FeedPostCard } from "../../components/post/FeedPostCard.tsx";

export function PostPage() {
  const route = useRoute();
  const data = useApp((s) => s.data);
  const id = route.id || "";
  const got = useLoad<{ post: FPostRow }>(id ? `/api/posts/${encodeURIComponent(id)}` : null);
  // The page's data is new on each push from the server: the post may have changed with it.
  const { reload } = got;
  useEffect(() => void reload(), [data, reload]);
  if (got.missing) return <ShellMsg>No such post, or it isn't shared with you.</ShellMsg>;
  if (!got.data) return <ShellMsg back={false}>{got.error || "Loading…"}</ShellMsg>;
  return (
    <Shell>
      <FeedPostCard fpost={got.data.post} />
    </Shell>
  );
}
