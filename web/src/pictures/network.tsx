/** Loom on the left and its channels on the right, with requests flying to one and, when it fails, on to the next. */
import type { ReactNode } from "react";
import { idle, isNarrow } from "@/dots/field.ts";
import type { Outline } from "@/dots/halftone.ts";
import { palette } from "@/dots/palette.ts";
import { type Dot, smooth } from "@/dots/pool.ts";
import { strand } from "@/dots/shapes.ts";
import type { Draw, Label } from "@/dots/stage.tsx";

export type Post = { id: string; outline: Outline; state: "up" | "down" | "off"; name: string; note: ReactNode };
type Leg = { id: string; bad: boolean };
type Packet = { start: number; legs: readonly Leg[] };

const LOOM =
  "000110011000000110011000111111111111111111111111000110011000000110011000111111111111111111111111000110011000000110011000";
const HUB = 900;
const ICON = 100;
const LEG = 620;
const GLOW = 500;

/** Requests on their way. It outlives the picture, which is made anew whenever a channel changes. */
export class Hops {
  packets: Packet[] = [];
  send(legs: readonly Leg[]) {
    if (legs.length > 0 && this.packets.length < 24) this.packets.push({ start: performance.now(), legs });
  }
}

export const network =
  (posts: readonly Post[], hops: Hops): Draw =>
  ({ w, h }) => {
    const small = isNarrow();
    const margin = small ? 16 : 40;
    const high = h - margin * 2;
    const unit = small ? 4 : 8;
    const hub = [margin + unit * 6, h / 2] as const;
    const row = high / Math.max(1, posts.length);
    const size = Math.min(small ? 32 : 54, row * 0.82);
    const nodeX = w - margin - (small ? 152 : 250);
    const edge = nodeX - size / 2 - 10;
    const dots: Dot[] = [...LOOM].map((bit, index) => {
      const [x, y] = [(index % 12) - 5.5, Math.floor(index / 12) - 4.5];
      const lit = bit === "1";
      return {
        x: hub[0] + x * unit,
        y: hub[1] + y * unit,
        r: lit ? unit * 0.45 : 1.1,
        c: lit ? "ink" : "dim",
        g: HUB,
        s: Math.hypot(x, y),
      };
    });
    const labels: Label[] = [];
    const places = new Map<string, readonly [number, number, number]>();
    posts.forEach((post, index) => {
      const y = margin + row * (index + 0.5);
      places.set(post.id, [nodeX, y, index]);
      for (const dot of strand([hub[0] + unit * 7.5, hub[1]], [edge, y], small ? 6 : 8, index))
        dots.push(post.state === "off" ? { ...dot, r: 0.7 } : dot);
      for (const [dx, dy, r] of post.outline)
        dots.push({
          x: nodeX + dx * size,
          y: y + dy * size,
          r: r * size,
          c: post.state === "off" ? "dim" : post.state === "down" ? "coral" : "ink",
          g: ICON + index,
          s: dx + 0.5,
        });
      const x = nodeX + size / 2 + (small ? 8 : 14);
      const two = row >= 40;
      labels.push({ x, y: y - (two ? 20 : 10), width: w - x - 8, text: <NameOf post={post} two={two} /> });
    });
    return {
      dots,
      labels,
      soft: 0.4,
      hit: (x, y) => {
        const index = posts.findIndex((post) => {
          const place = places.get(post.id)!;
          return x > place[0] - size && Math.abs(y - place[1]) < row / 2;
        });
        return index < 0 ? null : { g: ICON + index };
      },
      tick: (pool, i, now, look) => {
        const g = pool.g[i]!;
        if (g === HUB) {
          look.r *= 1 + 0.07 * Math.sin(idle(now) * 0.003 + pool.s[i]!);
          return;
        }
        if (g < ICON) return;
        const post = posts[g - ICON];
        if (!post) return;
        if (post.state === "down") look.r *= 0.9 + 0.12 * Math.sin(idle(now) * 0.005 + pool.s[i]! * 6);
        for (const packet of hops.packets)
          packet.legs.forEach((leg, place) => {
            if (leg.id !== post.id) return;
            const e = (now - packet.start - (place + 1) * LEG) / GLOW;
            if (e < 0 || e > 1) return;
            look.r *= 1 + (1 - e) * 0.4;
            look.c = leg.bad ? palette.coral : palette.blue;
          });
      },
      paint: (put, now) => {
        hops.packets = hops.packets.filter((packet) => now - packet.start < packet.legs.length * LEG + GLOW + 200);
        for (const packet of hops.packets)
          packet.legs.forEach((leg, place) => {
            const e = (now - packet.start - place * LEG) / LEG;
            const to = places.get(leg.id);
            const last = packet.legs[place - 1];
            const from = last ? places.get(last.id) : null;
            if (e <= 0 || e > 1.4 || !to || (last && !from)) return;
            for (let tail = 0; tail < 8; tail++) {
              const t = e - tail * 0.045;
              if (t <= 0 || t > 1) continue;
              const u = smooth(t);
              const [x, y] = from
                ? [edge - Math.sin(u * Math.PI) * (small ? 34 : 84), from[1] + (to[1] - from[1]) * u]
                : along([hub[0] + unit * 7.5, hub[1]], [edge, to[1]], u);
              put(x, y, (small ? 3 : 4.4) * (1 - tail * 0.1), leg.bad && t > 0.8 ? "coral" : "blue");
            }
          });
      },
    };
  };

function along([x1, y1]: readonly [number, number], [x2, y2]: readonly [number, number], t: number) {
  const u = 1 - t;
  const middle = (x1 + x2) / 2;
  return [
    u ** 3 * x1 + 3 * u * u * t * middle + 3 * u * t * t * middle + t ** 3 * x2,
    u ** 3 * y1 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y2,
  ] as const;
}

const NameOf = ({ post, two }: { post: Post; two: boolean }) => (
  <>
    <b className={post.state === "off" ? "font-semibold" : "text-foreground font-semibold"}>{post.name}</b>
    {two ? <span className="block truncate">{post.note}</span> : null}
  </>
);
