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
export function SetRow({ name, sub, note, end, open, mono = false, wide = false, children }: { name: ReactNode; sub?: ReactNode; note?: ReactNode; end?: ReactNode; open?: () => void; mono?: boolean; wide?: boolean; children?: ReactNode }) {
  return (
    <li className={wide ? "is-wide" : undefined}>
      <div className="set-line">
        <span className="set-what">
          <span className={mono ? "set-name mono" : "set-name"}>
            {open ? (
              <button type="button" aria-haspopup="dialog" onClick={open}>
                {name}
              </button>
            ) : (
              name
            )}
          </span>
          {sub ? <span className="set-sub">{sub}</span> : null}
          {note ? <small>{note}</small> : null}
        </span>
        <span className="set-end">
          {end}
          {open ? <Icon name="next" /> : null}
        </span>
      </div>
      {children}
    </li>
  );
}

// A switch as a row: pressing the name flips it too.
export function SetSwitch({ name, on, disabled = false, change }: { name: string; on: boolean; disabled?: boolean; change: (on: boolean) => void }) {
  return (
    <li>
      <label className="switch switch--flush set-line">
        <span className="set-what">
          <span className="set-name">{name}</span>
        </span>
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
