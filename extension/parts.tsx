import { useContext, useState } from "react";
import { Edition, icon } from "./theme.ts";
import type { ButtonHTMLAttributes } from "react";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import type { BrowserHome } from "../plugin/shared/browser.ts";
import type { Question } from "../plugin/shared/types.ts";
import { grant } from "./connection.ts";
import type { Book } from "./connection.ts";
import type { Review } from "./actions.ts";

const paths = {
  "close": "M6 6l12 12M6 18 18 6",
  "history": "M3 4v6h6M3.5 9a9 9 0 1 1 1 8M12 7v5l4 2",
  "write": "M12 5H4v15h15v-8M9 15l1-4 9-9 3 3-9 9z",
  "send": "M12 20V4M5 11l7-7 7 7",
  "fast": "m3 5 8 7-8 7zM13 5l8 7-8 7z",
  "hand": "M6 12V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v6-4a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-13 4L2 13q0-3 3-1l2 2",
  "slash": "M15 4 9 20",
  "tabs": "M7 7h14v14H7zM3 15V3h13",
  "check": "m4 12 5 5L20 6",
  "down": "m6 9 6 6 6-6",
  "right": "m9 6 6 6-6 6",
  "code": "M8 7l-5 5 5 5m8-10 5 5-5 5",
  "plus": "M5 12h14M12 5v14",
  "stop": "M6 6h12v12H6z",
  "open": "M10 5H5v14h14v-5M14 4h6v6M9 15 20 4",
  "target": "M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16M12 2v4m0 12v4M2 12h4m12 0h4M10 12a2 2 0 0 1 4 0 2 2 0 0 1-4 0",
  "phone": "M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2M11 18h2",
  "edit": "M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4",
  "screen": "M3 4h18v15H3zM3 9h18",
  "camera": "M3 7h4l2-3h6l2 3h4v13H3zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 1 0 0-7",
  "frame": "M3 3h18v18H3zM8 8h9v9H8z",
  "clock": "M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 7v5l4 2",
  "alert": "M12 4v10m0 4v1"
};
type IconName = keyof typeof paths;
export const Icon = ({ name }: { name: IconName }) =>
  <svg viewBox="0 0 24 24" aria-hidden="true" fill={name === "stop" ? "currentColor" : "none"}><path d={paths[name]} /></svg>;

export function Small({ name, label, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { name: IconName; label: string }) {
  return <button type="button" className="square" aria-label={label} title={label} {...rest}><Icon name={name} /></button>;
}

export function Brand({ children }: { children?: React.ReactNode }) {
  const theme = useContext(Edition);
  return <header>
    <img width="34" height="34" src={theme === "original" ? icon(theme) : `themes/art/${theme}.svg`} alt="" />
    <span className="wordmark">agentbook</span>
    <nav>{children}</nav>
  </header>;
}

export function History({ data, choose }: { data: BrowserHome; choose: (post: string) => void }) {
  const [query, setQuery] = useState("");
  const threads = data.threads.filter((s) => s.title.toLowerCase().includes(query.toLowerCase().trim()));
  return <>
    {data.threads.length > 5 && <input type="search" placeholder="Search threads" aria-label="Search threads" value={query} onChange={(e) => setQuery(e.target.value)} />}
    {!threads.length && <p>{query ? "No matches." : "No threads yet."}</p>}
    {threads.map((s) => <button type="button" key={s.id} onClick={() => choose(s.id)}>
      <Icon name="history" /><span className="clip">{s.title}</span>
      <time dateTime={s.updated}>{new Date(s.updated).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</time>
    </button>)}
  </>;
}

// No remote images or raw HTML from an agent. A link opens only on a click
// and doesn't share that tab with any agent.
export function Answer({ text, name }: { text: string; name: string }) {
  const theme = useContext(Edition);
  return <div className="answer">
    <Markdown skipHtml remarkPlugins={[gfm]} components={{
      img: ({ alt }) => <span>{alt}</span>,
      a: ({ href, children }) => href && /^https?:\/\//i.test(href) ? <a target="_blank" rel="noopener noreferrer" href={href}>{children}</a> : <span>{children}</span>,
    }}>{text}</Markdown>
    <div className="sign"><img src={icon(theme)} width="22" height="22" alt="" />{name}</div>
  </div>;
}

export function Approval({ review, focus }: { review: Review; focus: (tab: number) => void }) {
  const [pending, setPending] = useState(false);
  const yes = async () => {
    setPending(true);
    const allow = !review.grant || await grant(review.grant).catch(() => false);
    review.decide(allow);
  };
  return <section className="decision" aria-live="polite">
    <div className="row"><strong>{review.verb}</strong>
      {review.site && (review.tab ? <button className="source" onClick={() => focus(review.tab!)}>{review.site}<Icon name="open" /></button> : <bdi>{review.site}</bdi>)}
    </div>
    {review.parent && <div className="frame-origin">Embedded on <bdi>{review.parent}</bdi></div>}
    {review.target && <div className="target" dir="auto">{review.target}</div>}
    {review.text !== undefined && <pre>{review.text || "Clear field"}</pre>}
    <div className="buttons">
      <button className="outline" onClick={() => review.decide(false)}>Decline</button>
      <button className="primary" disabled={pending} onClick={yes}>{review.allow || (review.grant ? "Allow site" : "Allow once")}</button>
    </div>
  </section>;
}

export function QuestionBox({ question: q, book, fail }: { question: Question; book: Book; fail: (e: Error) => void }) {
  const [busy, setBusy] = useState(false);
  const options = q.kind === "permission" ? [{ label: "Deny", value: "deny" }, { label: "Allow", value: "allow" }] :
    q.kind === "approve" ? [q.options[0]?.label || "Approve", q.options[1]?.label || "Reject"].map((label) => ({ label, value: label })) :
    q.kind === "choice" ? q.options.map((o) => ({ label: o.label, value: o.label })) : [];
  async function answer(value: string) {
    setBusy(true);
    try { await book.answer(q.id, value); }
    catch (e) { setBusy(false); fail(e); }
  }
  return <section className="decision">
    <strong>{q.title}</strong>
    {q.detail && <div>{q.detail}</div>}
    {q.preview && <pre>{q.preview}</pre>}
    {options?.length ? <div className="buttons">
      {options.map((o) => <button key={o.label} className="outline" disabled={busy} onClick={() => answer(o.value)}>{o.label}</button>)}
    </div> : <button className="outline" onClick={() => book.show(q.post)}>Open in Agentbook<Icon name="open" /></button>}
  </section>;
}
