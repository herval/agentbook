// Whether a browser can keep code agentbook frames from sending anything out (server/frame-out.ts), by what it says it is,
// and what's said where it can't: by the page (web/lib/open-theirs.ts), and by the server for something opened alone in
// a tab (server/file-page.ts).
const CHROME_FROM = 152;
// Edge, Brave and the rest made on Chromium say Chrome's version too; Chrome on an iPhone is Safari's engine, and says
// CriOS. One with no window says HeadlessChrome.
export const holdsCode = (ua: string): boolean => Number(/Chrome\/(\d+)/.exec(ua)?.[1] || 0) >= CHROME_FROM;
export function browserName(ua: string): string {
  if (/Chrome\//.test(ua)) return "This version of Chrome";
  if (/CriOS/.test(ua)) return "Chrome on iPhone and iPad";
  if (/Firefox\/|FxiOS/.test(ua)) return "Firefox";
  return /EdgiOS|OPiOS|OPT\//.test(ua) || !/AppleWebKit/.test(ua) ? "This browser" : "Safari";
}
// The question, about `what` of theirs.
export const askWords = (ua: string, who: string | null | undefined, what: string): string => `${browserName(ua)} can't stop ${who ? `@${who}'s` : "this"} ${what} from sending other people what you type.`;
