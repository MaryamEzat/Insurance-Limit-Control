import { useEffect, useState } from "react";

/**
 * Light and dark mode. The theme is the data-theme attribute on <html>; src/styles/app.css has the colours for each
 * ([data-theme="dark"] overrides the :root variables). The choice is kept in this browser (localStorage); until someone
 * chooses, the app follows the device setting. index.html sets the attribute before the page paints, so there is no flash.
 */
export type Theme = "light" | "dark";
const KEY = "ilc.theme";

const saved = (): Theme | null => {
  try { const v = localStorage.getItem(KEY); return v === "light" || v === "dark" ? v : null; } catch { return null; }
};
const device = (): Theme => (typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
const apply = (t: Theme) => { document.documentElement.dataset.theme = t; };

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme === "dark" ? "dark" : "light"));
  // Without a saved choice the app keeps following the device (for example the evening switch to dark).
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const follow = () => { if (!saved()) { const t = device(); apply(t); setTheme(t); } };
    mq.addEventListener("change", follow);
    return () => mq.removeEventListener("change", follow);
  }, []);
  const choose = (t: Theme) => { apply(t); setTheme(t); try { localStorage.setItem(KEY, t); } catch { /* not saved: it lasts until the page closes */ } };
  return { theme, choose, toggle: () => choose(theme === "dark" ? "light" : "dark") };
}
