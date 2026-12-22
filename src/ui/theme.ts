// Turns the theme setting into <html data-theme="light|dark">, which styles.css keys off.
import type { Theme } from "../lib/storage";

const REMEMBERED = "theme";
const deviceDark = () => matchMedia("(prefers-color-scheme: dark)");

export function resolveTheme(theme: Theme, deviceIsDark: boolean): "light" | "dark" {
  if (theme === "system") return deviceIsDark ? "dark" : "light";
  return theme;
}

export function showTheme(theme: Theme): void {
  document.documentElement.dataset.theme = resolveTheme(theme, deviceDark().matches);
}

/** The last theme used. chrome.storage is async, so waiting for it would flash the wrong colors. */
export function rememberedTheme(): Theme {
  const theme = localStorage.getItem(REMEMBERED);
  return theme === "light" || theme === "dark" ? theme : "system";
}

/** Shows the theme and keeps up with the device. Returns a function that stops following it. */
export function followTheme(theme: Theme): () => void {
  localStorage.setItem(REMEMBERED, theme);
  const update = () => showTheme(theme);
  update();
  const device = deviceDark();
  device.addEventListener("change", update);
  return () => device.removeEventListener("change", update);
}
