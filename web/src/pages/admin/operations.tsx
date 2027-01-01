/** Who changed what. Only changes that went through are here. */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { PersonSelect } from "@/components/person-select";
import { DateRange } from "@/components/date-range";
import { Button } from "@/components/ui/button";
import { Glyph } from "@/dots/glyph.tsx";
import { shapeOf } from "@/dots/patterns.ts";
import { cn } from "@/lib/cn.ts";
import { type Operation, queries } from "@/lib/data";
import { clock, count, dayKey, monthDay, userLabel, when } from "@/lib/format";
import { operationFacts, operationName } from "@/lib/operations.ts";
import { Page } from "@/ui/basics";
import { Loading, LoadError, Pages } from "@/ui/table";

const nameOf = (item: Operation) => item.operator_alias ?? item.operator_email ?? userLabel(item.operator_id) ?? "未知";
/** The start of a day where the reader is, or of the day after it. */
const startOf = (day: string, after = 0) => {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year!, month! - 1, date! + after).toISOString();
};

export function Operations() {
  const [operator, setOperator] = useState("");
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const [page, setPage] = useState(1);
  const { data, error, isPlaceholderData } = useQuery({
    ...queries.operations(
      {
        ...(operator ? { operator_id: operator } : {}),
        ...(since ? { since: startOf(since) } : {}),
        ...(until ? { until: startOf(until, 1) } : {}),
      },
      page,
    ),
    placeholderData: keepPreviousData,
  });
  const change = (set: (value: string) => void) => (value: string) => {
    set(value);
    setPage(1);
  };
  const filtered = Boolean(operator || since || until);
  const days = new Map<string, Operation[]>();
  for (const item of data?.items ?? []) {
    const day = dayKey(new Date(item.created_at));
    days.set(day, [...(days.get(day) ?? []), item]);
  }
  let index = 0;
  return (
    <Page
      title={data ? `${filtered ? "找到" : "记着"} ${count(data.total)} 次改动。` : "操作记录。"}
      lead={data ? "管理员改过什么都在这里，保留 180 天。" : "正在读取。"}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <PersonSelect
          label="管理员"
          none="全部管理员"
          className="min-h-11"
          value={operator}
          onChange={change(setOperator)}
        />
        <DateRange since={since} until={until} onSince={change(setSince)} onUntil={change(setUntil)} />
        {filtered ? (
          <Button
            variant="ghost"
            onClick={() => {
              change(setOperator)("");
              setSince("");
              setUntil("");
            }}
          >
            清除筛选
          </Button>
        ) : null}
      </div>
      {error ? <LoadError error={error} /> : null}
      {!data && !error ? <Loading /> : null}
      {data ? (
        <div className={cn("transition-opacity", isPlaceholderData && "opacity-60")}>
          {[...days].map(([day, items]) => (
            <section key={day} aria-label={monthDay(day)} className="pb-6">
              <h2 className="pb-2 text-[17px] font-semibold">{day === dayKey(new Date()) ? "今天" : monthDay(day)}</h2>
              <ul>
                {items.map((item) => (
                  <Row key={item.id} item={item} index={index++} />
                ))}
              </ul>
            </section>
          ))}
          {data.items.length === 0 ? (
            <p className="text-muted-foreground border-t py-10">{filtered ? "没有符合条件的改动。" : "还没有改动。"}</p>
          ) : null}
          <Pages page={page} total={data.total} onPage={setPage} />
        </div>
      ) : null}
    </Page>
  );
}

function Row({ item, index }: { item: Operation; index: number }) {
  const name = nameOf(item);
  const facts = operationFacts(item.fields, item.details);
  const removed = item.action.startsWith("DELETE") || /\/delete$|\/block$|\/disable$/.test(item.action);
  return (
    <li
      style={{ "--i": Math.min(index, 12) }}
      className="rise grid min-h-[66px] grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 border-t py-2.5 leading-snug lg:grid-cols-[34px_minmax(0,1fr)_minmax(0,1.5fr)_120px]"
    >
      <Glyph mark={shapeOf(`${name}loom`)} size={26} className={removed ? "text-destructive" : ""} />
      <span className="min-w-0">
        <b className="block truncate font-semibold">{operationName(item.action)}</b>
        <span className="text-muted-foreground block truncate text-sm">
          {name}
          {item.target_email ? `，对象是 ${item.target_email}` : ""}
        </span>
      </span>
      <span className="text-[15px] break-words max-lg:col-span-2 max-lg:col-start-2 max-lg:row-start-2">
        {facts.join("，")}
      </span>
      <span className="text-right max-lg:col-start-3 max-lg:row-start-1" title={when(item.created_at)}>
        {clock(item.created_at, new Date(item.created_at))}
        <span className="text-muted-foreground block text-sm">{item.address}</span>
      </span>
    </li>
  );
}
