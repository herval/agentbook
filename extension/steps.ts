// Several commands in one of a thread's own tabs, one after another, with a real mouse and keyboard (debug.ts). Each
// waits for its control. A button that pays, deletes, sends or publishes ends the run until the person allows it, with
// the steps before it done.
import { maxEdge, maxScreenshot } from "../plugin/shared/browser.ts";
import type { Screenshot, Step, StepsDone, WorkNeed } from "../plugin/shared/browser.ts";
import { BookError, pause } from "./connection.ts";
import type { DebugTab, Place } from "./debug.ts";
import { graveWords } from "./page.ts";
import type { Aim, PageOp, PageResult, Target } from "./page.ts";
import { pageUrl, site, siteAccess } from "./tabs.ts";
import type { OwnTabs, Snapshot } from "./tabs.ts";
import { cover, measure, still } from "./vision.ts";

// How long a control has to turn up.
const WAIT = 5000;
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "");

// What the person has to allow first, for the hub to ask.
export class Needs extends Error {
  need: WorkNeed;
  constructor(need: WorkNeed) {
    super("Needs approval.");
    this.need = need;
  }
}
export function needFor(s: Snapshot, { label, link }: Pick<Target, "label" | "link">, by?: WorkNeed["by"]): WorkNeed {
  const at = new URL(pageUrl(s));
  return { page: at.origin + at.pathname, label, ...(link && { link }), ...(by && { by }) };
}

export interface Run {
  tabs: OwnTabs;
  t: DebugTab;
  tab: number;
  steps: Step[];
  // A WorkNeed the person allowed, for one press.
  approved?: string;
  // Before the first thing done in the page.
  claim: () => Promise<unknown>;
  // Before those after: refused once the person stopped the thread.
  still: () => Promise<unknown>;
  // When the hub stops waiting.
  end: number;
}

export async function runSteps({ tabs, t, tab, steps, approved, claim, still: goOn, end }: Run): Promise<{ done: StepsDone; need?: WorkNeed }> {
  let heard = 0;
  let pressed = false;
  const first = approved;
  let over = false;
  const go = async () => {
    if (over) throw new Error("Out of time.");
    if (heard && Date.now() - heard < 700) return;
    await (heard ? goOn() : claim());
    heard = Date.now();
  };
  const page = (s: Snapshot, op: Omit<PageOp, "url" | "scope" | "embedded" | "until" | "words">) => t.unless(tabs.page(s, op));
  // A page that's on its way to another one is worth waiting for. What was named there may not be: that's an error.
  const passing = (e: Error) => /^(Tab moved or changed|Page changed)|No document with id|Frame with ID|frame was removed|No frame with id|Cannot access contents/i.test(e.message);
  async function retry<T>(ms: number, f: () => Promise<T | undefined>, why = () => "the page is still loading"): Promise<T> {
    const start = Date.now(), stop = Math.min(start + ms, end);
    for (;;) {
      if (t.dialog) throw new Error(t.said());
      const got = await f().catch((e) => { if (!passing(e)) throw e; return undefined; });
      if (got !== undefined) return got;
      if (Date.now() >= stop) throw new Error("Waited " + Math.max(1, Math.round((Date.now() - start) / 1000)) + " s: " + why() + ".");
      if (heard) await go();
      await pause(100);
    }
  }
  const settled = (frame?: string) => retry(8000, () => tabs.snapshot(tab, frame));

  // Where a control is, once it's there and in the same place twice.
  async function aim(step: Pick<Step, "frame">, aim: Aim, ms = WAIT): Promise<{ s: Snapshot; r: PageResult }> {
    let why = "the page is still loading";
    let last: PageResult | undefined;
    return retry(ms, async () => {
      const s = await tabs.snapshot(tab, step.frame);
      for (let i = 0; i < 4; i++) {
        const r = await page(s, { op: "aim", aim });
        if (r.wait) {
          why = r.wait;
          last = undefined;
          return undefined;
        }
        if (r.x === undefined || (last && last.x === r.x && last.y === r.y)) return { s, r };
        why = "the control is moving";
        last = r;
        await pause(40);
      }
      return undefined;
    }, () => why);
  }
  const placeOf = (s: Snapshot) => t.place(s.frame?.url);
  const allow = (need: WorkNeed) => {
    if (approved !== JSON.stringify(need)) throw new Needs(need);
    return true;
  };

  // The mouse put there, once what Chrome drew last has the control there, not an embedded page (leaving, in page.ts).
  async function point(s: Snapshot, place: Place, at: { x: number; y: number }) {
    if ((await page(s, { op: "drawn", at })).wait) {
      if (!await t.unless(t.draw())) throw new Error("Nothing was pressed: Chrome isn't drawing the page. The computer's screen is asleep or locked.");
      await page(s, { op: "drawn" });
    }
    await t.move(place, at);
  }
  // The mouse on the control, down and up. Whatever else gets there first, the page's guard stops the press.
  async function click(step: Step, need: "click" | "text"): Promise<{ s: Snapshot; place: Place }> {
    const where = step.at!;
    for (let i = 0; i < 4; i++) {
      const { s, r } = await aim(step, { need, where });
      if (r.target!.grave) allow(needFor(s, r.target!));
      const place = await placeOf(s);
      await go();
      await point(s, place, r as { x: number; y: number });
      const allowed = !!r.target!.grave;
      // The mouse alone can open a menu, or move things.
      const now = await page(s, { op: "aim", aim: { need, where, arm: true, allowed } });
      if (now.wait || now.x !== r.x || now.y !== r.y) continue;
      if (now.target!.grave) allow(needFor(s, now.target!));
      const { dialog } = t;
      await t.press(place, now as { x: number; y: number }, step.double);
      if (t.dialog && t.dialog !== dialog) t.dialog.allowed = allowed;
      // The page moved between the look and the press, which got nowhere: look again.
      // Not one the person allowed: part of that press may have counted, and one yes is for one press.
      const well = await landed(s);
      if (allowed) approved = undefined;
      if (!well && (allowed || step.double)) {
        pressed = true;
        throw new Error("The page changed under the press. Read the tab to see whether anything came of the press.");
      }
      if (!well) continue;
      return { s, place };
    }
    throw new Error("The control keeps moving. Nothing was pressed.");
  }
  async function landed(s: Snapshot) {
    // The page can be gone already, by the press.
    const r = t.dialog ? {} : await page(s, { op: "landed" }).catch(() => ({} as PageResult));
    if (r.missed) return false;
    pressed = true;
    return true;
  }
  // What came of a press, as far as shows at once.
  async function after(had: number[]) {
    await pause(150);
    const { files } = t;
    t.files = false;
    const opened = tabs.ids.filter((id) => !had.includes(id));
    return {
      done: true, ...(opened.length && { opened }), ...(files && { asks: "The page wants a file, which only the person can add." }),
      ...(t.dialog && { dialog: t.dialog.message.slice(0, 500) }),
    };
  }
  async function shoot(): Promise<Screenshot> {
    const s = await settled();
    const before = await measure(s);
    await go();
    const data = await t.unless(t.screenshot());
    const now = await measure(s);
    still(before, now);
    await tabs.assert(s);
    // An extension's page can't fetch a data: address.
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: "image/png" }));
    if (before.zoom !== 1 || Math.abs(image.width / image.height - before.width / before.height) > .02) throw new Error("Screenshot size differs from the page.");
    const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale)), height = Math.max(1, Math.round(image.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0, width, height);
    cover(ctx, before.rects, width, height);
    for (const quality of [.85, .7, .5, .3]) {
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality })).arrayBuffer());
      if (bytes.length * 4 / 3 > maxScreenshot - 512) continue;
      let raw = "";
      for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return { tab, width, height, data: btoa(raw) };
    }
    throw new Error("Screenshot too large.");
  }
  // On the way to another page: until that one's there.
  async function travel(leave: () => Promise<unknown>) {
    await go();
    const was = await chrome.webNavigation.getFrame({ tabId: tab, frameId: 0 }).catch(() => null);
    await leave();
    const until = Date.now() + 1500;
    while (Date.now() < until && !t.dialog && (await chrome.webNavigation.getFrame({ tabId: tab, frameId: 0 }).catch(() => null))?.documentId === was?.documentId) await pause(50);
    if (t.dialog) return { dialog: t.dialog.message.slice(0, 500) || "Leave the page?" };
    const u = new URL((await settled()).url);
    return { url: u.origin + u.pathname };
  }

  let shot: Screenshot | undefined;
  async function run(step: Step): Promise<object> {
    const had = tabs.ids;
    if (t.dialog && step.do !== "dialog" && step.do !== "console" && step.do !== "network") throw new Error(t.said());
    switch (step.do) {
      case "click":
        await click(step, "click");
        return after(had);
      case "check": case "uncheck": {
        const want = step.do === "check";
        const checked = async () => {
          const { r } = await aim(step, { need: "over", where: step.at });
          if (r.checked === undefined) throw new Error("Not a checkbox.");
          return r.checked;
        };
        if (await checked() === want) return { done: true, already: true };
        await click(step, "click");
        const came = await after(had);
        if (!t.dialog && await checked() !== want) throw new Error("Pressed, and still " + (want ? "un" : "") + "checked.");
        return came;
      }
      case "hover": {
        const { s, r } = await aim(step, { need: "over", where: step.at });
        const place = await placeOf(s);
        await go();
        await point(s, place, r as { x: number; y: number });
        return after(had);
      }
      case "fill": case "type": {
        const { s, place } = await click(step, "text");
        if (t.dialog) throw new Error(t.said());
        await page(s, { op: "caret", caret: step.do === "fill" ? "all" : "end" });
        if (step.do === "fill") await (step.text ? t.insert(step.text, place.session) : t.key("Delete", place.session));
        else for (const c of step.text!) {
          if (t.dialog) break;
          await go();
          await t.key(c, place.session);
        }
        return after(had);
      }
      case "press": {
        const ask = { need: "key", where: step.at, key: step.key } as const;
        const { s, r } = await aim(step, ask);
        const last = step.key!.split("+").pop();
        const by = last === "Enter" && r.inField ? "Enter" : last === "Delete" || last === "Backspace" ? "Delete" : undefined;
        if (r.target!.grave) allow(needFor(s, r.target!, by));
        const allowed = !!r.target!.grave;
        const place = await placeOf(s);
        await go();
        const now = await page(s, { op: "aim", aim: { ...ask, arm: true, allowed } });
        if (now.target?.grave) allow(needFor(s, now.target, by));
        await t.key(step.key!, place.session);
        if (t.dialog) t.dialog.allowed = allowed;
        if (!await landed(s)) throw new Error("The focus moved, so nothing was pressed. Read the tab again.");
        if (allowed) approved = undefined;
        return after(had);
      }
      case "select":
        await aim(step, { need: "there", where: step.at });
        await go();
        await aim(step, { need: "option", where: step.at, option: step.text });
        return after(had);
      case "drag": {
        const over = { need: "over" } as const;
        await aim(step, { ...over, where: step.to });
        const { s, r: from } = await aim(step, { ...over, where: step.at });
        const to = await page(s, { op: "aim", aim: { ...over, where: step.to, arm: false } });
        if (to.wait) throw new Error("Both ends of the drag have to fit in the window.");
        if (to.target!.grave) allow(needFor(s, to.target!, "drop"));
        const place = await placeOf(s);
        await go();
        await point(s, place, from as { x: number; y: number });
        if (to.target!.grave) approved = undefined;
        pressed = true;
        await t.drag(place, from as { x: number; y: number }, to as { x: number; y: number });
        return after(had);
      }
      case "scroll": {
        if (step.at) {
          await go();
          await aim(step, { need: "view", where: step.at });
          return { done: true };
        }
        const s = await settled(step.frame);
        await go();
        return page(s, { op: "run", command: { action: "scroll", tab, direction: step.direction! } });
      }
      case "wait": {
        const ms = (step.seconds ?? 10) * 1000;
        await go();
        if (!step.at && !step.text) {
          for (const until = Math.min(Date.now() + ms, end); Date.now() < until;) {
            await pause(Math.min(500, Math.max(0, until - Date.now())));
            await go();
          }
          return { done: true };
        }
        const what = step.text ? `“${step.text}”` : "the control";
        await retry(ms, async () => {
          const s = await tabs.snapshot(tab, step.frame);
          const there = step.at ? !(await page(s, { op: "aim", aim: { need: "there", where: step.at } })).wait : !!(await page(s, { op: "search", text: step.text })).done;
          if (!there !== !!step.gone) await pause(250);
          return !there === !!step.gone || undefined;
        }, () => step.gone ? what + " is still there" : "no " + what.replace(/^the /, "such "));
        return { done: true };
      }
      case "find": {
        const s = await settled(step.frame);
        await go();
        const { controls, lines } = await page(s, { op: "search", text: step.text });
        return { controls, lines };
      }
      case "read": {
        const s = await settled(step.frame);
        await go();
        return page(s, { op: "run", command: { action: "read", tab, offset: step.offset! } });
      }
      case "screenshot":
        shot = await shoot();
        return { done: true };
      case "dialog": {
        if (!t.dialog) await retry(1500, async () => t.dialog && true, () => "the page shows no dialog").catch((e) => { if (!t.dialog) throw e; });
        const { message, type, allowed } = t.dialog!;
        // The press that opened it had a yes of its own.
        if (step.accept && !allowed && /confirm|prompt/.test(type) && new RegExp(graveWords, "i").test(plain(message))) {
          const u = new URL((await chrome.tabs.get(tab)).url!);
          allow({ page: u.origin + u.pathname, label: message.replace(/\s+/g, " ").trim().slice(0, 300), by: "dialog" });
          approved = undefined;
        }
        await go();
        pressed = true;
        await t.answer(step.accept!, step.text);
        return after(had);
      }
      case "goto":
        if (!site(step.url, tabs.books)) throw new Error("Chrome can't open the URL.");
        if (!await siteAccess(step.url!)) throw new Error("Chrome keeps Agentbook off " + new URL(step.url!).host + ".");
        return travel(() => chrome.tabs.update(tab, { url: step.url }));
      case "back": case "forward":
        return travel(() => (step.do === "back" ? chrome.tabs.goBack(tab) : chrome.tabs.goForward(tab)).catch(() => { throw new Error("No page to go " + step.do + " to."); }));
      case "reload":
        return travel(() => chrome.tabs.reload(tab));
      case "console": case "network": {
        await go();
        const fresh = await t.listen(step.do);
        const mask = (s: string) => s.replace(/(?:Bearer\s+\S+|(?:sk-|gh[pousr]_|xox[baprs]-|eyJ)[\w.-]{12,}|[\w-]{40,}|(?:\d[ -]?){14,19})/gi, "[redacted]");
        return { entries: fresh.splice(0).slice(-60).map((e) => ({ ...e, text: mask(e.text) })) };
      }
    }
  }

  const done: StepsDone = { steps: [] };
  const finish = () => {
    if (shot) done.shot = shot;
    // Together, what the steps read can be more than one answer holds.
    while (JSON.stringify(done.steps).length > 60_000) {
      const size = (s: object) => JSON.stringify(s).length;
      const big = done.steps.reduce((a, b) => size(b) > size(a) ? b : a);
      done.steps[done.steps.indexOf(big)] = { do: big.do, error: "Too long beside the others. Read in a call of its own." };
    }
    if (done.error && first && !pressed && !done.steps.length) done.untouched = true;
    return done;
  };
  for (const step of steps) {
    try {
      if (Date.now() >= end - 500) throw new Error("Out of time. Call steps again from this one on.");
      // Chrome can leave a call unanswered. The agent hears so in time, and what's left of the step does nothing more.
      const late = pause(end - Date.now()).then(() => {
        over = true;
        t.stuck = !!t.doing && !t.dialog;
        throw new Error("Out of time" + (t.doing ? ": Chrome didn't answer " + t.doing : "") + ". Check the page before going on.");
      });
      late.catch(() => {});
      done.steps.push({ do: step.do, ...await Promise.race([run(step), late]) });
    } catch (e) {
      // Stopped, or the hub has gone: nobody's waiting for the rest.
      if (e instanceof BookError) throw e;
      if (e instanceof Needs) {
        if (!heard) throw e;
        return { done: finish(), need: e.need };
      }
      done.failed = done.steps.length + 1;
      done.error = (e as Error).message;
      break;
    }
  }
  if (!heard) await claim();
  return { done: finish() };
}
