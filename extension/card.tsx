// What waits for the person on a web page, on a card there: the app's own question or reply, answered as in the app. The
// worker says which one (needs.ts), and host.ts, in the page, gives the card its place.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SyntheticEvent } from "react";
import { createRoot } from "react-dom/client";
import type { PageNeed } from "../plugin/shared/chrome.ts";
import { wholeName } from "../plugin/shared/ids.ts";
import { sameWebPage } from "../plugin/shared/web-page.ts";
import { Avatar } from "../web/components/Avatar.tsx";
import { Icon, IconSprite } from "../web/components/Icon.tsx";
import { AskBlock } from "../web/components/post/Ask.tsx";
import { quickOk } from "../web/components/thread/Bubble.tsx";
import { MoveBlock } from "../web/components/thread/reply-shapes.tsx";
import { QuickRow, useShape, VERDICT_WORD } from "../web/components/thread/ReplyShape.tsx";
import { sayToThread } from "../web/components/thread/send.ts";
import { WordsBox } from "../web/components/WordsBox.tsx";
import { ago } from "../web/lib/format.ts";
import { setDraft, useDraft } from "../web/lib/hooks.ts";
import { plainMentions } from "../web/lib/mentions.tsx";
import { rowReply } from "../web/lib/row-ask.ts";
import { useToast } from "../web/lib/toast.ts";
import type { Message, Thread } from "../web/lib/types.ts";
import { InboxReplyBody } from "../web/views/feed/InboxDeck.tsx";
import { saved } from "./account.ts";
import { answerWith } from "./app-api.ts";
import { Book } from "./connection.ts";
import type { CardSays } from "./host.ts";
import { Kit, takeNeed } from "./kit.tsx";
import type { Needs } from "./needs.ts";
import { keepMode, useEdition } from "./theme.ts";

const memory = chrome.storage.session;
// How long the whole card has been in plain view, and the same, before a press on it counts: long enough to see what
// it's on. A page can put something over the card, or have the person click where the card is about to be. A press that
// doesn't count starts the wait anew, so somebody clicking away at something else never gets there.
const SEEN_MS = 600;
// Something of the page's over the card for this long: the card goes on top.
const COVERED_MS = 1000;

// Chrome's own word for whether the person can see the card: nothing over it, and none of it cut off. When the page has
// changed how wide it is, for however short, it's seen anew.
function useSeen(what: string, say: (m: CardSays) => void) {
  const mark = useRef<HTMLDivElement>(null);
  const [clear, setClear] = useState(false);
  const [times, setTimes] = useState(0);
  const [seen, setSeen] = useState(false);
  const anew = () => setTimes((n) => n + 1);
  useEffect(() => {
    const o = new IntersectionObserver((all) => {
      const { isVisible, intersectionRatio } = all.at(-1) as IntersectionObserverEntry & { isVisible: boolean };
      setClear(isVisible && intersectionRatio > .99);
    }, { threshold: [0, .5, .99, 1], trackVisibility: true, delay: 100 } as IntersectionObserverInit);
    o.observe(mark.current!);
    let was = innerWidth;
    const sized = () => {
      if (innerWidth !== was) anew();
      was = innerWidth;
    };
    addEventListener("resize", sized);
    return () => {
      o.disconnect();
      removeEventListener("resize", sized);
    };
  }, []);
  useEffect(() => {
    setSeen(false);
    const t = setTimeout(() => (clear ? setSeen(true) : say({ card: "top" })), clear ? SEEN_MS : COVERED_MS);
    return () => clearTimeout(t);
  }, [clear, what, times]);
  return [mark, seen, anew] as const;
}

// A hand brings the pointer to what it presses, over the card in many small steps. An agent's tools have it there in one
// jump: their click on the page can land here, on what's shown to its person. So can a click on a window that was over
// this one and closed just before: the pointer has only now turned up here, or has hardly moved. What has the pointer
// jump for a person (a remote screen) presses again, sooner than an agent would.
const STEP = 40;
const WAY = 10;
const HERE_MS = 300;
const AGAIN_MS = 3000;
type Spot = { x: number; y: number; at: number };
let way: { from: Spot; last: Spot; steps: number; far: number } | undefined;
let missed: Spot | undefined;
const placeOf = (e: MouseEvent): Spot => ({ x: e.clientX, y: e.clientY, at: e.timeStamp });
const apart = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y);
addEventListener("pointermove", (e) => {
  const to = placeOf(e);
  const quick = !!way && to.at - way.last.at < 100;
  if (!way || (!quick && apart(to, way.last) >= STEP)) return void (way = { from: to, last: to, steps: 0, far: 0 });
  if (!apart(to, way.last)) return;
  if (quick) way.steps++;
  way.far = Math.max(way.far, apart(to, way.from));
  way.last = to;
}, true);
const left = () => { way = missed = undefined; };
document.documentElement.addEventListener("pointerleave", left);
addEventListener("blur", left);
function byHand(e: Event) {
  if (!(e instanceof PointerEvent) || e.pointerType !== "mouse") return true;
  const to = placeOf(e);
  if (way && way.steps > 1 && way.far >= WAY && to.at - way.from.at >= HERE_MS && apart(to, way.last) < STEP) return true;
  const again = !!missed && apart(to, missed) < STEP && to.at - missed.at > SEEN_MS && to.at - missed.at < AGAIN_MS;
  missed = to;
  return again;
}

const draftKey = ({ question: q, thread }: PageNeed) => (q ? "ask:" + q.id : "c:" + thread.id);
// What's written so far stays through the page's next load, as a sign-in's.
function useKeptDraft(need: PageNeed) {
  const key = draftKey(need);
  const [draft] = useDraft(key);
  useEffect(() => {
    const t = setTimeout(() => void (draft ? memory.set({ ["draft:" + key]: draft }) : memory.remove("draft:" + key)), 200);
    return () => clearTimeout(t);
  }, [key, draft]);
}

function Reply({ thread, name, m, row }: { thread: PageNeed["thread"]; name: string; m: Message; row: Thread }) {
  const act = quickOk(m, row);
  const { cx } = useShape({ m, s: row, act });
  const { verdict: v, move, replies = [] } = m.shape!;
  // With something to press in the reply already, what it suggests saying is a press away.
  const picks = act && !rowReply(m.shape).inside ? replies.slice(0, 3) : [];
  const [open, setOpen] = useState(!v?.line);
  const words = <WordsBox draft={"c:" + thread.id} placeholder={"Message " + name} label={"Message " + name} send={(text) => sayToThread(thread.id, text)} />;
  if (open) return <><InboxReplyBody m={m} s={row} quick={act} back={false} />{words}</>;
  return <div className="ask">
    <p className="ask-flag"><Icon name="hand" />{VERDICT_WORD[v!.kind]}<span className="muted">{ago(m.at)}</span></p>
    <p className="ask-q">{plainMentions(v!.line)}</p>
    {move && <MoveBlock cx={cx} mv={move} />}
    <div className="ask-row-acts">
      {picks.length > 0 && <QuickRow s={row} m={m} picks={picks} />}
      {m.text && <button className="btn btn--sm" type="button" onClick={() => setOpen(true)}>Full reply</button>}
    </div>
    {words}
  </div>;
}

function Card({ need, book, row, folded, say }: { need: PageNeed; book: Book; row: Thread; folded: boolean; say: (m: CardSays) => void }) {
  const { thread, agent, question, reply } = need;
  const box = useRef<HTMLDivElement>(null);
  const toast = useToast((s) => s.toast);
  const [mark, seen, anew] = useSeen(JSON.stringify([question, reply]), say);
  useKeptDraft(need);
  useLayoutEffect(() => {
    const tell = () => say({ card: "size", width: folded ? 48 : 360, height: box.current!.offsetHeight, folded });
    const o = new ResizeObserver(tell);
    o.observe(box.current!);
    // Until the page shows the frame, Chrome draws nothing in it, and an observer hears nothing.
    tell();
    return () => o.disconnect();
  }, [folded]);
  const fold = (yes: boolean) => void memory.get<{ folded?: string[] }>("folded").then(({ folded: all = [] }) =>
    memory.set({ folded: [...all.filter((k) => k !== need.key), ...(yes ? [need.key] : [])] }));
  const early = (e: SyntheticEvent) => {
    if (seen && e.nativeEvent.isTrusted && byHand(e.nativeEvent)) return;
    anew();
    e.preventDefault();
    e.stopPropagation();
  };
  const title = thread.title || wholeName(thread.label, agent.name);
  return <Kit className={"pc" + (folded ? " is-folded" : "")}>
    <div ref={box}>
      {folded ? <button className="pc-tab" type="button" aria-label={title + " needs you"} title={title} onClick={() => fold(false)}><Avatar agent={agent.id} on="needs" /></button> : <>
        <div className="pc-top">
          <button className="pc-who" type="button" onClick={() => void book.show(thread.id)}><Avatar agent={agent.id} size="av--xs" /><b>{title}</b></button>
          <button className="icon-btn" type="button" aria-label="Hide" title="Hide" onClick={() => fold(true)}><Icon name="minus" /></button>
        </div>
        <div className="pc-body" data-early={seen ? undefined : ""} onClickCapture={early} onSubmitCapture={early} onKeyDownCapture={(e) => { if (e.key === "Enter") early(e); }} onClick={(e) => {
          const link = (e.target as Element).closest("a")?.getAttribute("href");
          if (!link?.startsWith("#")) return;
          e.preventDefault();
          void book.follow(link);
        }}>
          {question ? <AskBlock q={question} onPage /> : <Reply thread={thread} name={wholeName(thread.label, agent.name)} m={reply!} row={row} />}
          {toast && <p className="pc-said" role="status">{toast.message}</p>}
        </div>
      </>}
    </div>
    <div className="pc-mark" ref={mark} />
    <IconSprite />
  </Kit>;
}

// On a page, what's said of that page is no link to it.
function onTab({ reply, ...need }: PageNeed, url = ""): PageNeed {
  if (!reply?.shape) return { ...need, reply };
  const { web: _here, move, ...shape } = reply.shape;
  const steps = move?.steps.map(({ link, ...x }) => (link && !sameWebPage(link, url) ? { ...x, link } : x));
  return { ...need, reply: { ...reply, shape: { ...shape, ...(move && { move: { ...move, steps } }) } } };
}

function App({ needs, need, ...rest }: Omit<Parameters<typeof Card>[0], "need"> & { needs?: Needs; need?: PageNeed }) {
  useEdition(needs?.theme);
  useEffect(() => { if (!need) rest.say({ card: "close" }); }, [need]);
  return need ? <Card key={need.key} need={need} {...rest} /> : null;
}

async function start() {
  const [profile, tab, kept] = await Promise.all([saved(), chrome.tabs.getCurrent(), memory.get<Record<string, unknown>>(null)]);
  if (!profile || !tab?.id) return;
  const { id, windowId } = tab;
  const book = new Book(profile, windowId);
  await keepMode(book);
  for (const [key, words] of Object.entries(kept)) if (key.startsWith("draft:")) setDraft(key.slice(6), String(words));
  const say = (m: CardSays) => void chrome.tabs.sendMessage(id, m, { frameId: 0 }).catch(() => {});
  const root = createRoot(document.getElementById("root")!);
  let { needs, folded = [] } = kept as { needs?: Needs; folded?: string[] };
  // `now`: as it's kept this moment, for a page that comes back from being put away, when a change may have passed it by.
  async function draw(now = false) {
    if (now) ({ needs, folded = [] } = await memory.get<{ needs?: Needs; folded?: string[] }>(["needs", "folded"]));
    const { url } = await chrome.tabs.get(id!);
    const found = needs?.profile === profile!.id ? needs.needs.find((n) => n.key === needs!.cards[id!]) : undefined;
    const need = found && onTab(found, url);
    if (need) answerWith(book, need.key);
    root.render(<App {...{ needs, need, book, say }} row={need ? takeNeed(need) : {} as Thread} folded={!!need && folded.includes(need.key)} />);
  }
  memory.onChanged.addListener((changes) => {
    if (!changes.needs && !changes.folded) return;
    if (changes.needs) needs = changes.needs.newValue as Needs | undefined;
    if (changes.folded) folded = changes.folded.newValue as string[] || [];
    void draw();
  });
  addEventListener("pageshow", (e) => { if (e.persisted) void draw(true); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void draw(true); });
  await draw();
}
void start();
