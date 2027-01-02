import { field, idle, isNarrow, type Scene } from "@/dots/field.ts";
import type { Outline } from "@/dots/halftone.ts";
import { palette } from "@/dots/palette.ts";
import { clamp, type Dot, smooth } from "@/dots/pool.ts";

export type Node = {
  id: string;
  /** Stays the same when the order changes, so that dots know which icon they belong to. */
  g: number;
  outline: Outline;
  down: boolean;
  /** How many requests came here in the last week. */
  passed: number;
};
export type Place = readonly [x: number, y: number];
export type Plan = { upright: boolean; key: Place; keySize: number; size: number; at: readonly Place[] };

const LEG = 0.5;
const KEY = 0;
const ICON = 10;
const EDGE = 4000;
export const iconGroup = (g: number) => ICON + g;

/** Where the key and the icons stand: in a row, or one under another on phones. */
export function planLine(w: number, h: number, count: number): Plan {
  const upright = isNarrow();
  if (upright)
    return {
      upright,
      key: [78, 50],
      keySize: 46,
      size: 74,
      at: Array.from({ length: count }, (_, i) => [78, 158 + i * 124]),
    };
  const y = h * 0.46;
  const wide = w - 220;
  return {
    upright,
    key: [86, y],
    keySize: 62,
    size: clamp((wide / Math.max(count, 2)) * 0.46, 46, 122),
    at: Array.from({ length: count }, (_, i) => [
      190 + wide * (count === 1 ? 0.46 : (i + 0.5) / Math.max(count, 2)),
      y,
    ]),
  };
}
export const lineHeight = (count: number) => (isNarrow() ? 158 + Math.max(1, count) * 124 : null);

type Packet = {
  start: number;
  stops: readonly { id: string; bad: boolean }[];
  at: readonly number[];
  end: number;
  answered: boolean;
  done: Set<number>;
  home: boolean;
  onHome: () => void;
};

/** What moves along a line. It outlives the picture, which is made anew when the order changes. */
export class Travel {
  packets: Packet[] = [];
  drag: { id: string; x: number; y: number } | null = null;
  readonly hits = new Map<string, { at: number; bad: boolean }>();
  homeAt = -1e9;

  /** onHome runs when the answer is back at the key, or when the last group has failed. */
  send(stops: Packet["stops"], answered: boolean, onHome: () => void) {
    if (field.calm || stops.length === 0 || this.packets.length > 12) {
      onHome();
      return;
    }
    let end = 0;
    const at = stops.map(({ bad }) => {
      const here = end;
      end += LEG + (bad ? 0.45 : 0.25);
      return here;
    });
    this.packets.push({ start: performance.now(), stops, at, end, answered, done: new Set(), home: false, onHome });
  }

  clear() {
    for (const packet of this.packets) if (!packet.home) packet.onHome();
    this.packets = [];
    this.hits.clear();
  }
}

export function linePicture(plan: Plan, mark: Outline, nodes: readonly Node[], travel: Travel): Scene {
  const { upright, key, keySize, size, at } = plan;
  const dots: Dot[] = mark.map(([x, y, r]) => ({
    x: key[0] + x * keySize,
    y: key[1] + y * keySize,
    r: r * keySize,
    c: "ink",
    g: KEY,
    s: Math.hypot(x, y),
  }));
  const most = Math.max(1, ...nodes.map((node) => node.passed));
  const places = new Map<string, Place>();
  const half = size / 2 + 14;
  let before = { x: key[0], y: key[1], half: keySize / 2 + 14 };
  nodes.forEach((node, index) => {
    const [x, y] = at[index]!;
    places.set(node.id, [x, y]);
    for (const [dx, dy, r] of node.outline)
      dots.push({
        x: x + dx * size,
        y: y + dy * size,
        r: r * size,
        c: node.down ? "coral" : "ink",
        g: iconGroup(node.g),
        s: Math.hypot(dx, dy),
      });
    const length = (upright ? y - before.y : x - before.x) - before.half - half;
    const steps = Math.max(2, Math.floor(length / 8));
    const thick = 1.4 + 2.4 * Math.sqrt(node.passed / most);
    const g = EDGE + index;
    for (let step = 0; step <= steps; step++) {
      const along = before.half + (length * step) / steps;
      dots.push({
        x: upright ? x : before.x + along,
        y: upright ? before.y + along : y,
        r: thick,
        c: "dim",
        g,
        s: step / steps,
      });
    }
    // The head of the arrow.
    for (const side of [-1, 1])
      for (const back of [1, 2])
        dots.push({
          x: upright ? x + side * back * 5 : x - half - back * 5,
          y: upright ? y - half - back * 5 : y + side * back * 5,
          r: thick,
          c: "dim",
          g,
          s: 1 - (back * 5) / length,
        });
    before = { x, y, half };
  });
  const byG = new Map(nodes.map((node) => [iconGroup(node.g), node]));

  return {
    dots,
    soft: 0.35,
    tick: (pool, i, now, look) => {
      const g = pool.g[i]!;
      if (g >= EDGE) {
        const index = g - EDGE;
        if (nodes[index - 1]?.down) look.c = palette.soft;
        for (const packet of travel.packets) {
          const begins = packet.stops.findIndex((stop) => stop.id === nodes[index]?.id);
          if (begins < 0) continue;
          const e = (now - packet.start) / 1000 - packet.at[begins]!;
          const away = pool.s[i]! - e / LEG;
          if (e <= 0 || e >= 1.1 || away >= 0 || away <= -0.5) continue;
          look.c = palette.blue;
          look.r *= 1 + (0.5 + away) * 0.8;
        }
        return;
      }
      if (g === KEY) {
        const e = (now - travel.homeAt) / 900;
        if (e <= 0 || e >= 1) return;
        look.c = palette.blue;
        look.r *= 1 + (1 - e) * 0.45;
        return;
      }
      const node = byG.get(g);
      if (!node) return;
      if (travel.drag?.id === node.id) {
        look.x += travel.drag.x;
        look.y += travel.drag.y;
        look.r *= 1.1;
        look.c = palette.blue;
        return;
      }
      if (node.down) {
        look.c = Math.sin(idle(now) * 0.002 + pool.s[i]! * 5) > 0.2 ? palette.coral : palette.dim;
        look.r *= 0.8;
      }
      const hit = travel.hits.get(node.id);
      const e = hit ? (now - hit.at) / 1000 : -1;
      if (hit && e > 0 && e < (hit.bad ? 1 : 1.3)) {
        if (hit.bad) {
          look.c = palette.coral;
          look.x += Math.sin(now * 0.07) * 5 * Math.max(0, 0.5 - e);
          look.y += (e * e * 9 * ((i * 7) % 5)) / 3;
          look.r *= 1 - 0.25 * e;
        } else {
          const wave = 1 - Math.abs(e * 1.1 - pool.s[i]! * 1.6) * 3;
          look.c = palette.blue;
          if (wave > 0) look.r *= 1 + wave * 0.5;
        }
      } else if (!node.down) look.r *= 1 + 0.05 * Math.sin(idle(now) * 0.0022 - pool.s[i]! * 8 - g);
    },
    paint: (put, now) => {
      travel.packets = travel.packets.filter((packet) => now - packet.start < (packet.end + 1.4) * 1000);
      for (const packet of travel.packets) {
        const time = (now - packet.start) / 1000;
        packet.stops.forEach(({ id, bad }, index) => {
          const e = (time - packet.at[index]!) / LEG;
          const to = places.get(id);
          const last = packet.stops[index - 1];
          const from = last ? places.get(last.id) : key;
          if (!to || !from) return;
          if (e >= 1 && !packet.done.has(index)) {
            packet.done.add(index);
            travel.hits.set(id, { at: now, bad });
          }
          if (e < 0 || e > 1.4) return;
          const gone = last ? half : keySize / 2 + 12;
          const forward = upright ? Math.sign(to[1] - from[1]) || 1 : Math.sign(to[0] - from[0]) || 1;
          for (let tail = 0; tail < 8; tail++) {
            const t = e - tail * 0.05;
            if (t < 0 || t > 1) continue;
            const axis = upright ? 1 : 0;
            const begin = from[axis] + gone * forward;
            const along = begin + (to[axis] - half * forward - begin) * smooth(t);
            put(upright ? to[0] : along, upright ? along : to[1], 6 * (1 - tail * 0.1), "blue");
          }
        });
        const over = time - packet.end;
        if (!packet.answered) {
          if (over > 0 && !packet.home) {
            packet.home = true;
            packet.onHome();
          }
          continue;
        }
        // The answer travels back over the top of the line.
        const from = places.get(packet.stops.at(-1)!.id);
        const e = over / 0.8;
        if (!from || e <= 0) continue;
        const lift = upright ? 52 : Math.min(h(plan), size * 0.6 + 70);
        const start: Place = upright ? [from[0] - half + 6, from[1]] : [from[0], from[1] - half + 6];
        const goal: Place = upright ? [key[0] - keySize / 2 - 4, key[1]] : [key[0], key[1] - keySize / 2 - 8];
        for (let tail = 0; tail < 14; tail++) {
          const t = e - tail * 0.022;
          if (t < 0 || t > 1) continue;
          const u = smooth(t);
          const v = 1 - u;
          const bend = (a: number, b: number, off: number) =>
            v ** 3 * a + 3 * v * v * u * (a - off) + 3 * v * u * u * (b - off) + u ** 3 * b;
          put(
            bend(start[0], goal[0], upright ? lift - 24 : 0),
            bend(start[1], goal[1], upright ? 0 : lift),
            3.6 * (1 - tail * 0.05),
            "blue",
          );
        }
        if (e >= 1 && !packet.home) {
          packet.home = true;
          travel.homeAt = now;
          packet.onHome();
        }
      }
    },
  };
}

/** How high an answer may fly without leaving the panel. */
const h = (plan: Plan) => Math.max(40, (plan.key[1] - 20) * 1.3);
