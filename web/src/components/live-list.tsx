import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { field } from "@/dots/field.ts";
import { Glyph } from "@/dots/glyph.tsx";
import { loadingMarks, useTurning } from "@/dots/use-field.ts";
import type { Request } from "@/lib/data";
import { failureKind } from "@/lib/failures.ts";
import { clock, money } from "@/lib/format";

/** The newest requests. A new one comes in from the left and pushes the others down. */
export function LiveList({
  items,
  empty,
  title,
  lead,
}: {
  items: readonly Request[] | null;
  empty: ReactNode;
  title: (item: Request) => ReactNode;
  lead?: (item: Request) => ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  const first = useRef<string | null>(null);
  const top = items?.[0]?.id ?? null;
  useLayoutEffect(() => {
    const before = first.current;
    first.current = top;
    if (!before || before === top || field.calm) return;
    [...(list.current?.children ?? [])].forEach((row, index) =>
      row.animate(
        index === 0
          ? [
              { opacity: 0, translate: "-30px 0" },
              { opacity: 1, translate: "0" },
            ]
          : [{ translate: "0 -58px" }, { translate: "0" }],
        { duration: 600, easing: "cubic-bezier(.16,1,.3,1)" },
      ),
    );
  }, [top]);
  if (!items) return <p className="text-muted-foreground py-4">正在读取最近的请求。</p>;
  if (items.length === 0) return <p className="text-muted-foreground border-t py-5">{empty}</p>;
  return (
    <ul ref={list} className="overflow-hidden">
      {items.map((item) => (
        <li key={item.id} className="grid min-h-[58px] grid-cols-[auto_1fr_auto] items-center gap-3 border-t py-2">
          {lead ? lead(item) : <Outcome item={item} fresh={item.id === top} />}
          <span className="min-w-0 leading-snug">
            <span className="block truncate">{title(item)}</span>
            <span className="text-muted-foreground block text-sm">{clock(item.at)}</span>
          </span>
          <span className={item.failed ? "text-destructive text-right" : "text-right"}>
            {item.failed ? failureText(item) : money(item.spend)}
          </span>
        </li>
      ))}
    </ul>
  );
}

const refused: Readonly<Record<string, string>> = { BudgetExceededError: "余额用完", budget_exceeded: "余额用完" };
export const failureText = (item: Request) => refused[item.error?.kind ?? ""] ?? failureKind(item.error?.kind ?? null);

/** Turns for a moment before it settles on a tick or a cross. */
function Outcome({ item, fresh }: { item: Request; fresh: boolean }) {
  const [settled, setSettled] = useState(!fresh);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), 900);
    return () => clearTimeout(timer);
  }, []);
  const mark = useTurning(!settled, loadingMarks, 110, item.failed ? "cross" : "check");
  return (
    <span className={settled && item.failed ? "text-destructive" : "text-brand"}>
      <Glyph mark={mark} size={16} />
    </span>
  );
}
