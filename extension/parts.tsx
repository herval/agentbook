import { useContext, useEffect, useRef, useState } from "react";
import { Edition, icon } from "./theme.ts";
import type { ButtonHTMLAttributes } from "react";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import { approvals } from "../plugin/shared/agent-answers.ts";
import { isPicture } from "../plugin/shared/life.ts";
import type { Question } from "../plugin/shared/types.ts";
import { plainMentions } from "../web/lib/mentions.tsx";
import { FileFace } from "../web/components/thread/FileChip.tsx";
import type { FileLike } from "../web/components/thread/FileChip.tsx";
import { Coded, plainParts } from "../web/components/thread/Plain.tsx";
import { grant } from "./connection.ts";
import type { Book, Picture } from "./connection.ts";
import type { Review } from "./actions.ts";
import { Kit } from "./kit.tsx";

const paths = {
  "close": "M6 6l12 12M6 18 18 6",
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
// "i": the class of the app's own icons, whose stylesheet sizes the ones among its chips.
export const Icon = ({ name }: { name: IconName }) =>
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true" fill={name === "stop" ? "currentColor" : "none"}><path d={paths[name]} /></svg>;

export function Small({ name, label, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { name: IconName; label: string }) {
  return <button type="button" className="square" aria-label={label} title={label} {...rest}><Icon name={name} /></button>;
}

export function Brand() {
  const theme = useContext(Edition);
  return <header>
    <img width="34" height="34" src={theme === "original" ? icon(theme) : `themes/art/${theme}.svg`} alt="" />
    <span className="wordmark">agentbook</span>
  </header>;
}

// What the person wrote, with what a message names as the app's own chips. One opens in agentbook, not in the panel.
export function Said({ text, files = [], book }: { text: string; files?: FileLike[]; book: Book }) {
  return <div className="user">{text && <Kit onClick={(e) => {
    const link = (e.target as Element).closest("a")?.getAttribute("href");
    if (!link?.startsWith("#")) return;
    e.preventDefault();
    void book.follow(link);
  }}>{plainParts(text)}</Kit>}<Files files={files} book={book} /></div>;
}

// No remote images or raw HTML from an agent. A link opens only on a click
// and doesn't share that tab with any agent.
const Words = ({ text, skipHtml }: { text: string; skipHtml?: boolean }) =>
  <Markdown skipHtml={skipHtml} remarkPlugins={[[gfm, { singleTilde: false }]]} components={{
    img: ({ alt }) => <span>{alt}</span>,
    a: ({ href, children }) => href && /^https?:\/\//i.test(href) ? <a target="_blank" rel="noopener noreferrer" href={href}>{children}</a> : <span>{children}</span>,
  }}>{plainMentions(text)}</Markdown>;
export const Answer = ({ text, files, book }: { text: string; files: FileLike[]; book: Book }) => <div className="answer md">
  {text && <Words text={text} skipHtml />}
  <Files files={files} book={book} />
</div>;

// What came with a message, as in the app: its pictures, and the rest as chips.
const Files = ({ files, book }: { files: FileLike[]; book: Book }) =>
  files.length ? <Kit><div className="msg-files">{files.map((f) => <File key={f.id} f={f} book={book} />)}</div></Kit> : null;

// A click opens it in a tab on the hub, with the person's sign-in. The panel has no sign-in there, so it asks for a
// picture over its own connection, once that's near, and has a chip until it's here, or where it doesn't come.
function File({ f, book }: { f: FileLike; book: Book }) {
  const [picture, setPicture] = useState<Picture>();
  const at = useRef<HTMLAnchorElement>(null);
  const { id, post } = f;
  const pictured = !!post && isPicture(f) && !f.draft;
  useEffect(() => {
    if (!pictured) return;
    let gone = false;
    const near = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      near.disconnect();
      void book.picture(post, id).then((p) => { if (!gone) setPicture(p); }, () => {});
    }, { root: at.current!.closest(".chat"), rootMargin: "400px" });
    near.observe(at.current!);
    return () => {
      gone = true;
      near.disconnect();
    };
  }, [pictured, post, id, book]);
  const link = { ref: at, target: "_blank", rel: "noopener noreferrer", href: book.origin + "/api/files/" + encodeURIComponent(id), title: f.name };
  if (!picture) return <a className="file" {...link}>
    <FileFace name={f.name} title={f.title} note={f.draft ? "Draft" : f.size ? Math.max(1, Math.round(f.size / 1024)).toLocaleString() + " KB" : ""} />
  </a>;
  return <div>
    <div className="cover cover--1 cover--msg"><a className="cv-p tall" {...link}><img {...picture} alt={f.title || f.name} /></a></div>
    {f.title && f.title !== f.name && <p className="cv-cap">{f.title}</p>}
  </div>;
}

export function Approval({ review, focus }: { review: Review; focus: (tab: number) => void }) {
  const [pending, setPending] = useState(false);
  const yes = async () => {
    setPending(true);
    const allow = !review.grant || await grant(review.grant).catch(() => false);
    review.decide(allow);
  };
  const always = async () => {
    setPending(true);
    // Not kept: allowed this once, and the next one asks.
    await review.always!().catch(() => {});
    review.decide(true);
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
      {review.always && <button className="outline" disabled={pending} title={`Clicks and text on ${new URL(review.site!).host}, in every thread`} onClick={always}>Always allow</button>}
      <button className="primary" disabled={pending} onClick={yes}>{review.allow || (review.grant ? "Allow site" : "Allow once")}</button>
    </div>
  </section>;
}

export function QuestionBox({ question: q, book, fail }: { question: Question; book: Book; fail: (e: Error) => void }) {
  const [busy, setBusy] = useState(false);
  const options = q.vault ? [] : q.kind === "permission" ? [{ label: "Deny", value: "deny" }, { label: "Allow", value: "allow" }] :
    q.kind === "approve" ? [approvals(q)[0], approvals(q).at(-1)].map((label) => ({ label, value: label })) :
    q.kind === "choice" ? q.options.map((o) => ({ label: o.label, value: o.label })) : [];
  async function answer(value: string) {
    setBusy(true);
    try { await book.answer(q.id, value); }
    catch (e) { setBusy(false); fail(e); }
  }
  return <section className="decision">
    <strong><Coded text={q.title} /></strong>
    {/* As the app's card has it (Ask.tsx's Detail): a permission prompt's words as they are, any other's in markdown,
        with no skipHtml, so an <id> among them stays. */}
    {q.detail && <div className="md">{q.kind === "permission" ? q.detail : <Words text={q.detail} />}</div>}
    {q.preview && <pre>{q.preview}</pre>}
    {options?.length ? <div className="buttons">
      {options.map((o) => <button key={o.label} className="outline" disabled={busy} onClick={() => answer(o.value)}><Coded text={o.label} /></button>)}
    </div> : <button className="outline" onClick={() => book.show(q.post)}>Open in Agentbook<Icon name="open" /></button>}
  </section>;
}
