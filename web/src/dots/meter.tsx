import { useMemo } from "react";
import { cn } from "@/lib/cn.ts";
import { idle, type Scene } from "./field.ts";
import type { Tint } from "./palette.ts";
import { mix, palette } from "./palette.ts";
import type { Dot } from "./pool.ts";
import { clamp, comet } from "./pool.ts";
import { useScene, useSize } from "./use-field.ts";

const TAIL = 0.5;

/** A row of dots that are lit from the left. Null means there is no limit, which shows as one light with a tail running along the row. */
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
          // The light leaves the bar with its whole tail before it comes back.
          const glow = comet(((idle(now) * 0.0005 + 0.8) % (1 + TAIL)) - pool.s[i]!, TAIL);
          look.r *= 0.5 + glow * 0.6;
          look.c = mix(palette.soft, palette.blue, Math.min(1, glow * 1.5));
        } else if (tint === "coral") look.r *= 1 + 0.25 * Math.sin(idle(now) * 0.007);
        else look.r *= 1 + 0.1 * Math.sin(idle(now) * 0.0026 - pool.s[i]! * 9);
      },
    };
  }, [w, h, share, tint, dots, largest]);
  useScene(ref, scene, false, { ms: 600, spread: 200 });
  return <div ref={ref} role="img" aria-label={label} title={label} className={cn("h-6 min-w-0", className)} />;
}
