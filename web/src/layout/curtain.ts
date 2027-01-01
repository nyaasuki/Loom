import { field } from "@/dots/field.ts";

/** Changes the page behind a curtain of dots that grows out of an element, for signing in and out. */
export function behindCurtain(from: Element | null, change: () => void): Promise<void> {
  const bounds = from?.getBoundingClientRect();
  if (!bounds) return field.cover(window.innerWidth / 2, window.innerHeight / 2, change);
  return field.cover(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2, change);
}
