import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { field, type Scene } from "./field.ts";
import type { PatternName } from "./patterns.ts";
import type { Flight } from "./pool.ts";

export const useCalm = (): boolean => useSyncExternalStore(field.onMotion, () => field.calm);

export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const [w, h] = [element.clientWidth, element.clientHeight];
      setSize((before) => (before.w === w && before.h === h ? before : { w, h }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

/** Shows a scene on an element for as long as it is mounted. Keep the scene object stable between changes. */
export function useScene(ref: React.RefObject<HTMLElement | null>, scene: Scene | null, grid = false, flight?: Flight) {
  const id = useRef<number | null>(null);
  const latest = useRef(flight);
  latest.current = flight;
  useLayoutEffect(() => {
    if (!ref.current || !scene) return;
    if (id.current === null) id.current = field.add(ref.current, scene, grid, latest.current);
    else field.change(id.current, scene, latest.current);
  }, [ref, scene, grid]);
  useEffect(() => {
    // Strict mode mounts twice, and the second mount has to add the scene again.
    if (id.current === null && ref.current && scene) id.current = field.add(ref.current, scene, grid, latest.current);
    return () => {
      if (id.current !== null) field.remove(id.current);
      id.current = null;
    };
    // Only mounting and unmounting count here. Changes go through the effect above.
  }, []);
  return id;
}

/** Swaps marks in turn while something is going on. */
export function useTurning(on: boolean, marks: readonly PatternName[], ms: number, rest: PatternName): PatternName {
  const [step, setStep] = useState(0);
  const calm = useCalm();
  useEffect(() => {
    if (!on || calm) return;
    const timer = setInterval(() => setStep((before) => before + 1), ms);
    return () => clearInterval(timer);
  }, [on, calm, ms]);
  return on && !calm ? marks[step % marks.length] ?? rest : rest;
}

export const loadingMarks = ["turn0", "turn1", "turn2", "turn3"] as const;

/** Runs a function every so often, but not while the tab is hidden. */
export function useEvery(ms: number, run: () => void) {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const timer = setInterval(() => document.hidden || latest.current(), ms);
    return () => clearInterval(timer);
  }, [ms]);
}

/** A value that other code can read later without asking for a new render. */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  ref.current = value;
  return useCallback(() => ref.current, []);
}
