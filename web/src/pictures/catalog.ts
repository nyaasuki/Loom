/** A dot for every model in the price list. Those in use are black, and a changed price lights up. */
import { idle, isNarrow } from "@/dots/field.ts";
import { palette } from "@/dots/palette.ts";
import type { Dot } from "@/dots/pool.ts";
import type { Draw } from "@/dots/stage.tsx";

export type Marked = { name: string; tip: string; state: "used" | "up" | "down" };

/** Light that runs over all dots while prices are being fetched. It lives outside the picture, like the requests do. */
export type Sweep = { from: number; to: number };

/** The same name always gets the same dot, as long as the list keeps its length. */
function seat(name: string, count: number, taken: ReadonlySet<number>): number {
  let hash = 2166136261;
  for (const char of name) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619) >>> 0;
  let place = hash % count;
  while (taken.has(place)) place = (place + 7) % count;
  return place;
}

export const catalog =
  (count: number, marked: readonly Marked[], sweep: Sweep): Draw =>
  ({ w, h }, focus) => {
    const margin = isNarrow() ? 14 : 30;
    const [wide, high] = [w - margin * 2, h - margin * 2];
    // Phones cannot tell eight thousand dots apart, so there one dot stands for several models.
    const per = Math.max(1, Math.ceil(count / ((wide * high) / 22)));
    const total = Math.ceil(count / per);
    const gap = Math.sqrt((wide * high) / total);
    const columns = Math.ceil(wide / gap);
    const step = wide / columns;
    const rows = Math.ceil(total / columns);
    const down = high / rows;
    const seats = new Map<number, number>();
    const taken = new Set<number>();
    marked.slice(0, total).forEach((item, index) => {
      const place = seat(item.name, total, taken);
      taken.add(place);
      seats.set(place, index);
    });
    const dots = Array.from({ length: total }, (_, place): Dot => {
      const index = seats.get(place);
      const item = index === undefined ? undefined : marked[index];
      return {
        x: margin + ((place % columns) + 0.5) * step,
        y: margin + (Math.floor(place / columns) + 0.5) * down,
        r: item ? Math.min(step, down) * 0.62 : Math.min(step, down) * 0.27,
        c: !item ? "dim" : item.state === "used" ? "ink" : item.state === "up" ? "coral" : "blue",
        g: index ?? -2,
        s: (place % columns) / columns,
      };
    });
    return {
      dots,
      soft: 0.25,
      hit: (x, y) => {
        let best: { index: number; away: number } | null = null;
        for (const [place, index] of seats) {
          const dot = dots[place]!;
          const away = Math.hypot(dot.x - x, dot.y - y);
          if (away < 16 && (!best || away < best.away)) best = { index, away };
        }
        return best ? { g: best.index, tip: marked[best.index]!.tip } : null;
      },
      tick: (pool, i, now, look) => {
        const g = pool.g[i]!;
        if (g >= 0) look.r *= (g === focus.g ? 1.7 : 1) * (1 + 0.14 * Math.sin(idle(now) * 0.003 + g));
        if (now > sweep.to) return;
        const at = ((now - sweep.from) / 1500) % 1.3;
        const away = at - pool.s[i]! - Math.sin(pool.toY[i]! * 0.02) * 0.03;
        if (away < 0 || away > 0.16) return;
        look.r *= 1 + (1 - away / 0.16) * 1.6;
        if (g < 0) look.c = palette.blue;
      },
    };
  };
