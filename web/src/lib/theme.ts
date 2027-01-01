import { readPalette } from "@/dots/palette.ts";

export type Theme = "light" | "dark";

/** Light unless the user chose dark. The system setting is ignored on purpose. index.html reads it before the first paint. */
export const currentTheme = (): Theme => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");

export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("loom-theme", theme);
  readPalette();
}
