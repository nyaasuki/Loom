import { useMemo } from "react";
import { cn } from "@/lib/cn.ts";
import { idle, type Scene } from "./field.ts";
import type { Tint } from "./palette.ts";
import { palette } from "./palette.ts";
import type { Dot } from "./pool.ts";
import { clamp } from "./pool.ts";
import { useScene, useSize } from "./use-field.ts";

/** A row of dots that are lit from the left. Null means there is no limit, which shows as light running along the row. */
export function Meter({
  share,
  label,
  tint = "ink",
  dots,
  largest = 13,
  className = "",
}: {
  share: number | null;
  label: string;
  tint?: Tint;
  dots?: number;
  largest?: number;
  className?: string;
}) {
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  const scene = useMemo((): Scene | null => {
    if (w === 0) return null;
    const count = dots ?? (window.innerWidth <= 560 ? 20 : 50);
    const gap = Math.min(w / count, largest);
    const row = Array.from({ length: count }, (_, place): Dot => {
      const lit = share === null ? 1 : clamp(share * count - place, 0, 1);
      return {
        x: gap * (place + 0.5),
        y: h / 2,
        r: lit > 0 ? Math.max(1.7, gap * 0.42 * Math.sqrt(lit)) : Math.min(1.7, gap * 0.2),
        c: lit > 0 ? (share === null ? "soft" : tint) : "dim",
        g: lit > 0 ? 1 : 0,
        s: place / count,
      };
    });
    return {
      dots: row,
      soft: 0.4,
      tick: (pool, i, now, look) => {
        if (pool.g[i] === 0) return;
        if (share === null) {
          const wave = 0.5 + 0.5 * Math.sin(pool.s[i]! * 16 - idle(now) * 0.004);
          look.r *= 0.45 + wave * 0.65;
          look.c = wave > 0.6 ? palette.blue : palette.soft;
        } else if (tint === "coral") look.r *= 1 + 0.25 * Math.sin(idle(now) * 0.007);
        else look.r *= 1 + 0.1 * Math.sin(idle(now) * 0.0026 - pool.s[i]! * 9);
      },
    };
  }, [w, h, share, tint, dots, largest]);
  useScene(ref, scene, false, { ms: 600, spread: 200 });
  return <div ref={ref} role="img" aria-label={label} title={label} className={cn("h-6 min-w-0", className)} />;
}
