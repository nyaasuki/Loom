import type { ReactNode } from "react";
import { cellSize, idle, isNarrow } from "@/dots/field.ts";
import { palette } from "@/dots/palette.ts";
import { clamp, type Dot } from "@/dots/pool.ts";
import type { Draw } from "@/dots/stage.tsx";

export type Bar = { name: ReactNode; note: ReactNode; value: number };

/** Lying bars, the largest first and in blue. */
export const bars =
  (items: readonly Bar[]): Draw =>
  ({ w, h }, focus) => {
    const margin = isNarrow() ? 18 : 40;
    const gap = cellSize();
    const wide = w - margin * 2;
    const each = Math.min(110, (h - margin * 2) / items.length);
    const upper = (h - each * items.length) / 2;
    const columns = Math.floor(wide / gap);
    const thick = clamp(Math.floor((each - 34) / gap), 2, 5);
    const top = Math.max(...items.map((item) => item.value)) || 1;
    return {
      dots: items.flatMap(({ value }, g): Dot[] => {
        const length = value > 0 ? Math.max(1, Math.round((value / top) * columns)) : 0;
        return Array.from({ length: length * thick }, (_, n) => ({
          x: margin + Math.floor(n / thick) * gap + gap / 2,
          y: upper + each * g + 28 + (n % thick) * gap,
          r: gap * 0.44,
          c: g === 0 ? "blue" : "ink",
          g,
          s: Math.floor(n / thick) / columns,
        }));
      }),
      labels: items.flatMap(({ name, note }, g) => [
        { x: margin, y: upper + each * g, text: name },
        { x: w - margin, y: upper + each * g, text: note, align: "end" as const },
      ]),
      soft: 0.3,
      hit: (x, y) => {
        const g = Math.floor((y - upper) / each);
        return g >= 0 && g < items.length && x > margin && x < w - margin ? { g } : null;
      },
      tick: (pool, i, now, look) => {
        const light = (idle(now) * 0.00035 + pool.g[i]! * 0.23) % 1.5;
        look.r *= 1 + Math.max(0, 1 - Math.abs(pool.s[i]! - light) * 14) * 0.3;
        if (focus.g < 0) return;
        if (pool.g[i] === focus.g) look.c = palette.blue;
        else look.a = 0.25;
      },
    };
  };
