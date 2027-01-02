import { cellSize, idle, isNarrow } from "@/dots/field.ts";
import { halftone } from "@/dots/halftone.ts";
import { mix, palette, type Tint } from "@/dots/palette.ts";
import { comet, type Dot } from "@/dots/pool.ts";
import { box } from "@/dots/shapes.ts";
import type { Draw } from "@/dots/stage.tsx";

/** A number set in dots, as large as the panel allows. */
export const figure =
  (text: string, tint: Tint = "ink", gap?: number): Draw =>
  ({ w, h }) => ({
    dots: halftone(text, box(w, h, isNarrow() ? 18 : 44), gap ?? cellSize(), tint),
    tick: (pool, i, now, look) => {
      const wave = Math.sin(pool.s[i]! * 5 - idle(now) * 0.0011 + pool.toY[i]! * 0.008);
      look.r *= 1 + wave * 0.07;
      if (wave > 0.965) look.c = palette.blue;
    },
  });

/** Points round a figure of eight, and how far along it each one is. It runs clockwise round the right half. */
function eight(cx: number, cy: number, reach: number, tall: number) {
  const points = Array.from({ length: 261 }, (_, i) => {
    const t = (i / 260) * Math.PI * 2;
    const d = 1 + Math.sin(t) ** 2;
    return { x: cx + (reach * Math.cos(t)) / d, y: cy + (reach * tall * Math.sin(t) * Math.cos(t)) / d, along: 0 };
  });
  let walked = 0;
  points.forEach((point, i) => {
    const last = points[i - 1] ?? point;
    walked += Math.hypot(point.x - last.x, point.y - last.y);
    point.along = walked;
  });
  for (const point of points) point.along /= walked;
  return points;
}

/** No limit: a loop without an end, with one light running round it and its tail fading behind. */
export const endless: Draw = ({ w, h }) => {
  const area = box(w, h, isNarrow() ? 18 : 40);
  const gap = cellSize();
  const reach = Math.min(area.w * 0.46, area.h * 1.25);
  const [cx, cy] = [w / 2, h / 2];
  const thick = Math.min(reach * 0.1, area.h * 0.13);
  const path = eight(cx, cy, reach, (area.h * 0.41) / (reach * 0.354));
  const strands = [path.slice(0, 131), path.slice(130)];
  const dots: Dot[] = [];
  for (let y = cy - Math.ceil(area.h / 2 / gap) * gap; y <= area.y + area.h; y += gap)
    for (let x = cx - Math.ceil(reach / gap + 3) * gap; x <= cx + reach + thick; x += gap) {
      const [near, other] = strands
        .map((strand) => {
          let [away, along] = [Infinity, 0];
          for (const point of strand) {
            const d = Math.hypot(point.x - x, point.y - y);
            if (d < away) [away, along] = [d, point.along];
          }
          return { away, along };
        })
        .sort((a, b) => a.away - b.away);
      if (!near || !other || near.away >= thick) continue;
      dots.push({
        x,
        y,
        r: gap * 0.47 * Math.sqrt(Math.min(1, (1 - near.away / thick) * 2.2)),
        c: "ink",
        s: near.along,
        // Where the loop crosses itself, a dot lies on both strands and lights up for each. This is the other one.
        g: other.away < thick ? Math.round(other.along * 1000) : -1,
      });
    }
  return {
    dots,
    tick: (pool, i, now, look) => {
      const glowAt = (along: number) => comet((((idle(now) * 0.0002 - along) % 1) + 1) % 1, 0.45);
      const other = pool.g[i]!;
      const glow = Math.max(glowAt(pool.s[i]!), other < 0 ? 0 : glowAt(other / 1000));
      if (glow === 0) return;
      look.r *= 1 + glow * 0.3;
      look.c = mix(palette.ink, palette.blue, Math.min(1, glow * 1.6));
    },
  };
};
