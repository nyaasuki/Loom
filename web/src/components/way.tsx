import type { Request, Stop } from "@/lib/data";
import { failureKind } from "@/lib/failures.ts";
import { cn } from "@/lib/cn.ts";
import { Icon } from "@/ui/icon";

export type Named = { id: string; name: string; icon: string };

export const resultText = (stop: Stop) =>
  stop.result === "answered" ? "回答了" : stop.result === "skipped" ? "跳过" : failureKind(stop.kind ?? null);

/** Several channels of one group can fail in a row. The short form shows that group once. */
export const stopsOf = (steps: readonly Stop[]): Stop[] =>
  steps.filter((step, index) => step.group !== steps[index + 1]?.group || step.model !== steps[index + 1]?.model);

/** Icons joined by dots: the groups a request went through, with the ones that failed crossed out. */
export function Way({
  item,
  groups,
  named = true,
}: {
  item: Request;
  groups: readonly Named[] | undefined;
  named?: boolean;
}) {
  const stops = stopsOf(item.steps);
  const last = stops.at(-1);
  if (!last) return <span className="text-muted-foreground">没有发出</span>;
  return (
    <span className="inline-flex min-w-0 items-center">
      {stops.map((stop, index) => (
        <span key={index} className="inline-flex shrink-0 items-center">
          {index > 0 ? <Joint /> : null}
          <span
            role="img"
            aria-label={`${stop.name ?? "不分组"}，${resultText(stop)}`}
            title={`${stop.name ?? "不分组"}：${resultText(stop)}`}
            className={cn("relative", stop.result !== "answered" && "text-muted-foreground")}
          >
            <Icon
              icon={groups?.find((group) => group.id === stop.group)?.icon ?? ""}
              name={stop.name ?? "不分组"}
              size="sm"
              className={stop.result === "failed" ? "bg-destructive-soft! text-destructive" : undefined}
            />
            {stop.result === "failed" ? (
              <span className="bg-destructive absolute inset-x-0.5 top-1/2 h-0.5 -rotate-45 rounded-full" />
            ) : null}
          </span>
        </span>
      ))}
      {named ? <span className="ml-2.5 truncate">{last.name ?? "不分组"}</span> : null}
    </span>
  );
}

export const Joint = () => (
  <span
    aria-hidden="true"
    className="mx-1 inline-block h-1 w-[18px] shrink-0 bg-[radial-gradient(circle,var(--faint)_1.4px,transparent_1.8px)] bg-[length:6px_4px] bg-repeat-x"
  />
);
