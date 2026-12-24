// What every card in Settings is made of: a title, with what adds to the card beside it, and plain rows. A row has a
// name at left and its state or its control at right. One that opens shows the rest of that thing, and what removes it,
// in a dialog of its own (SetDialog).
import type { ReactNode } from "react";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../Icon.tsx";

export function SetCard({ id, title, acts, children }: { id: string; title: string; acts?: ReactNode; children: ReactNode }) {
  return (
    <section className="card box set" id={`set-${id}`}>
      <h3>
        {title}
        {acts ? <span className="set-acts">{acts}</span> : null}
      </h3>
      {children}
    </section>
  );
}

// A quiet button beside a card's title: Add, Check now.
export function SetAct({ icon = "plus", children, ...rest }: { icon?: IconName; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className="set-act" type="button" {...rest}>
      <Icon name={icon} />
      {children}
    </button>
  );
}

export function SetRows({ children }: { children: ReactNode }) {
  return <ul className="set-rows">{children}</ul>;
}

// `sub`: a word or two beside the name (a version, a count). `note`: a line under it, for what someone would otherwise
// lose or be stuck on. `wide`: its control goes under its name on a phone. `children`: what goes under the whole row.
// `open` or `href`: what pressing the row does, said in full by `label` where the name alone doesn't ("Connect boat").
// `act`: a button of its own on a row that opens, in the arrow's place.
export function SetRow({ icon, name, sub, note, end, act, open, href, label, mono = false, wide = false, children }: { icon?: ReactNode; name: ReactNode; sub?: ReactNode; note?: ReactNode; end?: ReactNode; act?: ReactNode; open?: () => void; href?: string; label?: string; mono?: boolean; wide?: boolean; children?: ReactNode }) {
  return (
    <li className={wide ? "is-wide" : undefined}>
      <div className="set-line">
        {icon}
        <span className="set-what">
          <span className={mono ? "set-name mono" : "set-name"}>
            {open ? (
              <button type="button" aria-haspopup="dialog" aria-label={label} onClick={open}>
                {name}
              </button>
            ) : href ? (
              <a href={href} aria-label={label}>
                {name}
              </a>
            ) : (
              name
            )}
          </span>
          {sub ? <span className="set-sub">{sub}</span> : null}
          {note ? <small>{note}</small> : null}
        </span>
        <span className="set-end">
          {end}
          {act ? <span className="set-over">{act}</span> : open || href ? <Icon name="next" /> : null}
        </span>
      </div>
      {children}
    </li>
  );
}

// How a thing's doing, at the end of its row: plain, yellow where it waits for you (`sun`), or red where it can't (`bad`).
export interface RowState {
  text: string;
  tone?: "sun" | "bad";
}
export function StateText({ state }: { state: RowState }) {
  return state.tone ? <span className={`chip chip--${state.tone}`}>{state.text}</span> : <>{state.text}</>;
}

// What waits for you, over the rows it's about, in yellow: each with what fixes it at its end.
export function SetNeeds({ children }: { children: ReactNode }) {
  return <ul className="set-rows set-needs">{children}</ul>;
}

// A switch as a row: pressing the name flips it too. `sub`: what on does, where the name doesn't say ("Replace").
export function SetSwitch({ name, sub, on, disabled = false, mono = false, change }: { name: string; sub?: string; on: boolean; disabled?: boolean; mono?: boolean; change: (on: boolean) => void }) {
  return (
    <li>
      <label className="switch switch--flush set-line">
        <span className="set-what">
          <span className={mono ? "set-name mono" : "set-name"}>{name}</span>
        </span>
        {sub ? <span className="set-end">{sub}</span> : null}
        <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => change(e.target.checked)} />
        <span className="track" aria-hidden="true" />
      </label>
    </li>
  );
}

// One thing's own panel: what's known of it as rows, and its buttons at the bottom.
export function SetDialog({ title, open, onClose, acts, children }: { title: string; open: boolean; onClose: () => void; acts?: ReactNode; children: ReactNode }) {
  return (
    <Dialog open={open} onClose={onClose} label={title} className="viewer modal modal--set">
      <header className="viewer-h">
        <span className="viewer-t">
          <b>{title}</b>
        </span>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
          <Icon name="x" />
        </button>
      </header>
      <div className="modal-body">{children}</div>
      {acts ? <footer className="modal-f">{acts}</footer> : null}
    </Dialog>
  );
}
