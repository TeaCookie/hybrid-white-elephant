"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { resizePhoto, usableAsIs } from "@/client/photo-resize";

type Gift = {
  number: number;
  label: string;
  altText: string;
  photoUrl: string;
  /** Only the host is sent this. */
  broughtBy?: { id: string; displayName: string | null };
};
/** A person in the game. The server never offers anyone without a name, so there is no unnamed fallback to show. */
type Person = { id: string; displayName: string; host?: boolean };
type View = "loading" | "staff" | "player" | "signed-out" | "missing";

/** Signed photo links last 15 minutes, so the list is fetched again well before they lapse. */
const REFRESH_MS = 10 * 60 * 1000;

const ERRORS: Record<string, string> = {
  "unsupported-photo-type": "That file is not a photo this app can use. Try taking the picture again.",
  "photo-too-large": "That photo is too large.",
  "photo-required": "Choose a photo first.",
  "unknown-member": "Choose which person brought this gift. Anyone who has not joined and chosen a name cannot be chosen.",
  "alt-text-too-long": "Describe the gift in 500 characters or fewer.",
};

export function GiftsClient({ gameId }: { gameId: string }) {
  const [view, setView] = useState<View>("loading");
  const [gifts, setGifts] = useState<Gift[]>([]);
  const [players, setPlayers] = useState<Person[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [formKey, setFormKey] = useState(0);

  const load = useCallback(async () => {
    const staff = await fetch(`/api/games/${gameId}/gifts`);
    if (staff.ok) {
      const body = await staff.json();
      setGifts(body.gifts);
      setPlayers(body.players);
      return setView("staff");
    }
    if (staff.status === 403) {
      const mine = await fetch("/api/me/gifts");
      if (mine.ok) {
        setGifts((await mine.json()).gifts);
        return setView("player");
      }
    }
    setView(staff.status === 401 ? "signed-out" : "missing");
  }, [gameId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  async function onRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const data = new FormData(event.currentTarget);
    const file = data.get("photo");
    if (!(file instanceof File) || file.size === 0) return setError(ERRORS["photo-required"]!);
    setBusy(true);
    try {
      const form = new FormData();
      // If this browser cannot decode the photo to shrink it, a JPEG or WebP that is already small goes up as it is.
      const photo = await resizePhoto(file).catch((error: unknown) => {
        if (usableAsIs(file)) return file;
        throw error;
      });
      form.set("photo", photo, "gift.jpg");
      form.set("broughtBy", String(data.get("broughtBy") ?? ""));
      form.set("altText", String(data.get("altText") ?? ""));
      const response = await fetch(`/api/games/${gameId}/gifts`, { method: "POST", body: form });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        return setError(ERRORS[body.error] ?? "Something went wrong. Try again.");
      }
      setFormKey((k) => k + 1);
      await load();
    } catch {
      setError("That photo could not be read. Try taking the picture again.");
    } finally {
      setBusy(false);
    }
  }

  async function onSaveAlt(gift: Gift, altText: string) {
    setError("");
    const response = await fetch(`/api/games/${gameId}/gifts/${gift.number}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ altText }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      // Saving the text it already has is not a problem worth showing.
      if (body.error !== "no-changes") setError(ERRORS[body.error] ?? "Something went wrong. Try again.");
      return;
    }
    await load();
  }

  if (view === "loading") return <p>Loading…</p>;
  if (view === "signed-out") return <p>Please sign in first: open your personal link, or sign in as the host.</p>;
  if (view === "missing") return <p>We could not find that game.</p>;

  const staff = view === "staff";
  return (
    <>
      {staff && (
        <form key={formKey} onSubmit={onRegister} style={{ display: "grid", gap: "0.75rem", marginBottom: "2rem" }}>
          <h2 style={{ margin: 0 }}>Register a gift</h2>
          <label>
            Photo of the wrapped gift
            <input name="photo" type="file" accept="image/*" capture="environment" required style={{ display: "block", width: "100%" }} />
          </label>
          <label>
            Brought by (players will not see this)
            <select name="broughtBy" required defaultValue="" style={{ display: "block", width: "100%", padding: "0.5rem" }}>
              <option value="" disabled>
                Choose a player
              </option>
              {players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.host ? `${p.displayName} (host)` : p.displayName}
                </option>
              ))}
            </select>
          </label>
          <label>
            Describe the gift for anyone who cannot see the photo (optional)
            <input name="altText" maxLength={500} style={{ display: "block", width: "100%", padding: "0.5rem" }} />
          </label>
          <button type="submit" disabled={busy} style={{ padding: "0.75rem" }}>
            {busy ? "Uploading…" : "Add gift"}
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {gifts.length === 0 ? (
        <p>No gifts have been registered yet.</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: "1.5rem" }}>
          {gifts.map((gift) => (
            <li key={gift.number}>
              <h2 style={{ margin: "0 0 0.5rem" }}>{gift.label}</h2>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={gift.photoUrl} alt={gift.altText || gift.label} style={{ maxWidth: "100%", borderRadius: "0.5rem" }} />
              {gift.broughtBy && <p>Brought by {gift.broughtBy.displayName ?? "a player who has left"}</p>}
              {staff ? (
                <AltTextForm gift={gift} onSave={onSaveAlt} />
              ) : (
                gift.altText && <p>{gift.altText}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function AltTextForm({ gift, onSave }: { gift: Gift; onSave: (gift: Gift, altText: string) => Promise<void> }) {
  const [text, setText] = useState(gift.altText);
  useEffect(() => setText(gift.altText), [gift.altText]);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void onSave(gift, text);
      }}
      style={{ display: "flex", gap: "0.5rem" }}
    >
      <input
        aria-label={`Description of ${gift.label}`}
        value={text}
        maxLength={500}
        onChange={(event) => setText(event.target.value)}
        style={{ flex: 1, padding: "0.5rem" }}
      />
      <button type="submit" disabled={text.trim() === gift.altText}>
        Save
      </button>
    </form>
  );
}
