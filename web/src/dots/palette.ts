/** The five colours a dot can have. Their values live in app.css, so both themes share the drawing code. */
export const tints = ["ink", "blue", "dim", "coral", "soft"] as const;
export type Tint = (typeof tints)[number];
export type Rgb = readonly [number, number, number];

const fallback: Record<Tint, Rgb> = {
  ink: [0.08, 0.08, 0.07],
  blue: [0.12, 0.24, 1],
  dim: [0.8, 0.79, 0.75],
  coral: [0.94, 0.25, 0.11],
  soft: [0.62, 0.68, 1],
};

export const palette: Record<Tint, Rgb> = { ...fallback };

export function parseHex(hex: string): Rgb | null {
  const parts = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim());
  if (!parts) return null;
  const [red, green, blue] = parts.slice(1).map((part) => parseInt(part, 16) / 255);
  return [red ?? 0, green ?? 0, blue ?? 0];
}

export const mix = (from: Rgb, to: Rgb, share: number): Rgb => [
  from[0] + (to[0] - from[0]) * share,
  from[1] + (to[1] - from[1]) * share,
  from[2] + (to[2] - from[2]) * share,
];

/** Call again after the theme changes. */
export function readPalette(): void {
  const style = getComputedStyle(document.documentElement);
  for (const tint of tints) palette[tint] = parseHex(style.getPropertyValue(`--dot-${tint}`)) ?? fallback[tint];
}

export const cssColor = (tint: Tint): string => `rgb(${palette[tint].map((part) => Math.round(part * 255)).join(" ")})`;
