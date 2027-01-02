/** A list whose rows people drag into order by a handle, or move with the arrow keys while the handle has focus. */
import {
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { field } from "@/dots/field.ts";
import { landing, move } from "@/lib/groups.ts";

type Row = { element: HTMLElement; id: string; top: number; height: number };
type Drag = {
  rows: Row[];
  from: number;
  to: number;
  pointer: number;
  /** Where the pointer took hold, in page coordinates, and where in the window it is now. */
  held: number;
  y: number;
  frame: number;
  stop: () => void;
};

/** Near the edge of the window the page scrolls along. The navigation covers that much of it. */
const EDGE = 100;
const GLIDE = { duration: 420, easing: "cubic-bezier(.16,1,.3,1)" };

/**
 * Put `list` on the ul, `row(id)` on each li and `handle(id)` on a button in it. `onSort` gets every id in the new
 * order. Until the promise it returns has settled, `order` keeps the new order.
 */
export function useSortable(ids: readonly string[], onSort: (ids: readonly string[]) => Promise<unknown>) {
  const list = useRef<HTMLUListElement>(null);
  const [draft, setDraft] = useState<readonly string[] | null>(null);
  const [landed, land] = useState(0);
  const places = useRef(new Map<string, number>());
  const shown = useRef("");
  const drag = useRef<Drag | null>(null);
  const order = draft ? [...draft.filter((id) => ids.includes(id)), ...ids.filter((id) => !draft.includes(id))] : ids;

  const rows = useCallback(
    () =>
      [...(list.current?.children ?? [])].flatMap((child): Row[] => {
        const element = child as HTMLElement;
        const { id } = element.dataset;
        return id ? [{ element, id, top: element.offsetTop, height: element.offsetHeight }] : [];
      }),
    [],
  );

  // Rows glide to their new places, from wherever they were let go.
  useLayoutEffect(() => {
    if (drag.current) return;
    const now = new Map<string, number>();
    const key = `${landed} ${order.join()}`;
    const same = key === shown.current;
    shown.current = key;
    for (const { element, id, top } of rows()) {
      now.set(id, top);
      if (same) continue;
      const last = places.current.get(id);
      const lower = () => delete element.dataset.held;
      if (last === undefined || Math.abs(last - top) < 1 || field.calm) {
        lower();
        continue;
      }
      element.animate([{ translate: `0 ${last - top}px` }, { translate: "0 0" }], GLIDE).onfinish = lower;
    }
    places.current = now;
  });
  useEffect(() => () => drag.current?.stop(), []);

  const sort = (next: readonly string[]) => {
    setDraft(next);
    const settled = () => setDraft((now) => (now === next ? null : now));
    onSort(next).then(settled, settled);
  };

  const follow = () => {
    const now = drag.current;
    if (!now) return;
    const own = now.rows[now.from]!;
    const last = now.rows[now.rows.length - 1]!;
    const wanted = now.y + window.scrollY - now.held;
    const by = Math.max(now.rows[0]!.top - own.top, Math.min(last.top + last.height - own.height - own.top, wanted));
    now.to = landing(now.rows, now.from, by);
    now.rows.forEach(({ element }, index) => {
      const down = index >= now.to && index < now.from;
      const up = index > now.from && index <= now.to;
      element.style.transition = index === now.from ? "none" : field.calm ? "none" : "translate 260ms ease-out";
      element.style.translate = `0 ${index === now.from ? by : down ? own.height : up ? -own.height : 0}px`;
    });
  };

  const scroll = () => {
    const now = drag.current;
    if (!now) return;
    const over = now.y < EDGE ? now.y - EDGE : Math.max(0, now.y - window.innerHeight + EDGE);
    if (over !== 0) {
      window.scrollBy({ top: over * 0.14, behavior: "instant" });
      follow();
    }
    now.frame = requestAnimationFrame(scroll);
  };

  const drop = (keep: boolean) => {
    const now = drag.current;
    if (!now) return;
    now.stop();
    const seen = now.rows.map(({ element }) => element.getBoundingClientRect().top);
    for (const { element } of now.rows) element.style.transition = element.style.translate = "";
    places.current = new Map(
      now.rows.map(({ element, id }, index) => [
        id,
        element.offsetTop + seen[index]! - element.getBoundingClientRect().top,
      ]),
    );
    flushSync(() => {
      if (keep && now.to !== now.from)
        sort(
          move(
            now.rows.map(({ id }) => id),
            now.from,
            now.to,
          ),
        );
      land((before) => before + 1);
    });
  };

  const handle = (id: string) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || drag.current) return;
      const all = rows();
      const from = all.findIndex((row) => row.id === id);
      if (from < 0 || all.length < 2) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const escape = (press: globalThis.KeyboardEvent) => press.key === "Escape" && drop(false);
      window.addEventListener("keydown", escape);
      const now: Drag = {
        rows: all,
        from,
        to: from,
        pointer: event.pointerId,
        held: event.clientY + window.scrollY,
        y: event.clientY,
        frame: requestAnimationFrame(scroll),
        stop: () => {
          cancelAnimationFrame(now.frame);
          window.removeEventListener("keydown", escape);
          drag.current = null;
        },
      };
      drag.current = now;
      for (const { element } of all) {
        delete element.dataset.held;
        for (const animation of element.getAnimations()) animation.cancel();
      }
      all[from]!.element.dataset.held = "";
    },
    onPointerMove: (event: PointerEvent) => {
      if (drag.current?.pointer !== event.pointerId) return;
      drag.current.y = event.clientY;
      follow();
    },
    onPointerUp: (event: PointerEvent) => drag.current?.pointer === event.pointerId && drop(true),
    onPointerCancel: () => drop(false),
    onLostPointerCapture: () => drop(false),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
      if (!step || drag.current) return;
      event.preventDefault();
      const at = order.indexOf(id);
      if (at + step < 0 || at + step >= order.length) return;
      const button = event.currentTarget;
      flushSync(() => sort(move(order, at, at + step)));
      // Moving the row in the page takes the focus away.
      button.focus({ preventScroll: true });
      button.scrollIntoView({ block: "nearest" });
    },
  });
  return { list, order, handle };
}
