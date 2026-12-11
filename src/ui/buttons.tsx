import Link from "next/link";
import { useId, type ComponentProps, type ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary";

function classFor(variant: ButtonVariant) {
  return variant === "primary" ? "we-btn-primary" : "we-btn";
}

/** A button in one of the two styles: primary (the one main action on a screen) or secondary. */
export function Button({
  variant = "secondary",
  type = "button",
  className,
  ...rest
}: { variant?: ButtonVariant } & ComponentProps<"button">) {
  return <button type={type} className={className ? `${classFor(variant)} ${className}` : classFor(variant)} {...rest} />;
}

/** The same two styles on a link, for actions that go to another page. */
export function LinkButton({ href, variant = "secondary", children }: { href: string; variant?: ButtonVariant; children: ReactNode }) {
  return (
    <Link href={href} className={classFor(variant)}>
      {children}
    </Link>
  );
}

/**
 * A button that cannot be used right now. It says why in plain text underneath, and the button points at that text
 * (aria-describedby), so a screen reader reads the reason with the button.
 *
 * It is aria-disabled, never the disabled attribute: it stays reachable by keyboard so the person can find it and hear
 * why. It has no click action, so activating it does nothing.
 */
export function BlockedButton({
  variant = "primary",
  type = "button",
  why,
  children,
}: {
  variant?: ButtonVariant;
  /** "submit" when it stands in for a form's submit button: the form must then ignore submits while it is blocked. */
  type?: "button" | "submit";
  why: ReactNode;
  children: ReactNode;
}) {
  const reasonId = useId();
  return (
    <div className="we-blocked">
      <button type={type} className={`${classFor(variant)} we-btn-disabled`} aria-disabled="true" aria-describedby={reasonId}>
        {children}
      </button>
      <p id={reasonId} className="we-small we-muted" style={{ margin: 0 }}>
        {why}
      </p>
    </div>
  );
}
