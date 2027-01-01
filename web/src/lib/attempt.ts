import { useRef } from "react";

/**
 * A key that only changes when what it stands for does.
 * A retry after a lost response sends the same key again, so nothing is credited twice.
 */
export function useAttempt(...parts: readonly unknown[]): string {
  const made = useRef<{ for: string; key: string } | null>(null);
  const wanted = JSON.stringify(parts);
  if (made.current?.for !== wanted) made.current = { for: wanted, key: crypto.randomUUID() };
  return made.current.key;
}
