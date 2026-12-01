import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/fraunces/wght.css";
import "@fontsource-variable/instrument-sans/index.css";
import "./globals.css";
import { DEFAULT_THEME, themeInitScript } from "@/ui/theme";

export const metadata: Metadata = {
  title: "Hybrid White Elephant",
  description: "A white elephant gift exchange for teams who are never all in the office on the same day.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The server always renders the default theme. The script in <head> swaps in the stored or rolled theme in the
    // browser before first paint, which is why <html> opts out of the hydration attribute check.
    <html lang="en" data-theme={DEFAULT_THEME} data-theme-choice="random" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="we">{children}</body>
    </html>
  );
}
