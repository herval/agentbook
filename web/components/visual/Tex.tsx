// A formula, drawn from its TeX: a doc's, in a line or on its own, and a ```math block in any markdown here. KaTeX loads
// once the first one shows (lib/tex.ts). One that can't be read shows its TeX, with what's wrong.
import { useEffect, useState } from "react";

type Drawn = { html?: string; error?: string };
// By its path, so esbuild leaves it out of app.js (as Mermaid is).
const TEX_JS = "/tex/tex.js";
let loading: Promise<{ draw: (tex: string, display: boolean) => Drawn }> | null = null;
const load = () => {
  loading ||= (import(TEX_JS) as NonNullable<typeof loading>).catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
};
export const texHtml = (tex: string, display: boolean): Promise<Drawn> => load().then((k) => k.draw(tex, display), () => ({ error: "It couldn't be drawn: agentbook can't be reached." }));

export function Tex({ src }: { src: string }) {
  const [out, setOut] = useState<Drawn | null>(null);
  useEffect(() => {
    let live = true;
    void texHtml(src, true).then((d) => live && setOut(d));
    return () => void (live = false);
  }, [src]);
  if (out?.error)
    return (
      <div className="vz-tex vz-tex--err">
        <p>{out.error}</p>
        <pre>
          <code>{src}</code>
        </pre>
      </div>
    );
  // KaTeX's own HTML, from TeX it read as data.
  return <div className="vz-tex" dangerouslySetInnerHTML={out?.html ? { __html: out.html } : undefined} />;
}
