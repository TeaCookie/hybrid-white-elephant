/**
 * Colour themes. The choice is per device and lives in the browser only.
 *
 * "random" is the "Surprise me" choice and the default until a player picks a theme. It rolls one of the
 * three themes when the app opens (once per browser session, so a visit does not change colour between pages).
 *
 * The roll and any stored choice are applied by a small script in <head> (see themeInitScript), before the page
 * is first painted, so there is no flash of another theme. The server always renders the default theme and the
 * script then swaps it in the browser only, so nothing the server sent can disagree with what the browser shows.
 */
export const THEMES = ["cranberry", "frost", "gingerbread"] as const;
export type Theme = (typeof THEMES)[number];
export type ThemeChoice = Theme | "random";

export const DEFAULT_THEME: Theme = "cranberry";
export const CHOICE_STORAGE_KEY = "we-theme";
export const ROLL_STORAGE_KEY = "we-theme-roll";
export const THEME_CHANGED_EVENT = "we-theme-changed";

export const THEME_CHOICES: { id: ThemeChoice; label: string; swatch: string }[] = [
  { id: "random", label: "Surprise me", swatch: "conic-gradient(#8F2230 0 33%, #264F7D 0 66%, #7A4326 0)" },
  { id: "cranberry", label: "Cranberry", swatch: "linear-gradient(135deg, #8F2230 50%, #F5E1E2 50%)" },
  { id: "frost", label: "Frost", swatch: "linear-gradient(135deg, #264F7D 50%, #E3EDF6 50%)" },
  { id: "gingerbread", label: "Gingerbread", swatch: "linear-gradient(135deg, #7A4326 50%, #F3E6D6 50%)" },
];

/** Runs in <head> before first paint. Sets data-theme (what is shown) and data-theme-choice (what is selected) on <html>. */
export const themeInitScript = `(function(){try{
var t=${JSON.stringify(THEMES)},d=document.documentElement,c=null,r=null;
try{c=localStorage.getItem(${JSON.stringify(CHOICE_STORAGE_KEY)})}catch(e){}
if(t.indexOf(c)<0)c="random";
if(c==="random"){
try{r=sessionStorage.getItem(${JSON.stringify(ROLL_STORAGE_KEY)})}catch(e){}
if(t.indexOf(r)<0){r=t[Math.floor(Math.random()*t.length)];try{sessionStorage.setItem(${JSON.stringify(ROLL_STORAGE_KEY)},r)}catch(e){}}
}else{r=c}
d.setAttribute("data-theme",r);d.setAttribute("data-theme-choice",c);
}catch(e){}})();`;
