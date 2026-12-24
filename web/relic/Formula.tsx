import { useEffect, useState } from "react";
import { texHtml } from "../components/visual/Tex.tsx";

// A formula in the Open Relics reader. KaTeX emits MathML with trust disabled.
export function Formula({ source, inline }: { source: string; inline: boolean }) {
  const [math, setMath] = useState("");
  useEffect(() => {
    let live = true;
    void texHtml(source, !inline).then(({ html }) => live && setMath(html || ""));
    return () => { live = false; };
  }, [source, inline]);
  const Tag = inline ? "span" : "div";
  return math ? <Tag dangerouslySetInnerHTML={{ __html: math }} /> : <Tag><code>{source}</code></Tag>;
}
