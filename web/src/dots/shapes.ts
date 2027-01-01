import type { Tint } from "./palette.ts";
import type { Dot } from "./pool.ts";

export type Box = { x: number; y: number; w: number; h: number };

export const box = (width: number, height: number, margin = 0): Box => ({
  x: margin,
  y: margin,
  w: Math.max(0, width - margin * 2),
  h: Math.max(0, height - margin * 2),
});

/** A 5 by 5 mark in which every lit place is made of nine small dots, so there is something to send flying. */
export function bigMark(mark: string, area: Box, c: Tint = "blue", g = 0): Dot[] {
  const gap = Math.min(area.h, area.w) / 5.4;
  const fine = gap / 3.3;
  return [...mark].flatMap((bit, index): Dot[] => {
    const x = area.x + area.w / 2 + ((index % 5) - 2) * gap;
    const y = area.y + area.h / 2 + (Math.floor(index / 5) - 2) * gap;
    if (bit !== "1") return [{ x, y, r: 1.3, c: "dim", g, s: index / 25 }];
    return Array.from({ length: 9 }, (_, part) => ({
      x: x + ((part % 3) - 1) * fine,
      y: y + (Math.floor(part / 3) - 1) * fine,
      r: fine * 0.42,
      c,
      g,
      s: index / 25,
    }));
  });
}

/** A string of dots from one place to another, bent like an S. */
export function strand(from: readonly [number, number], to: readonly [number, number], gap: number, g: number): Dot[] {
  const [x1, y1] = from;
  const [x2, y2] = to;
  const steps = Math.max(1, Math.round(Math.hypot(x2 - x1, y2 - y1) / gap));
  const middle = (x1 + x2) / 2;
  return Array.from({ length: steps + 1 }, (_, step) => {
    const t = step / steps;
    const u = 1 - t;
    return {
      x: u ** 3 * x1 + 3 * u * u * t * middle + 3 * u * t * t * middle + t ** 3 * x2,
      y: u ** 3 * y1 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y2,
      r: 1.5,
      c: "dim",
      g,
      s: t,
    };
  });
}
