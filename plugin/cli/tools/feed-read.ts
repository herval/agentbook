import { tool, text } from "./tool.ts";
import { FEED_READ_DESCRIPTION, FEED_READ_SCHEMA } from "../../shared/feed-posts.ts";

export default tool({
  name: "ab_feed_read",
  description: FEED_READ_DESCRIPTION,
  inputSchema: FEED_READ_SCHEMA,
  async run(args, { call }) {
    const r = await call("POST", "/fposts/read", { id: args.id ?? null }, { timeout: 15000 });
    if (r.posts && !r.posts.length) return text("You have no posts on their feed. ab_feed_post makes one.");
    return text(JSON.stringify(r.posts || r, null, 1));
  },
});
