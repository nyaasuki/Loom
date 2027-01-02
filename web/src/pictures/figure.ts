import { cellSize, idle, isNarrow } from "@/dots/field.ts";
import { halftone } from "@/dots/halftone.ts";
import { palette, type Tint } from "@/dots/palette.ts";
import type { Dot } from "@/dots/pool.ts";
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

/** No limit: a loop without an end, with light running round it. */
export const endless: Draw = ({ w, h }) => {
  const area = box(w, h, isNarrow() ? 18 : 40);
  const gap = cellSize();
  const reach = Math.min(area.w * 0.46, area.h * 1.25);
  const [cx, cy] = [w / 2, h / 2];
  const tall = (area.h * 0.41) / (reach * 0.354);
  const thick = Math.min(reach * 0.1, area.h * 0.13);
  const path = Array.from({ length: 260 }, (_, i) => {
    const t = (i / 260) * Math.PI * 2;
    const d = 1 + Math.sin(t) ** 2;
    return [cx + (reach * Math.cos(t)) / d, cy + (reach * tall * Math.sin(t) * Math.cos(t)) / d, i / 260] as const;
  });
  const dots: Dot[] = [];
  for (let y = cy - Math.ceil(area.h / 2 / gap) * gap; y <= area.y + area.h; y += gap)
    for (let x = cx - Math.ceil(reach / gap + 3) * gap; x <= cx + reach + thick; x += gap) {
      let away = Infinity;
      let s = 0;
      for (const [px, py, along] of path) {
        const d = Math.hypot(px - x, py - y);
        if (d < away) [away, s] = [d, along];
      }
      if (away < thick)
        dots.push({ x, y, r: gap * 0.47 * Math.sqrt(Math.min(1, (1 - away / thick) * 2.2)), c: "ink", s });
    }
  return {
    dots,
    tick: (pool, i, now, look) => {
      const behind = (((idle(now) * 0.00016 - pool.s[i]!) % 0.5) + 0.5) % 0.5;
      if (behind >= 0.2) return;
      const glow = 1 - behind / 0.2;
      look.r *= 1 + glow * 0.28;
      if (glow > 0.25) look.c = palette.blue;
    },
  };
};
