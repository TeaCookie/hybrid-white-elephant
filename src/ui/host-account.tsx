"use client";

import { useEffect, useState } from "react";
import { Button } from "./buttons";
import { WarnBanner } from "./status";

/** Where a host goes after logging out. The login screen reads `logged-out` and says so. */
export const LOGGED_OUT_PATH = "/login?logged-out";

/**
 * The signed-in host's line under the top bar, on every host screen: "Logged in as …" and a Log out button.
 * Give it the host's `email` when the page already knows it; otherwise it asks the server.
 */
export function HostAccount({ email: known }: { email?: string }) {
  const [email, setEmail] = useState(known ?? null);
  const [leaving, setLeaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (known) return;
    let live = true;
    fetch("/api/account", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((host: { email?: string } | null) => {
        if (live && host?.email) setEmail(host.email);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [known]);

  async function logOut() {
    if (leaving) return;
    setLeaving(true);
    setFailed(false);
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error(`logout answered ${response.status}`);
      // A full page load, so nothing the host could see stays on screen or in the router's cache.
      window.location.assign(LOGGED_OUT_PATH);
    } catch {
      setFailed(true);
      setLeaving(false);
    }
  }

  return (
    <>
      <div className="we-account">
        <span className="we-small we-muted we-account-who">{email ? `Logged in as ${email}` : null}</span>
        <Button className="we-account-out" onClick={logOut} aria-disabled={leaving}>
          {leaving ? "Logging out…" : "Log out"}
        </Button>
      </div>
      {failed ? (
        <WarnBanner title="You're still logged in">
          We couldn't reach the server to log you out. Check your connection and try again.
        </WarnBanner>
      ) : null}
    </>
  );
}
