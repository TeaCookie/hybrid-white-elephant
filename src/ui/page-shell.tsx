import type { ReactNode } from "react";

/** The role the person is acting as on a screen, or "View only". Shown in the top bar. */
export function RoleChip({ children, view = false }: { children: ReactNode; view?: boolean }) {
  return <span className={view ? "we-role we-role-view" : "we-role"}>{children}</span>;
}

/**
 * The frame every screen sits in: top bar (brand and an optional role chip), the main content, and an optional
 * foot (the theme picker goes there). One centred column at every width.
 */
export function PageShell({
  role,
  account,
  children,
  footer,
}: {
  role?: ReactNode;
  /** Under the top bar on a signed-in host's screens: who is logged in and the way to log out. */
  account?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="we-shell">
      <header className="we-stack" style={{ gap: 10 }}>
        <div className="we-bar">
          <p className="we-brand">White elephant</p>
          {role}
        </div>
        {account}
      </header>
      <main id="main" className="we-shell-main">{children}</main>
      {footer ? <footer className="we-shell-foot">{footer}</footer> : null}
    </div>
  );
}

/** A surface. Give it `labelledBy` (a heading's id) to make it a named region. */
export function Card({ children, className, labelledBy }: { children: ReactNode; className?: string; labelledBy?: string }) {
  return (
    <section className={className ? `we-card ${className}` : "we-card"} aria-labelledby={labelledBy}>
      {children}
    </section>
  );
}
