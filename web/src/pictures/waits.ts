/** How long a user could wait at worst: one row per try, a dot for every few seconds, and then the backup model. */
import { idle, isNarrow } from "@/dots/field.ts";
import { palette } from "@/dots/palette.ts";
import { clamp, type Dot } from "@/dots/pool.ts";
import type { Draw, Label } from "@/dots/stage.tsx";

export type Try = { name: string; note: string; seconds: number; last: boolean };

export const waits =
  (tries: readonly Try[]): Draw =>
  ({ w, h }) => {
    const margin = isNarrow() ? 16 : 36;
    const [wide, high] = [w - margin * 2, h - margin * 2];
    // The last row is short whatever the limits are, but it must stay visible.
    const waited = tries.reduce((sum, item) => sum + (item.last ? 0 : item.seconds), 0);
    const total = waited * 1.06 || 1;
    const row = high / tries.length;
    const px = wide / total;
    const gap = clamp(px, isNarrow() ? 5 : 7, 9);
    const thick = clamp(Math.floor((row - 30) / gap), 1, 3);
    const dots: Dot[] = [];
    const labels: Label[] = [];
    let at = 0;
    tries.forEach((item, g) => {
      const y = margin + row * g;
      const x = margin + at * px;
      const length = item.last ? total - waited : item.seconds;
      const columns = Math.max(1, Math.floor((length * px) / gap));
      const late = x > margin + wide * 0.55;
      labels.push({
        x: late ? margin + wide : x,
        y,
        align: late ? "end" : "start",
        text: `${item.name}，${item.note}`,
      });
      for (let column = 0; column < columns; column++)
        for (let line = 0; line < thick; line++)
          dots.push({
            x: x + (column + 0.5) * gap,
            y: y + 28 + line * gap,
            r: gap * 0.42,
            c: item.last ? "blue" : "ink",
            g,
            s: (at + (column * gap) / px) / total,
          });
      at += length;
    });
    return {
      dots,
      labels,
      soft: 0.4,
      tick: (pool, i, now, look) => {
        const behind = ((idle(now) * 0.00028) % 1.25) - pool.s[i]!;
        if (behind <= 0 || behind >= 0.06) return;
        look.r *= 1.3;
        look.c = pool.tint[i] === "blue" ? palette.blue : palette.coral;
      },
    };
  };
