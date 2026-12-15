import { useId, type ReactNode } from "react";
import { CheckIcon, MailIcon, SpinnerIcon, WarningIcon } from "./icons";

/**
 * A big number with its name, such as how many players there are. Read out together, as one group. `marked` outlines
 * the number that is the trouble; say what is wrong in words as well.
 */
export function Stat({ label, value, marked }: { label: string; value: number; marked?: boolean }) {
  const labelId = useId();
  return (
    <div className={marked ? "we-stat we-stat-marked" : "we-stat"} role="group" aria-labelledby={labelId}>
      <span id={labelId} className="we-muted" style={{ fontSize: 14 }}>
        {label}
      </span>
      <span className="we-stat-num">{value}</span>
    </div>
  );
}

/** Good news about the state of things. The icon and the words carry it, never the colour alone. */
export function OkBanner({ children }: { children: ReactNode }) {
  return (
    <div className="we-banner we-banner-ok" role="status" style={{ alignItems: "center" }}>
      <CheckIcon />
      <span>{children}</span>
    </div>
  );
}

/** Good news that something was sent: an envelope icon and the words. */
export function SentBanner({ children }: { children: ReactNode }) {
  return (
    <div className="we-banner we-banner-ok" role="status">
      <MailIcon />
      <span>{children}</span>
    </div>
  );
}

/**
 * Something went wrong, said in plain words: a short title and what to do. It is an alert, so a screen reader reads it as
 * soon as it appears. Give it an `id` so the fields it is about can point at it (aria-describedby).
 */
export function WarnBanner({
  id,
  title,
  icon = <WarningIcon />,
  children,
}: {
  id?: string;
  title: string;
  /** A different picture for the trouble, such as a lock when something is paused. */
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div id={id} className="we-banner we-banner-warn" role="alert">
      {icon}
      <div className="we-banner-text">
        <strong>{title}</strong>
        <span>{children}</span>
      </div>
    </div>
  );
}

/** Work in progress, such as checking a link. A spinning icon and the words. */
export function Working({ children }: { children: ReactNode }) {
  return (
    <div className="we-card we-working" role="status">
      <SpinnerIcon />
      <span>{children}</span>
    </div>
  );
}
