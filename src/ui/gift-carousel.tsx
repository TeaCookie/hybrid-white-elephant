"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

/**
 * The sideways gifts carousel: native scrolling (touch, wheel and keyboard on the focused region), with the
 * native bar hidden and a slim custom one drawn underneath at the width of the app's column. The custom bar
 * is decoration mirroring the real scroll position; the region itself stays the operable scroller.
 */
export function GiftCarousel({ children }: { children: ReactNode }) {
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef<{ startX: number; startScroll: number } | null>(null);
  const [thumb, setThumb] = useState({ left: 0, width: 100 });

  const measure = useCallback(() => {
    const el = track.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 0) {
      setThumb({ left: 0, width: 100 });
      return;
    }
    // The bar is only as long as the column, which may be narrower than the viewport the carousel spans:
    // scale the visible fraction up by viewport/bar so the thumb's share of its shorter track stays honest.
    const barWidth = el.parentElement?.clientWidth ?? el.clientWidth;
    const column = Math.min(560, barWidth);
    const width = Math.min(100, Math.max(8, (el.clientWidth / el.scrollWidth) * (el.clientWidth / column) * 100));
    const left = (el.scrollLeft / maxScroll) * (100 - width);
    setThumb({ left, width });
  }, []);

  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);

  // Dragging the thumb scrolls the track by the same fraction of the scroll range as the thumb travels
  // along its (shorter, column-width) bar. Snap is lifted while dragging so the thumb follows the pointer
  // instead of stepping card to card, and restored on release so the carousel settles onto a card.
  function onThumbDown(event: React.PointerEvent<HTMLDivElement>) {
    const el = track.current;
    if (!el) return;
    event.preventDefault();
    el.style.scrollSnapType = "none";
    dragging.current = { startX: event.clientX, startScroll: el.scrollLeft };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onThumbMove(event: React.PointerEvent<HTMLDivElement>) {
    const el = track.current;
    const drag = dragging.current;
    if (!el || !drag) return;
    const bar = event.currentTarget.parentElement;
    const travel = bar ? bar.clientWidth - event.currentTarget.clientWidth : 0;
    if (travel <= 0) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    el.scrollLeft = drag.startScroll + ((event.clientX - drag.startX) / travel) * maxScroll;
  }

  function endThumbDrag() {
    const el = track.current;
    if (el) el.style.scrollSnapType = "";
    dragging.current = null;
  }

  return (
    <div className="we-gift-carousel-wrap">
      <div
        ref={track}
        role="region"
        aria-label="Gifts"
        tabIndex={0}
        className="we-gift-carousel"
        onScroll={measure}
      >
        {children}
      </div>
      <div className="we-gift-scrollbar" aria-hidden="true">
        <div
          className="we-gift-scrollbar-thumb"
          style={{ left: `${thumb.left}%`, width: `${thumb.width}%` }}
          onPointerDown={onThumbDown}
          onPointerMove={onThumbMove}
          onPointerUp={endThumbDrag}
          onPointerCancel={endThumbDrag}
        />
      </div>
    </div>
  );
}
