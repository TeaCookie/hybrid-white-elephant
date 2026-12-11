import type { ReactNode, Ref } from "react";

/**
 * The ribbon-wrapped present at the top of a screen: the design's one memorable thing, used at most once per screen.
 * It holds the page's only <h1>. `headingRef` lets a screen move focus to the heading when its content changes.
 */
export function Present({
  eyebrow,
  title,
  children,
  headingRef,
}: {
  eyebrow: string;
  title: string;
  children?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <div className="we-present">
      <div className="we-ribbon-v" />
      <svg className="we-bow" width="104" height="60" viewBox="0 0 104 60" fill="none" aria-hidden="true">
        <path className="w" d="M47 36L30 58L42 55L50 40Z" />
        <path className="w" d="M57 36L74 58L62 55L54 40Z" />
        <path className="w" d="M48 30C40 6 10 0 6 18C3 34 34 40 48 32Z" />
        <path className="w" d="M56 30C64 6 94 0 98 18C101 34 70 40 56 32Z" />
        <path className="i" d="M48 30C38 14 20 10 16 20C14 28 32 33 48 31Z" />
        <path className="i" d="M56 30C66 14 84 10 88 20C90 28 72 33 56 31Z" />
        <rect className="w" x="44" y="23" width="16" height="15" rx="5" />
      </svg>
      <div className="we-present-body">
        <span className="we-present-eyebrow">{eyebrow}</span>
        <h1 ref={headingRef} tabIndex={-1} className="we-display we-present-title">
          {title}
        </h1>
        {children ? <p className="we-present-line">{children}</p> : null}
      </div>
    </div>
  );
}
