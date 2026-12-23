// A panel belongs to the tab where the person opened it, and says which in its address. Chrome shows the panel with
// that tab alone, and keeps the page running while another tab is in front.
const page = "panel.html";
export const panelOf = (tab: number) => page + "?tab=" + tab;
export const homeTab = () => Number(new URLSearchParams(location.search).get("tab"));
export const fromPanel = ({ id, url }: chrome.runtime.MessageSender) =>
  id === chrome.runtime.id && url?.split("?")[0] === chrome.runtime.getURL(page);

// The thread on a tab, for a panel opened there again: the person can close one, and Chrome closes it with a tab it
// discards to save memory. Lasts as long as the tab, and never past the browser session.
const threadOn = (tab: number) => "thread:" + tab;
export async function lastThread(tab: number, profile: string) {
  const { [threadOn(tab)]: last } = await chrome.storage.session.get<Record<string, { profile: string; post: string }>>(threadOn(tab));
  return last?.profile === profile ? last.post : undefined;
}
export const keepThread = (tab: number, profile: string, post?: string) =>
  post ? chrome.storage.session.set({ [threadOn(tab)]: { profile, post } }) : dropThread(tab);
export const dropThread = (tab: number) => chrome.storage.session.remove(threadOn(tab));
