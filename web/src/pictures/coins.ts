/** One dollar in a hundred dots. What is added on top of it is blue, and what is taken off is faint. */
import { idle, isNarrow } from "@/dots/field.ts";
import type { Dot } from "@/dots/pool.ts";
import type { Draw } from "@/dots/stage.tsx";

const SLOTS = 300;

/** extra is what is added to one dollar, or taken off when it is below zero. Beyond two dollars, one dot stands for more than a cent. */
export const coins =
  (extra: number): Draw =>
  ({ w, h }) => {
    const margin = isNarrow() ? 16 : 40;
    const [wide, high] = [w - margin * 2, h - margin * 2];
    const rows = isNarrow() ? 12 : 8;
    const columns = Math.ceil(SLOTS / rows);
    const gap = Math.min(wide / columns, high / rows);
    const cents = Math.max(1, Math.ceil((100 + extra * 100) / SLOTS));
    const base = Math.round(100 / cents);
    const paid = Math.min(SLOTS, base + Math.round((extra * 100) / cents));
    const all = Math.max(base, paid);
    const kindOf = (i: number) => (i < Math.min(base, paid) ? 0 : i < all ? 1 : 2);
    const more = extra >= 0;
    const [left, top] = [(w - columns * gap) / 2, (h - rows * gap) / 2];
    return {
      dots: Array.from({ length: SLOTS }, (_, i): Dot => {
        const kind = kindOf(i);
        return {
          x: left + (Math.floor(i / rows) + 0.5) * gap,
          y: top + ((i % rows) + 0.5) * gap,
          r: gap * (kind === 2 ? 0.09 : kind === 1 && !more ? 0.22 : 0.4),
          c: kind === 0 ? "ink" : kind === 1 && more ? "blue" : "dim",
          g: kind,
          s: i / SLOTS,
        };
      }),
      hit: (x, y) => {
        const i = Math.floor((x - left) / gap) * rows + Math.floor((y - top) / gap);
        if (y < top || y >= top + rows * gap || i < 0 || i >= all) return null;
        const kind = kindOf(i);
        return {
          g: kind,
          tip: `${kind === 0 ? (more ? "官方价" : "用户付") : more ? "加价" : "降价"}，一个点 ${cents} 美分`,
        };
      },
      tick: (pool, i, now, look) => {
        if (more && pool.g[i] === 1)
          look.r *= 1 + 0.12 * Math.sin(idle(now) * 0.004 - pool.toY[i]! * 0.06 - pool.toX[i]! * 0.03);
      },
    };
  };
