// What a doc's page opens over itself: the emoji to pick its icon from, and the box for the words that someone who can only
// comment suggests instead of those they selected. The menus in its words are the editor's own (DocEdit.tsx).
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../Icon.tsx";
import { NB_EMOJI, noteEmoji, noteSuggest } from "./editor.tsx";
import { getNote, setNote, useNote } from "./store.ts";

// Enter suggests them, Esc (or going elsewhere) leaves it.
export function NoteSuggest() {
  const suggest = useNote((s) => s.suggest);
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !suggest) return;
    const { left, top, width } = suggest.rect;
    const w = el.offsetWidth;
    el.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, left + width / 2 - w / 2))}px`;
    el.style.top = `${Math.max(66, top - el.offsetHeight - 8)}px`;
  }, [suggest]);
  if (!suggest) return null;
  return createPortal(
    <div className="nb-tb" role="toolbar" ref={ref}>
      <input
        ref={input}
        type="text"
        defaultValue={suggest.find}
        aria-label="What it should say instead"
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === "Escape" || e.key === "Enter") e.preventDefault();
          if (e.key === "Escape") void noteSuggest(null);
          if (e.key === "Enter") void noteSuggest(e.currentTarget.value);
        }}
        onBlur={() => setTimeout(() => getNote().suggest && void noteSuggest(null), 150)}
      />
      <button type="button" onClick={() => void noteSuggest(input.current!.value)}>
        Suggest
      </button>
      <button type="button" aria-label="Cancel" title="Cancel" onClick={() => void noteSuggest(null)}>
        <Icon name="x" />
      </button>
    </div>,
    document.body,
  );
}

export function NoteEmoji() {
  const open = useNote((s) => s.emojis);
  const ref = useRef<HTMLDivElement>(null);
  const rect = open?.rect;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !rect) return;
    const h = el.offsetHeight;
    el.style.left = `${Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, rect.left))}px`;
    el.style.top = `${rect.bottom + 6 + h < innerHeight ? rect.bottom + 6 : Math.max(8, rect.top - h - 6)}px`;
  }, [rect]);
  // A click anywhere else closes it; the arrows go through it, Enter or Tab picks, Esc closes, before the page gets them.
  useEffect(() => {
    if (!rect) return;
    const click = (e: MouseEvent) => void ((e.target as Element).closest?.(".nb-pop") || noteEmoji(null));
    const key = (e: KeyboardEvent) => {
      const now = getNote().emojis;
      if (!now || e.isComposing) return;
      const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 6, ArrowUp: -6 }[e.key];
      const n = NB_EMOJI.length;
      if (by) setNote({ emojis: { ...now, at: (now.at + by + n) % n } });
      else if (e.key === "Enter" || e.key === "Tab") noteEmoji(NB_EMOJI[now.at]);
      else if (e.key === "Escape") noteEmoji(null);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [rect]);
  if (!open) return null;
  return createPortal(
    <div className="nb-pop is-emoji" role="listbox" aria-label="Emoji" ref={ref}>
      <div className="mp-rows">
        {NB_EMOJI.map((e, i) => (
          <button key={e} className={`nb-em${i === open.at ? " is-on" : ""}`} type="button" role="option" aria-selected={i === open.at} onClick={() => noteEmoji(e)}>
            {e}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
