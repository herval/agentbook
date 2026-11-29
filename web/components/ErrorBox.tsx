// A bordered error callout with a clear heading, detail text, and optional action buttons.
import type { ReactNode } from "react";
import { Icon } from "./Icon.tsx";

type IconName = Parameters<typeof Icon>[0]["name"];

export function ErrorBox({
  icon = "alert",
  title,
  text,
  actions,
  className,
}: {
  icon?: IconName;
  title: ReactNode;
  text?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={className ? `err-box ${className}` : "err-box"} role="alert">
      <div className="err-box-head">
        <Icon name={icon} />
        <span>
          <b>{title}</b>
          {text ? <small>{text}</small> : null}
        </span>
      </div>
      {actions ? <div className="err-box-acts">{actions}</div> : null}
    </div>
  );
}
