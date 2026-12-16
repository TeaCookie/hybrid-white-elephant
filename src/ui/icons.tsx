import type { ReactNode } from "react";

/** Decorative line icons from the design canvas. The words beside them say what they mean. */
function Icon({ size = 16, stroke = 2.2, children }: { size?: number; stroke?: number; children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flex: "none" }}
    >
      {children}
    </svg>
  );
}

export const CheckIcon = () => (
  <Icon size={18} stroke={2.6}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Icon>
);

export const RefreshIcon = () => (
  <Icon>
    <path d="M21 12a9 9 0 1 1-3-6.7" />
    <path d="M21 3v6h-6" />
  </Icon>
);

export const LockIcon = () => (
  <Icon>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </Icon>
);

export const WarningIcon = () => (
  <Icon size={22} stroke={2.4}>
    <path d="M12 3l10 18H2L12 3z" />
    <path d="M12 10v5M12 18.2v.1" />
  </Icon>
);

export const GiftIcon = () => (
  <Icon>
    <rect x="3" y="8" width="18" height="13" rx="2" />
    <path d="M12 8v13M3 12.5h18" />
    <path d="M12 8c-3.5 0-5.5-1.8-4.5-3.8C8.3 2.6 11 4 12 8zM12 8c3.5 0 5.5-1.8 4.5-3.8C15.7 2.6 13 4 12 8z" />
  </Icon>
);

export const MailIcon = () => (
  <Icon size={22} stroke={2.4}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M3.5 6.5L12 13l8.5-6.5" />
  </Icon>
);

export const SpinnerIcon = () => (
  <span className="we-spin" aria-hidden="true">
    <Icon size={22} stroke={2.4}>
      <circle cx="12" cy="12" r="9" opacity="0.3" />
      <path d="M21 12a9 9 0 0 0-9-9" />
    </Icon>
  </span>
);
