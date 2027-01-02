/** Icons as pictures for the top of a sheet. */
import { useCallback, useMemo } from "react";
import type { Art } from "@/components/ui/sheet";
import type { Outline } from "@/dots/halftone.ts";
import type { Dot } from "@/dots/pool.ts";
import { iconDots, useIconDots } from "@/ui/icon-dots.ts";

/** An icon as large as the top of the sheet allows. */
export function useIconArt(icon: string, name: string): Art {
  const items = useMemo(() => [{ icon, name: name || " " }], [icon, name]);
  const version = useIconDots(items);
  return useCallback(
    (area) => iconAt(iconDots(items[0]!), area.x + area.w / 2, area.y + area.h / 2, area.h),
    // version changes once the icon has loaded.
    [items, version],
  );
}

export const iconAt = (outline: Outline, x: number, y: number, size: number): Dot[] =>
  outline.map(([dx, dy, r]) => ({ x: x + dx * size, y: y + dy * size, r: r * size, c: "ink", s: dx + 0.5 }));
