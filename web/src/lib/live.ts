import { useCallback, useEffect, useRef, useState } from "react";
import { latestRequests, type Request, type Scope } from "./data";

const EVERY = 2_500;
/** Requests reach the log in groups every ten seconds or so. They are shown one after another instead of all at once. */
const SPREAD = 8_000;

/** The newest requests, which keep coming. onArrive hears of each one that is new since the page opened. */
export function useLive(scope: Scope, keep: number, onArrive?: (item: Request) => void) {
  const [items, setItems] = useState<readonly Request[] | null>(null);
  const heard = useRef(onArrive);
  heard.current = onArrive;
  const arrive = useCallback(
    (item: Request) => {
      setItems((before) => [item, ...(before ?? [])].slice(0, keep));
      heard.current?.(item);
    },
    [keep],
  );
  useEffect(() => {
    let cursor: string | null = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const waiting: Request[] = [];
    let release: ReturnType<typeof setTimeout> | null = null;
    const next = () => {
      const item = waiting.shift();
      if (item) arrive(item);
      release = waiting.length > 0 ? setTimeout(next, Math.min(900, SPREAD / waiting.length)) : null;
    };
    const ask = async () => {
      if (!document.hidden)
        try {
          const first = cursor === null;
          const found = await latestRequests(scope, cursor, first ? keep : 200);
          if (stopped) return;
          cursor = found.cursor ?? cursor;
          if (first) setItems(found.items.toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at)));
          else {
            waiting.push(...found.items.toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at)));
            if (waiting.length > 400) waiting.splice(0, waiting.length - 400);
            release ??= setTimeout(next, 0);
          }
        } catch {
          // The next round tries again. Everything else on the page reports its own errors.
        }
      if (!stopped) timer = setTimeout(ask, EVERY);
    };
    void ask();
    return () => {
      stopped = true;
      clearTimeout(timer);
      if (release) clearTimeout(release);
    };
  }, [scope, keep, arrive]);
  return items;
}
