/** Who or what used the most. Both consoles and teams use it. */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import { Glyph } from "@/dots/glyph.tsx";
import { Meter } from "@/dots/meter.tsx";
import { isNarrow } from "@/dots/field.ts";
import { shapeOf } from "@/dots/patterns.ts";
import { Stage } from "@/dots/stage.tsx";
import { cn } from "@/lib/cn.ts";
import { CONSOLE_TEAM, type OfferedGroup, queries, type RankBy, type Ranked, type Scope } from "@/lib/data";
import { compact, count, lastDays, money, spaced, userLabel } from "@/lib/format";
import { bars } from "@/pictures/bars.ts";
import { figure } from "@/pictures/figure.ts";
import { Button, Page } from "@/ui/basics";
import { Icon } from "@/ui/icon";
import { Loading, LoadError } from "@/ui/table";
import { useGroups } from "./group-parts";

/** What to call one, and what stands for those without. */
const subjects: Record<RankBy, readonly [string, string]> = {
  model: ["模型", "未知模型"],
  key: ["密钥", "已删除的密钥"],
  group: ["分组", "没走分组"],
  user: ["用户", "没有绑定用户"],
  team: ["团队", "个人余额"],
  channel: ["渠道", "没有渠道"],
  provider: ["供应商", "未知供应商"],
};
const spans = [
  ["1", "今天"],
  ["7", "7 天"],
  ["30", "30 天"],
] as const;
type Span = (typeof spans)[number][0];
const SHOWN = 20;

export function rankedName(item: Ranked, by: RankBy): string {
  if (by === "team" && item.id === CONSOLE_TEAM) return "网页端对话";
  if (by === "user") return item.name ?? userLabel(item.id) ?? subjects.user[1];
  return item.name || (by === "model" || by === "provider" ? item.id : null) || subjects[by][1];
}

/** Short enough for a heading. */
const shortened = (name: string) => name.split("@")[0] ?? name;

export function Ranking({ scope, kinds, bare = false }: { scope: Scope; kinds: readonly RankBy[]; bare?: boolean }) {
  const [by, setBy] = useState<RankBy>(kinds[0] ?? "model");
  const [span, setSpan] = useState<Span>("7");
  const [all, setAll] = useState(false);
  const filter = useMemo(() => {
    const { from, to } = lastDays(Number(span));
    return { since: from.toISOString(), until: to.toISOString() };
  }, [span]);
  const { data, error, isPlaceholderData } = useQuery({
    ...queries.ranking(scope, filter, by),
    placeholderData: keepPreviousData,
  });
  const { groups } = useGroups(scope === "all");
  // While the next ranking loads, the old one still has its own names.
  const [shownBy, setShownBy] = useState(by);
  if (!isPlaceholderData && shownBy !== by) setShownBy(by);
  const items = data?.items;
  const spend = items?.reduce((sum, item) => sum + item.spend, 0) ?? 0;
  const [first] = items ?? [];
  const range = span === "1" ? "今天" : `最近 ${span} 天`;
  const draw = useMemo(() => {
    if (!items) return null;
    if (items.length === 0) return figure("$0", "soft");
    return bars(
      items.slice(0, isNarrow() ? 4 : 5).map((item) => ({
        name: <b className="text-foreground font-semibold">{rankedName(item, shownBy)}</b>,
        note: (
          <>
            <b className="text-foreground font-semibold">{money(item.spend)}</b>，{count(item.requests)} 次
          </>
        ),
        value: item.spend,
      })),
    );
  }, [items, shownBy]);
  const title = !first
    ? items
      ? `${range}还没有请求。`
      : "用量排行。"
    : `${range}，${shortened(rankedName(first, shownBy))} 用得最多。`;
  const lead = !items
    ? "正在读取。"
    : !first
      ? "有了请求，排行会出现在这里。"
      : `花了 ${money(first.spend)}${spend > 0 ? `，占 ${Math.round((first.spend / spend) * 100)}%` : ""}。`;
  const controls = (
    <>
      {kinds.length > 1 ? (
        <Segmented
          label="按什么排"
          value={by}
          options={kinds.map((kind) => [kind, subjects[kind][0]] as const)}
          onChange={(next) => {
            setBy(next);
            setAll(false);
          }}
        />
      ) : null}
      <Segmented label="时间范围" tone="dark" value={span} options={spans} onChange={setSpan} />
    </>
  );
  const body = (
    <>
      {error ? <LoadError error={error} /> : null}
      <Stage label={`${title}${lead}`} draw={draw} flight={{ ms: 800, spread: 300 }} />
      {!data && !error ? <Loading /> : null}
      {items && items.length > 0 ? (
        <div className={cn("transition-opacity", isPlaceholderData && "opacity-60")}>
          <ol>
            {items.slice(0, all ? undefined : SHOWN).map((item, index) => (
              <Row
                key={item.id ?? ""}
                item={item}
                place={index + 1}
                by={shownBy}
                top={first?.spend || 1}
                groups={groups}
              />
            ))}
          </ol>
          {items.length > SHOWN && !all ? (
            <Button className="mt-4" onClick={() => setAll(true)}>
              显示其余 {count(items.length - SHOWN)} 个
            </Button>
          ) : null}
          {data.total > items.length && all ? (
            <p className="text-muted-foreground pt-4 text-sm">
              一共有 {count(data.total)} 个，这里列出花费最多的 {count(items.length)} 个。
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
  if (bare)
    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap gap-2.5">{controls}</div>
        {body}
      </div>
    );
  return (
    <Page title={title} lead={lead} actions={controls}>
      {body}
    </Page>
  );
}

function Row({
  item,
  place,
  by,
  top,
  groups,
}: {
  item: Ranked;
  place: number;
  by: RankBy;
  top: number;
  groups: readonly OfferedGroup[] | undefined;
}) {
  const name = rankedName(item, by);
  const group = by === "group" ? groups?.find((other) => other.id === item.id) : undefined;
  return (
    <li
      aria-label={`第 ${place} 名${spaced(name)}`}
      style={{ "--i": Math.min(place, 12) }}
      className="rise grid min-h-[70px] grid-cols-[26px_40px_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1 border-t py-2.5 leading-snug lg:grid-cols-[26px_40px_minmax(0,1fr)_minmax(0,1.3fr)_150px_110px_110px]"
    >
      <span className={cn("text-right text-lg", place === 1 ? "text-brand font-bold" : "text-muted-foreground")}>
        {place}
      </span>
      <span className="grid place-items-center">
        {by === "group" ? (
          <Icon icon={group?.icon ?? ""} name={name} />
        ) : (
          <Glyph mark={shapeOf(`${name}${item.id ?? ""}`)} size={28} className={place === 1 ? "text-brand" : ""} />
        )}
      </span>
      <b className="truncate font-semibold">{name}</b>
      <div className="min-w-0 max-lg:hidden">
        <Meter share={item.spend / top} tint={place === 1 ? "blue" : "ink"} label={money(item.spend)} dots={40} />
      </div>
      <span className="text-muted-foreground text-right text-[15px] max-lg:hidden">
        {compact(item.prompt_tokens + item.completion_tokens)} tokens
      </span>
      <span className="text-right text-[15px] max-lg:hidden">
        {count(item.requests)} 次
        {item.failed > 0 ? <span className="text-destructive block text-sm">{count(item.failed)} 次失败</span> : null}
      </span>
      <span className="text-right">
        <b className="block font-semibold">{money(item.spend)}</b>
        <span className="text-muted-foreground block text-sm lg:hidden">
          {count(item.requests)} 次{item.failed > 0 ? `，${count(item.failed)} 次失败` : ""}
        </span>
      </span>
    </li>
  );
}
