import { cellSize, idle, isNarrow } from "@/dots/field.ts";
import { palette } from "@/dots/palette.ts";
import type { Dot } from "@/dots/pool.ts";
import type { Draw } from "@/dots/stage.tsx";

export type Column = { value: number; tip: string };

/** One column for each part of a time range. The last one is now, so it is blue and breathes. */
export const columns =
  (items: readonly Column[], first: string, last: string): Draw =>
  ({ w, h }, focus) => {
    const margin = isNarrow() ? 16 : 36;
    const wide = w - margin * 2;
    const count = items.length;
    const across = Math.max(2, Math.round(wide / cellSize() / count));
    const lit = Math.max(1, across - (across > 4 ? 2 : 1));
    const gap = wide / (across * count - across + lit);
    const rows = Math.floor((h - margin * 2 - 26) / gap);
    const left = margin + gap / 2;
    const foot = h - margin - 26 - gap / 2;
    const top = Math.max(...items.map((item) => item.value)) * 1.04 || 1;
    const dots = items.flatMap(({ value }, g): Dot[] => {
      // A small amount still gets one dot, so that it does not look like nothing.
      const high = value > 0 ? Math.max(0.35, (value / top) * rows) : 0;
      const tint = g === count - 1 ? "blue" : "ink";
      return Array.from({ length: Math.ceil(high) * lit }, (_, n) => {
        const row = Math.floor(n / lit);
        return {
          x: left + (g * across + (n % lit)) * gap,
          y: foot - row * gap,
          r: gap * 0.44 * Math.sqrt(Math.min(1, high - row)),
          c: tint,
          g,
          s: row / rows,
        };
      });
    });
    const base = h - margin - 20;
    return {
      dots,
      labels: [
        { x: margin, y: base, text: first },
        { x: w - margin, y: base, text: last, align: "end" },
      ],
      hit: (x, y) => {
        const g = Math.floor((x - margin) / (across * gap));
        const item = items[g];
        return item && y > margin - 10 && y < foot + 20 ? { g, tip: item.tip } : null;
      },
      tick: (pool, i, now, look) => {
        if (pool.g[i] === focus.g) {
          look.c = palette.blue;
          look.r *= 1.12;
        } else if (pool.g[i] === count - 1) look.r *= 1 + Math.sin(idle(now) * 0.004 - pool.s[i]! * 9) * 0.13;
      },
    };
  };
