import { idle, isNarrow } from "@/dots/field.ts";
import { palette } from "@/dots/palette.ts";
import type { Dot } from "@/dots/pool.ts";
import type { Draw } from "@/dots/stage.tsx";

/** base is what was there, added is what came on top of it, and taken hangs below the line. */
export type Wave = { base: number; added: number; taken: number; label: string; tip: string };

/** Money by day, each dot worth the same amount. */
export const tide =
  (days: readonly Wave[]): Draw =>
  ({ w, h }, focus) => {
    const margin = isNarrow() ? 16 : 32;
    const slot = (w - margin * 2) / days.length;
    const below = days.some((day) => day.taken > 0);
    const high = (h - margin * 2 - 24) * (below ? 0.8 : 1);
    const ground = margin + high;
    const across = Math.max(1, Math.floor(slot / (isNarrow() ? 5 : 8)) - 1);
    const gap = slot / (across + 1);
    const most = Math.max(0.01, ...days.map((day) => Math.max(day.base + day.added, day.taken * 4)));
    const unit = most / Math.floor(high / gap);
    const dots = days.flatMap(({ base, added, taken }, g): Dot[] => {
      const left = margin + slot * g + gap * 0.5;
      const pile = (from: number, amount: number, c: Dot["c"], way: 1 | -1) =>
        Array.from({ length: Math.ceil(amount / unit - 0.02) * across }, (_, n): Dot => {
          const row = Math.floor(n / across);
          return {
            x: left + ((n % across) + 0.5) * gap,
            y: ground - way * (from + row + 0.5) * gap,
            r: gap * 0.42 * Math.sqrt(Math.min(1, amount / unit - row)),
            c,
            g,
            s: g / days.length,
          };
        });
      const filled = [
        ...pile(0, base, "ink", 1),
        ...pile(Math.ceil(base / unit - 0.02), added, "blue", 1),
        ...pile(0, taken, "coral", -1),
      ];
      if (filled.length > 0) return filled;
      return Array.from({ length: across }, (_, n) => ({
        x: left + (n + 0.5) * gap,
        y: ground - gap * 0.5,
        r: 1.3,
        c: "dim",
        g,
        s: g / days.length,
      }));
    });
    const every = isNarrow() ? 15 : 7;
    return {
      dots,
      labels: days.flatMap((day, g) => {
        if (g === days.length - 1)
          return [{ x: w - margin, y: h - margin - 18, text: day.label, align: "end" as const }];
        return g % every === 0 && g < days.length - 3
          ? [{ x: margin + slot * g, y: h - margin - 18, text: day.label }]
          : [];
      }),
      hit: (x, y) => {
        const g = Math.floor((x - margin) / slot);
        const day = days[g];
        return day && y > margin && y < h - margin ? { g, tip: day.tip } : null;
      },
      tick: (pool, i, now, look) => {
        const tint = pool.tint[i];
        if (pool.g[i] === focus.g) {
          look.r *= 1.14;
          if (tint === "ink") look.c = palette.blue;
        } else if (tint === "blue") look.r *= 1 + 0.12 * Math.sin(idle(now) * 0.003 + pool.toY[i]! * 0.05);
      },
    };
  };
