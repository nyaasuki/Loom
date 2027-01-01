import type { ReactNode } from "react";
import { move } from "@/lib/groups.ts";
import { Button } from "./basics";
import { Icon } from "./icon";

export type OrderedItem = { id: string; name: string; icon?: string; detail?: ReactNode };

/** Buttons instead of dragging, so it also works with a keyboard and on phones. */
export function OrderedList({
  label,
  items,
  onOrder,
  onRemove,
}: {
  label: string;
  items: readonly OrderedItem[];
  onOrder: (ids: string[]) => void;
  onRemove?: (id: string) => void;
}) {
  const ids = items.map((item) => item.id);
  return (
    <ol aria-label={label} className="border-line divide-line divide-y rounded-md border">
      {items.map(({ id, name, icon, detail }, index) => (
        <li key={id} className="flex items-center gap-2 py-1.5 pr-1 pl-3">
          <span className="text-muted w-5 shrink-0 tabular-nums">{index + 1}</span>
          <Icon icon={icon ?? ""} name={name} />
          <div className="min-w-0 flex-1">
            <div className="break-words">{name}</div>
            {detail}
          </div>
          <Button
            tone="quiet"
            aria-label={`上移 ${name}`}
            disabled={index === 0}
            onClick={() => onOrder(move(ids, index, index - 1))}
          >
            上移
          </Button>
          <Button
            tone="quiet"
            aria-label={`下移 ${name}`}
            disabled={index === items.length - 1}
            onClick={() => onOrder(move(ids, index, index + 1))}
          >
            下移
          </Button>
          {onRemove ? (
            <Button tone="quiet" aria-label={`移除 ${name}`} onClick={() => onRemove(id)}>
              移除
            </Button>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
