import { idle, isNarrow } from "@/dots/field.ts";
import { palette, type Tint } from "@/dots/palette.ts";
import { clamp, type Dot } from "@/dots/pool.ts";
import type { Draw } from "@/dots/stage.tsx";

export type Pile = { total: number; failed: number; moved: number; label: string; tip: string };

const MOST = 2400;
/** How many requests one dot stands for, so that the wall never holds more dots than it can show. */
export const requestsPerDot = (piles: readonly Pile[]) =>
  Math.max(1, Math.ceil(piles.reduce((sum, pile) => sum + pile.total, 0) / MOST));

/** Requests piled up by the time they came in. Red ones failed, blue ones were moved to another group. */
export const wall =
  (piles: readonly Pile[], every: number): Draw =>
  ({ w, h }, focus) => {
    const margin = isNarrow() ? 14 : 32;
    const per = requestsPerDot(piles);
    const high = h - margin * 2 - 24;
    const slot = (w - margin * 2) / piles.length;
    const most = Math.max(1, ...piles.map((pile) => Math.ceil(pile.total / per)));
    let size = 14;
    let across = 1;
    for (; size > 2.6; size -= 0.2) {
      across = Math.max(1, Math.floor((slot - size * 0.9) / size));
      if (Math.ceil(most / across) * size <= high) break;
    }
    const foot = margin + high;
    const dots = piles.flatMap(({ total, failed, moved }, g): Dot[] => {
      const left = margin + slot * g + (slot - across * size) / 2;
      const count = Math.ceil(total / per);
      // Even one failure among many requests gets a dot.
      const red = failed > 0 ? clamp(Math.round(failed / per), 1, count) : 0;
      const blue = moved > 0 ? clamp(Math.round(moved / per), 1, count - red) : 0;
      return Array.from({ length: count }, (_, n) => ({
        x: left + ((n % across) + 0.5) * size,
        y: foot - (Math.floor(n / across) + 0.5) * size,
        r: size * 0.41,
        c: (n < red ? "coral" : n < red + blue ? "blue" : "ink") satisfies Tint,
        g,
        s: g / piles.length,
      }));
    });
    return {
      dots,
      soft: 0.6,
      labels: piles.flatMap((pile, index) =>
        index % every === 0 ? [{ x: margin + slot * index, y: foot + 6, text: pile.label }] : [],
      ),
      hit: (x, y) => {
        const g = Math.floor((x - margin) / slot);
        const pile = piles[g];
        return pile && y > margin - 10 && y < foot + 26 ? { g, tip: pile.tip } : null;
      },
      tick: (pool, i, now, look) => {
        const red = pool.tint[i] === "coral";
        if (pool.g[i] === focus.g) {
          look.r *= 1.18;
          if (!red) look.c = palette.blue;
        } else if (red) look.r *= 1 + 0.14 * Math.sin(idle(now) * 0.005 + pool.s[i]! * 9);
      },
    };
  };
