// A modal that's a form: its head (a mark, what it's for, Back when it's a step of another one, Close), what it asks,
// which scrolls, and its buttons, which stay in view at its foot. It goes in a Dialog with `modal--form` on it.
import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode, RefObject } from "react";
import { Icon } from "./Icon.tsx";

// What a step of a modal is given: how to close it, and how to go back when it isn't the first.
export interface ModalStep {
  onClose: () => void;
  onBack?: () => void;
}
export const MODAL_FORM = "viewer modal modal--add modal--form";
export const MODAL_SMALL = `${MODAL_FORM} modal--small`;

export function ModalHead({ mark, title, onBack, onClose }: ModalStep & { mark?: ReactNode; title: ReactNode }) {
  return (
    <header className="viewer-h">
      {onBack ? (
        <button className="icon-btn modal-back" type="button" aria-label="Back" title="Back" onClick={onBack}>
          <Icon name="back" />
        </button>
      ) : null}
      {mark}
      <b className="viewer-t">{title}</b>
      <button className="icon-btn" type="button" aria-label="Close" title="Close" onClick={onClose}>
        <Icon name="x" />
      </button>
    </header>
  );
}

// A part of what it asks: a line goes over each one but the first.
export function ModalSec({ hidden, children }: { hidden?: boolean; children: ReactNode }) {
  return (
    <section className="modal-sec" hidden={hidden}>
      <div className="stack">{children}</div>
    </section>
  );
}

// `note`: a few words beside the buttons (`acts`). `foot`: something else in their place (a code to enter on GitHub).
export function ModalForm({ onSubmit, formRef, note, acts, foot, children, ...head }: ModalStep & { mark?: ReactNode; title: ReactNode; onSubmit: (e: FormEvent<HTMLFormElement>) => void; formRef?: RefObject<HTMLFormElement | null>; note?: ReactNode; acts?: ReactNode; foot?: ReactNode; children: ReactNode }) {
  return (
    <>
      <ModalHead {...head} />
      <form className="modal-form" ref={formRef} onSubmit={onSubmit}>
        <div className="modal-body">{children}</div>
        {foot || (
          <footer className="modal-f">
            <span className="modal-note">{note}</span>
            {acts}
          </footer>
        )}
      </form>
    </>
  );
}

// A command to run in your terminal, whole, with a button that copies it.
export function Cmd({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };
  return (
    <pre className="cmd">
      <code>{text}</code>
      <button className="btn btn--sm" type="button" onClick={() => void copy()}>
        <Icon name={copied ? "check" : "copy"} />
        {copied ? "Copied" : "Copy"}
      </button>
    </pre>
  );
}

// The first box to type in has the cursor as the form opens, once its dialog is up (which puts it on Close). Not with
// a finger: the keyboard would cover what the form says.
export function useFocusFirst(on = true) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!on || matchMedia("(pointer: coarse)").matches) return;
    const id = requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('input:not([type="checkbox"], [type="hidden"], [type="search"]), textarea')?.focus());
    return () => cancelAnimationFrame(id);
  }, []);
  return ref;
}
