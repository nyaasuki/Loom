/** Tags on the left, groups in the middle, channels on the right, and a strand wherever two belong together. */
import type { ReactNode } from "react";
import { idle, isNarrow } from "@/dots/field.ts";
import { palette } from "@/dots/palette.ts";
import { clamp, type Dot } from "@/dots/pool.ts";
import { strand } from "@/dots/shapes.ts";
import type { Draw, Label } from "@/dots/stage.tsx";

export type Middle = {
  name: string;
  label: ReactNode;
  tip: string;
  ratio: number;
  /** Users may choose it. */
  open: boolean;
  enabled: boolean;
  tags: readonly string[];
  channels: readonly string[];
};
export type Right = { id: string; label: ReactNode; enabled: boolean };

/** Ten dots are a ratio of one. */
const ONE = 10;
const MOST = 20;

export const groupMap =
  (tags: readonly { name: string; label: ReactNode }[], groups: readonly Middle[], channels: readonly Right[]): Draw =>
  ({ w, h }, focus) => {
    const small = isNarrow();
    const margin = small ? 14 : 40;
    const high = h - margin * 2;
    const at = (index: number, count: number) => margin + (high * (index + 0.5)) / Math.max(1, count);
    const gap = small ? 6 : 8;
    const left = margin + (small ? 30 : 118);
    const middle = w * (small ? 0.4 : 0.42);
    const right = w - margin - (small ? 76 : 170);
    const dot = small ? 3.2 : 6.8;
    const dots: Dot[] = [];
    const labels: Label[] = [
      ...tags.map((tag, index) => ({
        x: margin,
        y: at(index, tags.length) - 11,
        text: tag.label,
        width: left - margin + (small ? 4 : 0),
      })),
      ...channels.map((channel, index) => ({
        x: right + 12,
        y: at(index, channels.length) - 14,
        text: channel.label,
        width: w - right - 20,
      })),
    ];
    const nameWide = small ? 92 : 210;
    groups.forEach((group, g) => {
      const y = at(g, groups.length);
      labels.push({ x: middle, y: y - (small ? 22 : 30), text: group.label, width: nameWide });
      const lit = clamp(Math.round(group.ratio * ONE), 0, MOST);
      for (let place = 0; place < Math.max(lit, ONE); place++)
        dots.push({
          x: middle + (place + 0.5) * dot,
          y: y + 9,
          r: place < lit ? dot * 0.42 : 1,
          c: place >= lit || !group.enabled ? "dim" : group.open ? "blue" : "ink",
          g,
          s: place / MOST,
        });
      const faint = (list: Dot[], on: boolean) => (on ? list : list.map((item) => ({ ...item, r: 0.7 })));
      const end = middle + Math.max(Math.max(lit, ONE) * dot, small ? 0 : 150) + 10;
      tags.forEach((tag, index) => {
        if (group.tags.includes(tag.name))
          dots.push(...faint(strand([left, at(index, tags.length)], [middle - 10, y], gap, g), group.enabled));
      });
      channels.forEach((channel, index) => {
        if (group.channels.includes(channel.id))
          dots.push(
            ...faint(
              strand([end, y + 4], [right, at(index, channels.length)], gap, g),
              group.enabled && channel.enabled,
            ),
          );
      });
    });
    const row = high / Math.max(1, groups.length);
    return {
      dots,
      labels,
      soft: 0.4,
      hit: (x, y) => {
        const g = Math.floor((y - margin) / row);
        const group = groups[g];
        return group && x > middle - 20 && x < middle + nameWide ? { g, tip: group.tip } : null;
      },
      tick: (pool, i, now, look) => {
        const g = pool.g[i]!;
        const wave = 0.5 + 0.5 * Math.sin(pool.s[i]! * 7 - idle(now) * 0.003 - g);
        if (focus.g >= 0) {
          if (g === focus.g) {
            look.c = palette.blue;
            look.r = Math.max(look.r, 1.7) * (1 + wave * 0.35);
          } else look.r *= 0.5;
        } else if (pool.toR[i]! < 1.6 && wave > 0.93) {
          look.c = palette.soft;
          look.r *= 1.35;
        }
      },
    };
  };
