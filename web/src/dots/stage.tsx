import { type PointerEvent, type ReactNode, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn.ts";
import { field, idle, type Scene } from "./field.ts";
import { patterns } from "./patterns.ts";
import type { Flight } from "./pool.ts";
import { bigMark, box } from "./shapes.ts";
import { useScene, useSize } from "./use-field.ts";

export type Label = { x: number; y: number; text: ReactNode; align?: "start" | "middle" | "end"; width?: number };
export type Hit = { g: number; tip?: string };
/** focus holds the thing under the pointer, or -1. tick can read it without a new render. */
export type Focus = { g: number };
export type Picture = Scene & { labels?: readonly Label[]; hit?: (x: number, y: number) => Hit | null };
export type Draw = (size: { w: number; h: number }, focus: Focus) => Picture;

const shifts = { start: "", middle: "-translate-x-1/2", end: "-translate-x-full" };

function waiting(w: number, h: number): Picture {
  return {
    dots: bigMark(patterns.loom, box(w, h, Math.max(20, h * 0.36)), "soft"),
    tick: (pool, i, now, look) => {
      look.r *= 1 + 0.4 * Math.sin(idle(now) * 0.005 - pool.s[i]! * 9);
    },
  };
}

/**
 * A panel whose picture is made of dots. draw may be null while its data loads. Wrap it in useCallback: a new function
 * means a new picture.
 */
export function Stage({
  label,
  draw,
  flight,
  grid = true,
  onPick,
  className = "",
  children,
}: {
  label: string;
  draw: Draw | null;
  flight?: Flight;
  grid?: boolean;
  onPick?: (g: number) => void;
  className?: string;
  children?: ReactNode;
}) {
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  const focus = useRef<Focus>({ g: -1 }).current;
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const picture = useMemo(
    () => (w === 0 || h === 0 ? null : draw ? draw({ w, h }, focus) : waiting(w, h)),
    [draw, w, h, focus],
  );
  useScene(ref, picture, grid, flight);

  const find = (event: PointerEvent | React.MouseEvent) => {
    const bounds = ref.current?.getBoundingClientRect();
    return (bounds && picture?.hit?.(event.clientX - bounds.left, event.clientY - bounds.top)) || null;
  };
  return (
    <div
      ref={ref}
      data-slot="stage"
      role="img"
      aria-label={label}
      className={cn("bg-secondary relative h-[clamp(260px,46vh,440px)] rounded-[24px]", className)}
      onPointerMove={(event) => {
        if (event.pointerType === "touch") return;
        const hit = find(event);
        focus.g = hit?.g ?? -1;
        setTip(hit?.tip ? { x: event.clientX, y: event.clientY, text: hit.tip } : null);
      }}
      onPointerLeave={() => {
        focus.g = -1;
        setTip(null);
      }}
      onClick={(event) => {
        field.ring(event.clientX, event.clientY, "blue", 1.3);
        const hit = find(event);
        focus.g = hit?.g ?? -1;
        if (hit) onPick?.(hit.g);
      }}
    >
      {picture?.labels?.map((item, index) => (
        <span
          key={index}
          className={cn(
            "text-muted-foreground pointer-events-none absolute z-[2] truncate text-sm leading-5 whitespace-nowrap",
            shifts[item.align ?? "start"],
          )}
          style={{ left: item.x, top: item.y, maxWidth: item.width }}
        >
          {item.text}
        </span>
      ))}
      {children}
      {tip ? <Tip {...tip} /> : null}
    </div>
  );
}

function Tip({ x, y, text }: { x: number; y: number; text: string }) {
  return (
    <span
      role="status"
      className="bg-primary text-primary-foreground pointer-events-none fixed top-0 left-0 z-30 rounded-[14px] px-3.5 py-2 text-sm whitespace-nowrap"
      style={{ translate: `min(${x + 16}px, calc(100vw - 100% - 12px)) ${y - 48}px` }}
    >
      {text}
    </span>
  );
}
