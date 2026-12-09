import { useId, type ReactNode } from "react";
import { CheckIcon } from "./icons";

/** A big number with its name, such as how many players there are. Read out together, as one group. */
export function Stat({ label, value }: { label: string; value: number }) {
  const labelId = useId();
  return (
    <div className="we-stat" role="group" aria-labelledby={labelId}>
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
