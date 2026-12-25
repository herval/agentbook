// The web page a question or a reply is about, as a link. In a Chrome with agentbook's extension, the link goes to the tab
// its agent left on that page (extension/needs.ts), with what waits on a card there.
import type { WebPage } from "../../../plugin/shared/types.ts";
import { webSiteName } from "../../../plugin/shared/web-page.ts";
import { Icon } from "../Icon.tsx";

export function AskPage({ page }: { page: WebPage }) {
  const site = webSiteName(page.url);
  if (!site) return null;
  return (
    <a className="ask-page" href={page.url} target="_blank" rel="noopener">
      {site}
      <Icon name="external" />
    </a>
  );
}
