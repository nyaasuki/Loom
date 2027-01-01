/** What was spent, told in a sentence and drawn in dots. Both overviews use it. */
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useMemo } from "react";
import type { Draw } from "@/dots/stage.tsx";
import { type Activity, queries, type Ranked, type Scope } from "@/lib/data";
import { count, daysIn, lastDays, money, monthDay } from "@/lib/format";
import { bars } from "@/pictures/bars.ts";
import { columns } from "@/pictures/columns.ts";
import { figure } from "@/pictures/figure.ts";

export type Telling = { title: ReactNode; lead: ReactNode; label: string; draw: Draw | null };

/** What each model cost and how often it was called, the most expensive first. */
export function useModels(scope: Scope, days: number, enabled = true) {
  const filter = useMemo(() => {
    const { from, to } = lastDays(days);
    // What a team paid for is not part of one's own spending.
    const own = scope === "mine" ? { own_balance: true as const } : {};
    return { since: from.toISOString(), until: to.toISOString(), ...own };
  }, [days, scope]);
  const { data, error } = useQuery({ ...queries.ranking(scope, filter, "model"), enabled });
  return { models: data?.items, error };
}

export const totalSpend = (activity: Activity) => activity.results.reduce((sum, day) => sum + day.metrics.spend, 0);

export function useActivity(scope: "mine" | "all", days: number, enabled = true) {
  const range = useMemo(() => lastDays(days), [days]);
  const { data, error } = useQuery({ ...queries.activity(scope, range), enabled });
  return { activity: data, range, error };
}

const SHOWN = 4;

/** days and byModel choose between a column for each day and a bar for each model. */
export function useSpendTelling(
  scope: "mine" | "all",
  days: number,
  byModel: boolean,
  enabled: boolean,
): { telling: Telling; error: Error | null } {
  const daily = useActivity(scope, days, enabled && !byModel);
  const ranked = useModels(scope, days, enabled && byModel);
  const { activity, range } = daily;
  const { models } = ranked;
  const telling = useMemo((): Telling => {
    if (byModel ? !models : !activity)
      return { title: `最近 ${days} 天的花费`, lead: "正在读取。", label: "正在读取花费", draw: null };
    const requests = byModel
      ? models?.length
      : activity?.results.reduce((sum, day) => sum + day.metrics.api_requests, 0);
    if (!requests)
      return {
        title: `最近 ${days} 天还没有请求。`,
        lead: "有了请求，花费会画在这里。",
        label: "没有花费",
        draw: figure("$0", "soft"),
      };
    return byModel ? tellModels(models!) : tellDays(activity!, range);
  }, [activity, models, range, days, byModel]);
  return { telling, error: daily.error ?? ranked.error };
}

function tellDays(activity: Activity, range: ReturnType<typeof lastDays>): Telling {
  const total = totalSpend(activity);
  const found = new Map(activity.results.map((day) => [day.date, day.metrics]));
  const days = daysIn(range).map((date) => ({
    date,
    spend: found.get(date)?.spend ?? 0,
    requests: found.get(date)?.api_requests ?? 0,
  }));
  const best = days.reduce((a, b) => (b.spend > a.spend ? b : a));
  return {
    title: `最近 ${days.length} 天花了 ${money(total)}。`,
    lead: `平均每天 ${money(total / days.length)}，${monthDay(best.date)}最多，是 ${money(best.spend)}。`,
    label: `最近 ${days.length} 天每天的花费，共 ${money(total)}`,
    draw: columns(
      days.map((day) => ({
        value: day.spend,
        tip: `${monthDay(day.date)}　${money(day.spend)}，${count(day.requests)} 次请求`,
      })),
      monthDay(days[0]!.date),
      "今天",
    ),
  };
}

function tellModels(models: readonly Ranked[]): Telling {
  const total = models.reduce((sum, model) => sum + model.spend, 0);
  const [first] = models;
  const busiest = models.reduce((a, b) => (b.requests > a.requests ? b : a));
  const rest = models.length > SHOWN + 1 ? models.slice(SHOWN) : [];
  const shown: { name: string | null; spend: number; requests: number }[] = models.slice(
    0,
    rest.length > 0 ? SHOWN : undefined,
  );
  if (rest.length > 0)
    shown.push({
      name: `其他 ${rest.length} 个模型`,
      spend: rest.reduce((sum, model) => sum + model.spend, 0),
      requests: rest.reduce((sum, model) => sum + model.requests, 0),
    });
  const share = total > 0 ? `，占 ${Math.round(((first?.spend ?? 0) / total) * 100)}%` : "";
  return {
    title: `${first?.name || "未知模型"} 花得最多${share}。`,
    lead:
      busiest === first
        ? `它也是调用最多的，${count(busiest.requests)} 次请求。`
        : `${busiest.name || "未知模型"} 调用最多，${count(busiest.requests)} 次请求只花了 ${money(busiest.spend)}。`,
    label: `各模型最近 30 天的花费：${shown.map((model) => `${model.name ?? "未知模型"} ${money(model.spend)}`).join("，")}`,
    draw: bars(
      shown.map((model) => ({
        name: <b className="text-foreground font-semibold">{model.name || "未知模型"}</b>,
        note: (
          <>
            <b className="text-foreground font-semibold">{money(model.spend)}</b>，{count(model.requests)} 次请求
          </>
        ),
        value: model.spend,
      })),
    ),
  };
}
