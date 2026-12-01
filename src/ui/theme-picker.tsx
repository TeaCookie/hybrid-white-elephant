"use client";

import { useSyncExternalStore } from "react";
import {
  CHOICE_STORAGE_KEY,
  DEFAULT_THEME,
  ROLL_STORAGE_KEY,
  THEMES,
  THEME_CHANGED_EVENT,
  THEME_CHOICES,
  type Theme,
  type ThemeChoice,
} from "./theme";

function subscribe(onChange: () => void) {
  window.addEventListener(THEME_CHANGED_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(THEME_CHANGED_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** What is selected, as the head script left it on <html>. Until the browser has hydrated, the server's answer is "random". */
function currentChoice(): ThemeChoice {
  const value = document.documentElement.getAttribute("data-theme-choice");
  return value === "cranberry" || value === "frost" || value === "gingerbread" ? value : "random";
}

function applyChoice(choice: ThemeChoice) {
  let shown: Theme;
  if (choice === "random") {
    shown = THEMES[Math.floor(Math.random() * THEMES.length)] ?? DEFAULT_THEME;
    try {
      sessionStorage.setItem(ROLL_STORAGE_KEY, shown);
    } catch {
      // Private browsing can refuse storage. The theme still changes for this visit.
    }
  } else {
    shown = choice;
  }
  try {
    localStorage.setItem(CHOICE_STORAGE_KEY, choice);
  } catch {
    // Same: the choice just is not remembered.
  }
  document.documentElement.setAttribute("data-theme", shown);
  document.documentElement.setAttribute("data-theme-choice", choice);
  window.dispatchEvent(new Event(THEME_CHANGED_EVENT));
}

/** Cranberry, Frost, Gingerbread and Surprise me, as a labelled radio group. The choice is remembered on this device. */
export function ThemePicker() {
  const choice = useSyncExternalStore(subscribe, currentChoice, () => "random" as ThemeChoice);

  return (
    <fieldset className="we-fieldset" role="radiogroup">
      <legend className="we-title" style={{ fontSize: 18, padding: 0, marginBottom: 6 }}>
        Colour theme
      </legend>
      <p className="we-small we-muted" style={{ margin: "0 0 4px" }}>
        Applies to this device only. Surprise me picks a new theme each time you open the app.
      </p>
      <div className="we-opts">
        {THEME_CHOICES.map((option) => (
          <label key={option.id} className={choice === option.id ? "we-opt we-opt-on" : "we-opt"}>
            <input type="radio" name="theme" value={option.id} checked={choice === option.id} onChange={() => applyChoice(option.id)} />
            <span className="we-sw" style={{ background: option.swatch }} aria-hidden="true" />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
