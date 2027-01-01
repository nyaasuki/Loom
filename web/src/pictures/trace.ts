import { field, type Scene } from "@/dots/field.ts";
import type { Outline } from "@/dots/halftone.ts";
import { clamp } from "@/dots/pool.ts";

export type Spot = { x: number; y: number; size: number; outline: Outline; bad: boolean };

const LEG = 620;
const STAY = 380;

/** The way one request took, played again and again. The first spot is the key. */
export function tracePicture(spots: readonly Spot[]): Scene {
  const begin = performance.now();
  const total = (spots.length - 1) * (LEG + STAY) + 2200;
  return {
    dots: [],
    paint: (put, now) => {
      const time = field.calm ? Infinity : (now - begin) % total;
      spots.forEach(({ x, y, size, outline, bad }, index) => {
        const since = time - (index * (LEG + STAY) - STAY);
        const reached = index === 0 || since > 0;
        const fresh = reached && index > 0 && since < 500 ? 1 - since / 500 : 0;
        const tint = index === 0 ? "ink" : !reached ? "dim" : bad ? "coral" : "blue";
        for (const [dx, dy, r] of outline)
          put(
            x + dx * size + (bad ? Math.sin(now * 0.07) * 3 * fresh : 0),
            y + dy * size,
            Math.max(1, r * size) * (1 + (bad ? 0 : fresh * 0.35)),
            tint,
          );
        const next = spots[index + 1];
        if (!next) return;
        const from = x + size / 2 + 12;
        const to = next.x - next.size / 2 - 12;
        const steps = Math.max(1, Math.floor((to - from) / 8));
        const gone = (time - index * (LEG + STAY)) / LEG;
        for (let step = 0; step <= steps; step++) {
          const s = step / steps;
          const head = gone > 0 && gone < 1 ? Math.max(0, 1 - Math.abs(s - clamp(gone, 0, 1)) * 7) : 0;
          put(from + (to - from) * s, y, 1.7 + head * 3.4, s <= gone ? "blue" : "dim");
        }
      });
    },
  };
}
