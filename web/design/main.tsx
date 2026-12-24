// A design system's page, in its frame (plugin/shared/design-system.ts says how it's kept, server/design-frame.ts how it's
// served): its cover, its colors, type and sizes, its components, its pictures, and how it's used in words.
//
// What's drawn here has two looks that must not mix. The page around is agentbook's (design.css). A sample is the
// system's: its tokens.css applies in a shadow root, or in the frame a component's preview.html has to itself. What a
// value comes to is read from tokens.css too, so what's seen here is what an artifact that follows the system gets.
//
// It opens in the theme that agentbook is in, when the system has one by that name, until someone picks another. Its #name is
// a component's, or a section's.

import "../themes/editor.ts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { DesignAsset, DesignData, DesignPart, DesignToken } from "../../plugin/shared/design-system.ts";
import { chosen, facesIn, forHost, groundOf, grouped, intro, words } from "./read.ts";

type Said = Partial<DesignData> & { error?: string; title: string };
const said: Said = JSON.parse(document.getElementById("agentbook-design")?.textContent || "{}");
const d: DesignData = { themes: ["light"], css: "", tokens: [], readme: "", sections: [], components: [], assets: [], wrong: said.error ? [said.error] : [], ...said };
document.getElementById("design-old")?.remove();
const faces = document.createElement("style");
faces.textContent = facesIn(d.css);
document.head.append(faces);

const tell = (m: object) => parent !== window && parent.postMessage({ relic: 1, agentbook: 1, ...m }, "*");
const hostTheme = () => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");

/* ---------- what's the system's ---------- */

const sheet = new CSSStyleSheet();
sheet.replaceSync(forHost(d.css));
const plain = new CSSStyleSheet();
plain.replaceSync(":host{display:block;overflow:hidden}.w{overflow-wrap:anywhere}");
// What each name comes to in a theme, by tokens.css.
function valuesIn(theme: string): (name: string) => string {
  const el = document.createElement("div");
  el.hidden = true;
  el.dataset.theme = theme;
  el.attachShadow({ mode: "open" }).adoptedStyleSheets = [sheet];
  document.body.append(el);
  const now = getComputedStyle(el);
  const all = new Map(d.tokens.map((t) => [t.name, now.getPropertyValue(`--${t.name.replace(/\\/g, "")}`).trim()]));
  el.remove();
  return (name) => all.get(name) || "";
}
// Words in one of its type styles.
function Sample({ theme, name, children }: { theme: string; name: string; children: string }) {
  const at = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = at.current!.shadowRoot || at.current!.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [sheet, plain];
    const el = document.createElement("div");
    el.className = `w ${name}`;
    el.textContent = children;
    root.replaceChildren(el);
  }, [name, children]);
  return <div className="sample" data-theme={theme} ref={at} />;
}

/* ---------- a component ---------- */

const FULL = 1200; // the width of one that says none, where there's room
const from = new Map<MessageEventSource, (m: Record<string, unknown>) => void>();
addEventListener("message", (e) => {
  const m = e.data;
  if (m?.relic !== 1 || !e.source) return;
  if (e.source !== parent) from.get(e.source)?.(m);
});
// Its preview in a frame of its own, at the size it says, made smaller where there's less room. It loads once it's near.
function Preview({ part, theme, ground }: { part: DesignPart; theme: string; ground: string }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [room, setRoom] = useState(0);
  const [near, setNear] = useState(false);
  const [tall, setTall] = useState(0);
  const [wide, setWide] = useState(0);
  const grew = useRef(0);
  const first = useRef(theme);
  useLayoutEffect(() => {
    const el = box.current!;
    const size = new ResizeObserver(() => setRoom(el.clientWidth));
    size.observe(el);
    const see = new IntersectionObserver((x) => x.some((y) => y.isIntersecting) && setNear(true), { rootMargin: "600px" });
    see.observe(el);
    const all = () => setNear(true);
    document.addEventListener("design-look", all);
    return () => (size.disconnect(), see.disconnect(), document.removeEventListener("design-look", all));
  }, []);
  const source = () => frame.current?.contentWindow || null;
  useEffect(() => {
    const w = source();
    if (!near || !w) return;
    from.set(w, (m) => {
      if (m.type === "size") {
        frame.current?.setAttribute("data-said", JSON.stringify({ wide: Number(m.wide) || 0, height: Math.round(Number(m.height)) || 0, empty: !!m.empty }));
        // One that says no width and doesn't fit the room there is, is drawn as wide as it needs, and made smaller.
        if (!part.width && Number(m.wide) > 0) setWide(Math.min(2400, Number(m.wide)));
        const h = Math.min(6000, Math.round(Number(m.height)) || 0);
        // One as tall as its frame would grow with it for ever.
        if (!part.height && h && grew.current < 6) setTall((was) => (Math.abs(was - h) > 1 ? (grew.current++, h) : was));
      }
      if (m.type === "open" && typeof m.url === "string" && navigator.userActivation?.isActive) tell({ type: "open", url: m.url });
    });
    return () => void from.delete(w);
  }, [near]);
  useEffect(() => {
    source()?.postMessage({ relic: 1, agentbook: 1, type: "theme", theme }, "*");
    grew.current = 0;
  }, [theme]);
  const width = part.width || wide || Math.min(room, FULL);
  const height = part.height || tall || 160;
  const scale = room && width > room ? room / width : 1;
  return (
    <div className="stage" ref={box} style={{ height: Math.ceil(height * scale), background: ground }}>
      {near && room ? <iframe ref={frame} title={part.name} data-part={part.name} data-width={part.width || undefined} data-height={part.height || undefined} src={`components/${encodeURIComponent(part.name)}/preview.html?theme=${encodeURIComponent(first.current)}`} sandbox="allow-scripts" style={{ width, height, transform: scale < 1 ? `scale(${scale})` : undefined }} /> : null}
    </div>
  );
}
// A post, a poster or a slide, which says its whole size, goes beside others of its kind: a page of them, one under the
// other, is as long as a street.
const across = ({ width, height }: DesignPart) => (width < 700 || height < 500 ? "" : height > width * 0.9 ? " is-third" : " is-half");
function Part({ part, theme, ground }: { part: DesignPart; theme: string; ground: string }) {
  const [line, more] = useMemo(() => intro(part.readme), [part]);
  const about = part.about || line;
  return (
    <article id={part.name} className={`part${across(part)}`}>
      <h3>{words(part.name)}</h3>
      {about ? <p className="about">{about}</p> : null}
      {part.preview ? <Preview part={part} theme={theme} ground={ground} /> : null}
      {more ? (
        <details>
          <summary>Usage</summary>
          <Prose text={part.readme} at={`components/${part.name}/`} />
        </details>
      ) : null}
    </article>
  );
}

/* ---------- its words ---------- */

// Markdown of the system's, with no HTML of its own. A file it names is beside it (`at`), and a link to one of its
// components goes to that here.
function Prose({ text, at = "" }: { text: string; at?: string }) {
  const own = (ref: string) => {
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(ref)) return null;
    const path = at.split("/").filter(Boolean);
    for (const x of decodeURI(ref).split(/[?#]/)[0].split("/")) if (x === "..") path.pop();
    else if (x && x !== ".") path.push(x);
    return path;
  };
  return (
    <div className="prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <h4 className="h1">{children}</h4>,
          h2: ({ children }) => <h4>{children}</h4>,
          h3: ({ children }) => <h5>{children}</h5>,
          table: ({ children }) => <div className="scroll"><table>{children}</table></div>,
          img: ({ src, alt }) => ((p) => (p ? <img src={p.map(encodeURIComponent).join("/")} alt={alt || ""} /> : null))(typeof src === "string" ? own(src) : null),
          a: ({ href = "", children }) => {
            const path = own(href);
            if (!path) return <a href={href}>{children}</a>;
            const part = path[0] === "components" && d.components.some((c) => c.name === path[1]) ? path[1] : href.startsWith("#") ? "" : null;
            return part ? <a href={`#${part}`}>{children}</a> : <>{children}</>;
          },
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

/* ---------- its values ---------- */

const short = (t: DesignToken) => words(t.path.slice(t.path.length > 1 ? 1 : 0).filter((k) => k !== "$root").join(" ")) || t.name;
const Name = ({ t, of = short(t) }: { t: DesignToken; of?: string }) => (
  <span className={t.old ? "nm is-old" : "nm"} title={t.about || undefined}>
    {of}
  </span>
);
function Colors({ list, is }: { list: DesignToken[]; is: (t: DesignToken) => string }) {
  const groups = grouped(list, (t) => words(t.path.slice(1, -1).join(" ")));
  return groups.map(([name, tokens]) => (
    <div key={name}>
      {name && groups.length > 1 ? <h3 className="sub">{name}</h3> : null}
      <ul className="colors">
        {tokens.map((t) => (
          <li key={t.id}>
            <i style={{ background: is(t) }} />
            <Name t={t} of={groups.length > 1 && name ? words(t.path.at(-1) === "$root" ? name : t.path.at(-1)!) : undefined} />
            <code>{is(t)}</code>
          </li>
        ))}
      </ul>
    </div>
  ));
}
function Styles({ list, theme, at }: { list: DesignToken[]; theme: string; at: number }) {
  return (
    <ul className="styles">
      {list.map((t) => {
        const says = (k: string) => new RegExp(`(?:^|; )${k}: ([^;]+)`).exec(t.is[at] || "")?.[1] || "";
        return (
          <li key={t.id}>
            <Sample theme={theme} name={t.name.replace(/\\/g, "")}>{t.sample || short(t)}</Sample>
            <div className="row">
              <Name t={t} />
              <code>{[says("font-family").split(",")[0].replace(/"/g, ""), says("font-weight"), `${says("font-size")} / ${Number(Number(says("line-height")).toFixed(2)) || says("line-height")}`].filter(Boolean).join(" · ")}</code>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
const Sizes = ({ list, is }: { list: DesignToken[]; is: (t: DesignToken) => string }) => (
  <ul className="sizes">
    {list.map((t) => (
      <li key={t.id}>
        <Name t={t} />
        <code>{is(t)}</code>
        <i style={{ width: is(t) }} />
      </li>
    ))}
  </ul>
);
const Shapes = ({ corners, shadows, ground, is }: { corners: DesignToken[]; shadows: DesignToken[]; ground: string; is: (t: DesignToken) => string }) => (
  <ul className="shapes">
    {corners.map((t) => (
      <li key={t.id}>
        <i className="corner" style={{ borderTopLeftRadius: is(t) }} />
        <Name t={t} />
        <code>{is(t)}</code>
      </li>
    ))}
    {shadows.map((t) => (
      <li key={t.id}>
        <i className="lift" style={{ background: ground }}>
          <b style={{ background: `color-mix(in srgb, ${ground} 86%, #fff)`, boxShadow: is(t) }} />
        </i>
        <Name t={t} />
      </li>
    ))}
  </ul>
);
const Rest = ({ list, is }: { list: DesignToken[]; is: (t: DesignToken) => string }) => (
  <ul className="rest">
    {list.map((t) => (
      <li key={t.id}>
        <Name t={t} of={words(t.path.filter((k) => k !== "$root").join(" "))} />
        {t.type === "gradient" ? <i style={{ background: `linear-gradient(90deg, ${is(t)})` }} /> : null}
        <code style={t.type === "fontFamily" ? { fontFamily: is(t) } : undefined}>{is(t)}</code>
      </li>
    ))}
  </ul>
);

/* ---------- its pictures ---------- */

const PICTURE = /\.(svg|png|jpe?g|gif|webp|avif|ico)$/i;
const TILE: Record<string, number> = { xs: 72, s: 112, m: 160, l: 240, xl: 340 };
// One light enough to be lost on a light ground has a dark one.
function light(img: HTMLImageElement): boolean {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  try {
    g.drawImage(img, 0, 0, 32, 32);
    const px = g.getImageData(0, 0, 32, 32).data;
    let [on, sum] = [0, 0];
    for (let i = 0; i < px.length; i += 4) (on += px[i + 3] / 255), (sum += ((0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255) * (px[i + 3] / 255));
    return on > 0 && on < 32 * 32 * 0.95 && sum / on > 0.75;
  } catch {
    return false;
  }
}
function Picture({ path, name }: { path: string; name: string }) {
  const [dark, setDark] = useState(false);
  return (
    <figure>
      <div className={dark ? "pic is-dark" : "pic"}>
        <img loading="lazy" crossOrigin="anonymous" src={path.split("/").map(encodeURIComponent).join("/")} alt={name} onLoad={(e) => setDark(light(e.currentTarget))} />
      </div>
      <figcaption>{name}</figcaption>
    </figure>
  );
}
const Pictures = ({ g }: { g: DesignAsset }) => (
  <div>
    <h3>{words(g.name)}</h3>
    {g.readme ? <Prose text={g.readme.replace(/^\s*#[^\n]*\n+/, "")} at={`assets/${g.id}/`} /> : null}
    <div className="pics" style={{ ["--tile" as string]: `${TILE[g.tile] || TILE.m}px` }}>
      {g.files.map((f) => (PICTURE.test(f.path) ? <Picture key={f.path} {...f} /> : <figure key={f.path}><div className="pic"><code>{f.name.split(".").at(-1)}</code></div><figcaption>{f.name}</figcaption></figure>))}
    </div>
  </div>
);

/* ---------- the page ---------- */

interface Section {
  id: string;
  name: string;
  body: ReactNode;
  // The components in it, which the list beside the page names too.
  parts?: string[];
}
const round = (t: DesignToken) => /radius|radii|rounded|corner/i.test(t.id);
function App() {
  const [host, setHost] = useState(hostTheme);
  const [picked, pick] = useState("");
  useEffect(() => {
    const seen = new MutationObserver(() => setHost(hostTheme()));
    seen.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    return () => seen.disconnect();
  }, []);
  const theme = chosen(d.themes, picked, host);
  const at = Math.max(0, d.themes.indexOf(theme));
  const value = useMemo(() => valuesIn(theme), [theme]);
  const is = (t: DesignToken) => value(t.name) || t.is[at] || "";
  const ground = groundOf(d.tokens, is, theme);
  const of = (type: string) => d.tokens.filter((t) => t.type === type);
  const lengths = of("dimension");
  const known = ["color", "typography", "dimension", "shadow"];
  const cover = d.components.find((c) => /^cover$/i.test(c.name) && c.preview);
  const parts = grouped(d.components.filter((c) => c !== cover), (c) => c.group);
  const sections: Section[] = [
    { id: "part-color", name: "Color", body: of("color").length ? <Colors list={of("color")} is={is} /> : null },
    { id: "part-type", name: "Type", body: of("typography").length ? <Styles list={of("typography")} theme={theme} at={at} /> : null },
    ...grouped(lengths.filter((t) => !round(t)), (t) => t.path[0]).map(([g, list]) => ({ id: `part-${g}`, name: words(g), body: <Sizes list={list} is={is} /> })),
    { id: "part-shape", name: of("shadow").length ? (lengths.some(round) ? "Radius and shadow" : "Shadow") : "Radius", body: lengths.some(round) || of("shadow").length ? <Shapes corners={lengths.filter(round)} shadows={of("shadow")} ground={ground} is={is} /> : null },
    { id: "part-other", name: "Other values", body: d.tokens.some((t) => !known.includes(t.type)) ? <Rest list={d.tokens.filter((t) => !known.includes(t.type))} is={is} /> : null },
    ...parts.map(([g, list], i) => ({ id: `part-components${i || ""}`, name: g ? words(g) : "Components", parts: list.map((c) => c.name), body: <div className="parts">{list.map((c) => <Part key={c.name} part={c} theme={theme} ground={ground} />)}</div> })),
    { id: "part-pictures", name: "Pictures", body: d.assets.length ? d.assets.map((g) => <Pictures key={g.id} g={g} />) : null },
    { id: "part-guide", name: "Guide", body: d.readme || d.sections.length ? [d.readme, ...d.sections.map((s) => s.text)].filter(Boolean).map((text, i) => <Prose key={i} text={text} />) : null },
  ].filter((s) => s.body);
  // Where its #name is, once it's drawn.
  useEffect(() => {
    const go = (name: string) => document.getElementById(name)?.scrollIntoView();
    const named = () => go(decodeURIComponent(location.hash.slice(1)));
    named();
    const on = (e: MessageEvent) => void (e.source === parent && e.data?.relic === 1 && e.data.type === "go" && go(String(e.data.at || "")));
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, []);
  return (
    <>
      <div id="top">
        <nav aria-label="Sections">
          {sections.map((s) => (
            <div key={s.id}>
              <a href={`#${s.id}`}>{s.name}</a>
              {s.parts?.map((c) => <a key={c} className="in" href={`#${c}`}>{words(c)}</a>)}
            </div>
          ))}
        </nav>
        {d.themes.length > 1 ? (
          <div className="themes" role="group" aria-label="Theme">
            {d.themes.map((t) => (
              <button key={t} type="button" aria-pressed={t === theme} onClick={() => pick(t)}>
                {words(t)}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <main>
        <h1>{d.title}</h1>
        {d.wrong.length ? (
          <details className="wrong">
            <summary>{d.wrong.length === 1 ? "1 problem" : `${d.wrong.length} problems`}</summary>
            <ul>{d.wrong.slice(0, 50).map((w) => <li key={w}>{w}</li>)}</ul>
          </details>
        ) : null}
        {cover ? <div id={cover.name} className="cover"><Preview part={cover} theme={theme} ground={ground} /></div> : null}
        {sections.map((s) => (
          <section key={s.id} id={s.id}>
            <h2>{s.name}</h2>
            {s.body}
          </section>
        ))}
      </main>
    </>
  );
}
const app = document.createElement("div");
app.id = "app";
document.body.append(app);
createRoot(app).render(<App />);
document.documentElement.classList.add("is-design");
// How many previews there are to wait for, for a look (plugin/cli/artifact-look.ts).
document.documentElement.dataset.design = String(d.components.filter((c) => c.preview).length);
