/** One thing on the left that is told to several places on the right, along lines that light up in turn. */
import type { ReactNode } from "react";
import { idle, isNarrow } from "@/dots/field.ts";
import { patterns } from "@/dots/patterns.ts";
import { type Dot, smooth } from "@/dots/pool.ts";
import { bigMark, strand } from "@/dots/shapes.ts";
import type { Draw, Label } from "@/dots/stage.tsx";

export type Receiver = { mark: keyof typeof patterns; name: string; note: ReactNode; on: boolean };

const TURN = 2600;
const FLIGHT = 1300;

export const post =
  (source: keyof typeof patterns, receivers: readonly Receiver[]): Draw =>
  ({ w, h }) => {
    const small = isNarrow();
    const margin = small ? 16 : 40;
    const big = Math.min(small ? 62 : 110, h - margin * 2);
    const row = (h - margin * 2) / Math.max(1, receivers.length);
    const size = Math.min(small ? 32 : 46, row * 0.7);
    const left = margin + big + 10;
    const right = w - margin - (small ? 168 : 300);
    const lit = receivers.flatMap(({ on }, index) => (on ? [index] : []));
    const spot = (index: number) => margin + row * (index + 0.5);
    const dots: Dot[] = bigMark(
      patterns[source],
      { x: margin, y: h / 2 - big / 2, w: big, h: big },
      lit.length ? "ink" : "soft",
    );
    const labels: Label[] = [];
    const lines = receivers.map(({ mark, name, note, on }, index) => {
      const y = spot(index);
      const line = strand([left, h / 2], [right - size / 2 - 12, y], small ? 6 : 8, index + 1);
      dots.push(...line.map((dot) => (on ? dot : { ...dot, r: 0.7 })));
      dots.push(
        ...bigMark(
          patterns[mark],
          { x: right - size / 2, y: y - size / 2, w: size, h: size },
          on ? "blue" : "soft",
          index + 1,
        ),
      );
      labels.push({
        x: right + size / 2 + 12,
        y: y - 20,
        width: w - right - size / 2 - 20,
        text: (
          <>
            <b className={on ? "text-foreground font-semibold" : "font-semibold"}>{name}</b>
            <span className="block truncate">{note}</span>
          </>
        ),
      });
      return line;
    });
    return {
      dots,
      labels,
      soft: 0.4,
      paint: (put, now) => {
        if (lit.length === 0) return;
        const line = lines[lit[Math.floor(idle(now) / TURN) % lit.length]!]!;
        const e = (idle(now) % TURN) / FLIGHT;
        for (let tail = 0; tail < 9; tail++) {
          const t = e - tail * 0.035;
          if (t <= 0 || t > 1) continue;
          const dot = line[Math.round(smooth(t) * (line.length - 1))]!;
          put(dot.x, dot.y, (small ? 3 : 4.4) * (1 - tail * 0.09), "blue");
        }
      },
    };
  };
