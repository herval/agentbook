import { tool, text, notesText } from "./tool.ts";
import { pathOn } from "./disk.ts";
import { FEED_POST_DESCRIPTION, FEED_POST_SCHEMA, MAX_IMAGES } from "../../shared/feed-posts.ts";
import path from "node:path";

const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
const isUrl = (s: string) => /^(https?:\/\/|\/api\/files\/)/i.test(s);

export default tool({
  name: "ab_feed_post",
  description: FEED_POST_DESCRIPTION,
  inputSchema: FEED_POST_SCHEMA,
  brief: "ab_feed_post: a post on the person's feed, apart from your thread's turns: news worth a card of its own (a rollout as it goes, a digest, a question with buttons, pictures). Only when they ask for one, or for what posts for them on its own (a routine, a watcher); your thread's results are ab_update. The same id changes it; ab_feed_read reads what they picked and replied.",
  async run(args, { call, disk, where }) {
    // Pictures on this machine go up as the thread's files first, as ab_attach's do.
    let images: unknown = args.images;
    const missing: string[] = [];
    if (Array.isArray(args.images)) {
      images = [];
      for (const x of args.images.slice(0, MAX_IMAGES)) {
        const one = typeof x === "string" ? { src: x, caption: null } : { src: String(x?.url || x?.path || ""), caption: x?.caption || null };
        if (isUrl(one.src)) {
          (images as unknown[]).push({ url: one.src, caption: one.caption });
          continue;
        }
        const p = pathOn(disk, where, one.src);
        const st = IMAGE.test(p) ? await disk.stat(p) : null;
        if (!st || st.size > 10 * 1024 * 1024) {
          missing.push(one.src);
          continue;
        }
        const r = await call("POST", "/files", { name: path.basename(p), content_base64: (await disk.read(p)).toString("base64"), embedded: true }, { timeout: 30000 });
        (images as unknown[]).push({ url: r.url, caption: one.caption });
      }
    }
    const r = await call("POST", "/fposts", { ...args, ...(images !== undefined ? { images } : {}) }, { timeout: 15000 });
    const unseen = missing.length ? `\nThese pictures were left out, since they aren't web URLs or local image files under 10 MB: ${missing.join(", ")}` : "";
    if (r.replied) return text(`Said it under "${r.id}".${unseen}`);
    return text(`${r.created ? "Posted" : "Changed"} "${r.id}" on their feed: ${r.url}${notesText(r.notes)}${unseen}`);
  },
});
