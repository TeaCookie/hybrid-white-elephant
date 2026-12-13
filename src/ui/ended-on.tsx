"use client";

import { useSyncExternalStore } from "react";

const format = (iso: string, timeZone?: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone }).format(new Date(iso));

const noSubscription = () => () => {};

/**
 * The day a game ended, where the reader is. The server cannot know that day (the purge deletes the game's timezone
 * with its Rules), so it renders the UTC one and the browser corrects it once it has taken over.
 */
export function EndedOn({ at }: { at: string }) {
  const day = useSyncExternalStore(noSubscription, () => format(at), () => format(at, "UTC"));
  return (
    <span className="we-small we-muted">
      Ended <time dateTime={at}>{day}</time>
    </span>
  );
}
