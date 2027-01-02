// Stands in for the app's web/lib/api.ts in the extension's pages (build.ts). The app's own chips, menus and buttons ask
// their server through that file; here the paired connection answers, and only what a paired browser may ask.
import { toast } from "../web/lib/toast.ts";
import type { Reply } from "../plugin/shared/api.ts";
import type { PresetChange, ThreadSetting } from "../plugin/shared/chrome.ts";
import type { Book } from "./connection.ts";
export { fitting, loader, openPicker, pickFile } from "../web/lib/api.ts";

let book: Book | undefined;
// What a card on a web page answers (PageNeed), by its key.
let need: string | undefined;
export function answerWith(b: Book, onPage?: string) {
  book = b;
  need = onPage;
}

async function ask(path: string, body?: object): Promise<object> {
  if (!book) throw new Error("Browser disconnected.");
  const url = new URL(path, book.origin);
  const change = /^\/api\/sessions\/([^/]+)\/(model|effort|mode)$/.exec(url.pathname);
  if (change) {
    const what = change[2] as ThreadSetting;
    return book.set(decodeURIComponent(change[1]), what, (body as Record<ThreadSetting, string>)[what]);
  }
  const answer = /^\/api\/questions\/([^/]+)\/answer$/.exec(url.pathname);
  if (answer) return book.answer(decodeURIComponent(answer[1]), (body as { value?: string }).value);
  const say = /^\/api\/sessions\/([^/]+)\/messages$/.exec(url.pathname);
  if (say && need) {
    const { text, own } = body as { text: string; own?: string };
    return book.reply(decodeURIComponent(say[1]), text, undefined, { need, own });
  }
  if (url.pathname === "/api/me/presets") return book.presets(body as PresetChange);
  if (url.pathname === "/api/branches") return book.branches(url.searchParams.get("machine")!, url.searchParams.get("root")!);
  throw new Error("Not available in Chrome.");
}

export async function post(path: string, body: object = {}, { quiet = false } = {}): Promise<Reply> {
  try {
    return { ok: true, data: await ask(path, body) };
  } catch (e) {
    if (!quiet) toast(e.message);
    return { ok: false, data: { error: e.message } };
  }
}
export const getJSON = (path: string) => ask(path).catch(() => null);

// The rest of the app's own calls, which nothing here makes.
const not = () => Promise.reject(new Error("Not available in Chrome."));
export const query = not;
export const sendStaged = not;
export const upload = not;
export const dropWatch = () => {};
