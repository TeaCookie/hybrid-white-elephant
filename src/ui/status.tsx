import { useId, type ReactNode } from "react";
import { CheckIcon, WarningIcon } from "./icons";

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

/** A message about the state of things. The icon and the words carry it, never the colour alone. */
export function Banner({ tone, children }: { tone: "ok" | "warn"; children: ReactNode }) {
  return (
    <div className={`we-banner we-banner-${tone}`} style={{ alignItems: "center" }}>
      {tone === "ok" ? <CheckIcon /> : <WarningIcon />}
      <span>{children}</span>
    </div>
  );
}
