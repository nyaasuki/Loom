import { Outlet } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { field } from "@/dots/field.ts";

/** Holds the one field of dots under every page, so that dots can fly from one page to the next. */
export function Ground() {
  const root = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLCanvasElement>(null);
  const front = useRef<HTMLCanvasElement>(null);
  useEffect(() => field.attach(root.current!, page.current!, front.current!), []);
  return (
    <div ref={root} className="relative min-h-dvh">
      <canvas ref={page} aria-hidden="true" className="pointer-events-none absolute top-0 left-0 z-[1]" />
      <Outlet />
      <canvas ref={front} aria-hidden="true" className="pointer-events-none fixed inset-0 z-60" />
    </div>
  );
}
