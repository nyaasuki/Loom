import type { ReactNode } from "react";
import { idle, isNarrow } from "@/dots/field.ts";
import { palette } from "@/dots/palette.ts";
import type { Dot } from "@/dots/pool.ts";
import { strand } from "@/dots/shapes.ts";
import type { Draw, Label } from "@/dots/stage.tsx";

/** Someone who sends requests, and a model that answers them. */
export type Caller = { id: string; name: string; tip: string; out: boolean };
export type Target = { id: string; label: ReactNode };
type Packet = { from: string; to: string; bad: boolean; start: number; at: number };

/** More people than this get one dot each instead of a name. */
export const NAMED = 7;
const LOOM =
  "000110011000000110011000111111111111111111111111000110011000000110011000111111111111111111111111000110011000000110011000";
const HUB = 90;
const OUT = 20;
const CROWD = 100;

/** The requests that are on their way. It lives outside the picture, so that a new picture does not lose them. */
export class Flow {
  packets: Packet[] = [];
  readonly hot = new Map<string, number>();
  /** How long before its strand a request starts, which depends on where its caller's dot is. */
  lead: (from: string) => number = () => 0;
  /** Where the caller's dot is in the panel. Null while callers are listed by name. */
  spot: (from: string) => readonly [number, number] | null = () => null;

  send(from: string, to: string, bad: boolean, now: number) {
    this.packets = this.packets.filter((packet) => now - packet.at < 2600);
    if (this.packets.length > 60) return;
    this.packets.push({ from, to, bad, start: now, at: now + this.lead(from) });
    this.hot.set(from, now);
  }
}

/** callers come with the biggest first. Everyone past NAMED stands in a crowd, the biggest closest to the middle. */
export const traffic =
  (callers: readonly Caller[], targets: readonly Target[], flow: Flow): Draw =>
  ({ w, h }, focus) => {
    const small = isNarrow();
    const many = callers.length > NAMED;
    const margin = small ? 14 : 36;
    const high = h - margin * 2;
    const leftSide = many ? (small ? 112 : 0) : small ? 62 : 120;
    const rightSide = small ? 104 : 150;
    const cx = small ? margin + leftSide + (w - margin * 2 - leftSide - rightSide) / 2 : w / 2;
    const cy = h / 2;
    const gap = small ? 5.5 : 7.4;
    const unit = small ? 4.4 : 9.2;
    const reach = unit * 7.4;
    const dots: Dot[] = [];
    const labels: Label[] = [];
    [...LOOM].forEach((bit, index) => {
      const [x, y] = [(index % 12) - 5.5, Math.floor(index / 12) - 4.5];
      const lit = bit === "1";
      dots.push({
        x: cx + x * unit,
        y: cy + y * unit,
        r: lit ? unit * 0.45 : 1.2,
        c: lit ? "ink" : "dim",
        g: HUB,
        s: Math.hypot(x, y),
      });
    });

    const lanes = new Map<string, number>();
    let crowd: null | {
      per: number;
      count: number;
      size: number;
      edge: number;
      at: (dot: number) => readonly [number, number];
      laneY: (lane: number) => number;
      dotOf: Map<string, number>;
    } = null;
    if (many) {
      const wide = cx - reach - (small ? 26 : 150) - margin;
      const tall = high - (small ? 20 : 0);
      const least = small ? 5 : 6;
      let size = Math.min(small ? 20 : 34, Math.sqrt((wide * tall) / callers.length) * 1.02);
      while (size > least && Math.floor(wide / size) * Math.floor(tall / size) < callers.length) size -= 0.1;
      size = Math.max(size, least);
      const rows = Math.max(1, Math.floor(tall / size));
      const per = Math.ceil(callers.length / (rows * Math.max(1, Math.floor(wide / size))));
      const count = Math.ceil(callers.length / per);
      const right = margin + Math.ceil(count / rows) * size;
      const upper = margin + (tall - rows * size) / 2;
      const laneCount = Math.min(rows, 11);
      const at = (dot: number) =>
        [right - (Math.floor(dot / rows) + 0.5) * size, upper + ((dot % rows) + 0.5) * size] as const;
      const laneY = (lane: number) => upper + ((lane + 0.5) / laneCount) * rows * size;
      const edge = right + (small ? 5 : 12);
      const dotOf = new Map(callers.map((caller, index) => [caller.id, Math.floor(index / per)]));
      callers.forEach((caller, index) =>
        lanes.set(caller.id, Math.floor((((Math.floor(index / per) % rows) + 0.5) / rows) * laneCount)),
      );
      for (let dot = 0; dot < count; dot++) {
        const [x, y] = at(dot);
        const rank = dot / count;
        const out = callers.slice(dot * per, dot * per + per).some((caller) => caller.out);
        dots.push({
          x,
          y,
          r: size * (0.42 - 0.26 * rank),
          c: out ? "coral" : rank > 0.86 ? "dim" : "ink",
          g: CROWD + dot,
          s: rank,
        });
      }
      for (let lane = 0; lane < laneCount; lane++)
        dots.push(...strand([edge, laneY(lane)], [cx - reach, cy], gap, lane));
      crowd = { per, count, size, edge, at, laneY, dotOf };
    } else
      callers.forEach((caller, index) => {
        const y = margin + (high * (index + 0.5)) / callers.length;
        lanes.set(caller.id, index);
        labels.push({ x: margin, y: y - 10, text: caller.name, width: leftSide - 8 });
        dots.push(...strand([margin + leftSide, y], [cx - reach, cy], gap, index));
      });
    const goals = new Map(targets.map((target, index) => [target.id, OUT + index]));
    targets.forEach((target, index) => {
      const y = margin + (high * (index + 0.5)) / targets.length;
      labels.push({ x: w - margin, y: y - 10, text: target.label, align: "end", width: rightSide - 8 });
      dots.push(...strand([cx + reach, cy], [w - margin - rightSide, y], gap, OUT + index));
    });

    flow.lead = (from) => {
      const dot = crowd?.dotOf.get(from);
      return crowd && dot !== undefined ? 260 + (crowd.edge - crowd.at(dot)[0]) * 1.1 : 0;
    };
    flow.spot = (from) => {
      const dot = crowd?.dotOf.get(from);
      return crowd && dot !== undefined ? crowd.at(dot) : null;
    };
    const laneOf = (packet: Packet) => lanes.get(packet.from) ?? -1;
    const goalOf = (packet: Packet) => goals.get(packet.to) ?? OUT + targets.length - 1;
    const warm = (dot: number, now: number) => {
      if (!crowd) return 0;
      let heat = 0;
      for (const caller of callers.slice(dot * crowd.per, dot * crowd.per + crowd.per))
        heat = Math.max(heat, 1 - (now - (flow.hot.get(caller.id) ?? -1e9)) / 900);
      return heat;
    };
    return {
      dots,
      labels,
      soft: many ? 0.12 : 1,
      hit: (x, y) => {
        if (!crowd) return null;
        let best = -1;
        let far = Math.max(crowd.size * 0.8, 9);
        for (let dot = 0; dot < crowd.count; dot++) {
          const [a, b] = crowd.at(dot);
          const away = Math.hypot(x - a, y - b);
          if (away < far) [far, best] = [away, dot];
        }
        if (best < 0) return null;
        const group = callers.slice(best * crowd.per, best * crowd.per + crowd.per);
        const [first] = group;
        return { g: CROWD + best, tip: group.length > 1 ? `${first?.name}等 ${group.length} 人` : first?.tip };
      },
      paint: (put, now) => {
        if (!crowd) return;
        for (const packet of flow.packets) {
          const dot = crowd.dotOf.get(packet.from);
          if (dot === undefined) continue;
          const [x, y] = crowd.at(dot);
          const toY = crowd.laneY(laneOf(packet));
          const done = (now - packet.start) / Math.max(1, packet.at - packet.start);
          for (let tail = 0; tail < 7; tail++) {
            const t = done - tail * 0.055;
            if (t <= 0 || t > 1) continue;
            put(
              x + (crowd.edge - x) * t,
              y + (toY - y) * t * t * (3 - 2 * t),
              (small ? 2.6 : 4) * (1 - tail * 0.12),
              packet.bad ? "coral" : "blue",
            );
          }
        }
      },
      tick: (pool, i, now, look) => {
        const g = pool.g[i]!;
        if (g >= CROWD) {
          const heat = crowd ? warm(g - CROWD, now) : 0;
          const size = (crowd?.size ?? 10) * 0.3;
          const red = pool.tint[i] === "coral";
          if (heat > 0 || g === focus.g) {
            look.r = Math.max(look.r, size) * (1.35 + Math.max(0, heat) * 0.2);
            if (!red) look.c = palette.blue;
          } else look.r *= 1 + 0.1 * Math.sin(idle(now) * 0.002 - pool.s[i]! * 9);
          return;
        }
        if (g === HUB) {
          let glow = 0;
          for (const packet of flow.packets) {
            const since = now - packet.at - 800;
            if (since > 0 && since < 700)
              glow = Math.max(glow, (1 - since / 700) * Math.max(0, 1 - Math.abs(since / 45 - pool.s[i]!) / 2.5));
          }
          look.r *= 1 + glow * 0.25;
          if (glow > 0.15) look.c = palette.blue;
          return;
        }
        let best = 0;
        let color = look.c;
        for (const packet of flow.packets) {
          const since = now - packet.at;
          const t =
            laneOf(packet) === g ? since / 850 : goalOf(packet) === g && !packet.bad ? (since - 1100) / 850 : -1;
          if (t <= -0.1 || t >= 1.25) continue;
          const away = t - pool.s[i]!;
          const light = Math.max(0, away > 0 ? 1 - away * 5 : 1 + away * 30);
          if (light > best) [best, color] = [light, packet.bad ? palette.coral : palette.blue];
        }
        if (best <= 0.05) return;
        look.c = color;
        look.r += best * gap * 0.38;
      },
    };
  };
