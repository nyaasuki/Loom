/** Official prices: how often they are fetched, and what changed. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { Glyph } from "@/dots/glyph.tsx";
import { Stage } from "@/dots/stage.tsx";
import { cn } from "@/lib/cn.ts";
import { actions, type Model, type PriceChange, queries } from "@/lib/data";
import { clock, count, perMillion } from "@/lib/format.ts";
import { catalog, type Marked, type Sweep } from "@/pictures/catalog.ts";
import { Notice, Page, Section } from "@/ui/basics";
import { Loading, LoadError, Pages } from "@/ui/table";

const scopes = [
  ["mine", "在用的模型"],
  ["all", "全部模型"],
] as const;

const intervals = [1, 6, 12, 24, 168] as const;
function intervalText(hours: number): string {
  if (hours === 1) return "每小时";
  if (hours === 24) return "每天";
  if (hours === 168) return "每周";
  return hours % 24 === 0 ? `每 ${hours / 24} 天` : `每 ${hours} 小时`;
}

const RECENT = 7 * 86_400_000;
const rose = (change: PriceChange) =>
  (change.new_input ?? 0) + (change.new_output ?? 0) > (change.old_input ?? 0) + (change.old_output ?? 0);

/** The models in use, and every price that changed in the last week. */
function marks(models: readonly Model[], changes: readonly PriceChange[]): Marked[] {
  const found = new Map<string, Marked>();
  for (const model of models) {
    const name = model.price_key ?? model.target ?? model.name;
    found.set(name, {
      name,
      state: "used",
      tip: `${model.name}　输入 ${perMillion(model.input)}，输出 ${perMillion(model.output)}`,
    });
  }
  for (const change of changes) {
    if (Date.now() - Date.parse(change.detected_at) > RECENT || found.get(change.model)?.state === "up") continue;
    found.set(change.model, {
      name: change.model,
      state: rose(change) ? "up" : "down",
      tip: `${change.model}　输入 ${perMillion(change.old_input)} 变成 ${perMillion(change.new_input)}`,
    });
  }
  return [...found.values()];
}

export function Prices() {
  const client = useQueryClient();
  const toast = useToast();
  const sweep = useRef<Sweep>({ from: 0, to: 0 });
  const { data, error } = useQuery(queries.priceStatus());
  const models = useQuery(queries.models()).data;
  const recent = useQuery(queries.priceChanges("all", 1)).data?.items;
  const sync = useMutation({
    mutationFn: actions.syncPrices,
    onMutate: () => {
      sweep.current.from = performance.now();
      sweep.current.to = Infinity;
    },
    onSuccess: async ({ changed, models: known }) => {
      await client.invalidateQueries();
      toast(changed ? `已同步，${count(changed)} 个模型的价格有变化` : `已核对 ${count(known)} 个模型，价格没有变化`);
    },
    onError: (problem) => toast(`没有同步：${problem.message}`),
    // The light finishes its round instead of going out halfway.
    onSettled: () => {
      const { from } = sweep.current;
      const round = 1950;
      sweep.current.to = from + Math.ceil((performance.now() - from) / round) * round;
    },
  });
  const schedule = useMutation({
    mutationFn: actions.schedulePrices,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["prices"] });
      toast("同步频率已保存");
    },
    onError: (problem) => toast(`没有保存：${problem.message}`),
  });
  const hours = data?.schedule.scheduled ? data.schedule.interval_hours : null;
  const options = [
    { value: "", text: "不自动同步" },
    ...[...new Set([...intervals, ...(hours === null ? [] : [hours])])]
      .sort((a, b) => a - b)
      .map((value) => ({ value: String(value), text: intervalText(value) })),
  ];
  const total = data?.source.model_count ?? 0;
  const draw = useMemo(
    () => (total > 0 && models && recent ? catalog(total, marks(models, recent), sweep.current) : null),
    [total, models, recent],
  );
  const title = data ? `官方价格表里有 ${count(total)} 个模型。` : "价格同步。";
  const lead = data
    ? hours === null
      ? "现在不自动同步，价格变化不会跟上。"
      : `${intervalText(hours)}核对一次，有变化的会亮起来。`
    : "正在读取。";
  return (
    <Page
      title={title}
      lead={lead}
      actions={
        <>
          <Select
            label="自动同步"
            className="min-h-11 w-40"
            value={String((schedule.isPending ? schedule.variables : hours) ?? "")}
            disabled={!data || schedule.isPending}
            options={options}
            onChange={(next) => schedule.mutate(next ? Number(next) : null)}
          />
          <Button busy={sync.isPending} onClick={() => sync.mutate()}>
            <Glyph mark="sync" size={17} />
            立即同步
          </Button>
        </>
      }
    >
      {error ? <LoadError error={error} /> : null}
      {data && data.source.source !== "remote" ? (
        <Notice tone="warn">
          没有下载到最新价格，正在使用安装包自带的价格表。
          {data.source.fallback_reason ? `原因：${data.source.fallback_reason}` : ""}
        </Notice>
      ) : null}
      <Stage label={`${title}${lead}`} draw={draw} grid={false} flight={{ ms: 900, spread: 600 }} />
      <p className="text-muted-foreground -mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        <Key color="bg-foreground">在用的模型</Key>
        <Key color="bg-brand">近 7 天降价</Key>
        <Key color="bg-[var(--dot-coral)]">近 7 天涨价</Key>
        <span className="sm:ml-auto">
          {data
            ? `${data.source.loaded_at ? `${clock(data.source.loaded_at)} 核对过` : "还没有核对过"}${
                hours !== null && data.schedule.next_run ? `，下次在 ${clock(data.schedule.next_run)}` : ""
              }。单独定价的模型不受影响。`
            : null}
        </span>
      </p>
      <Changes />
    </Page>
  );
}

const Key = ({ color, children }: { color: string; children: string }) => (
  <span className="inline-flex items-center gap-2">
    <i className={cn("size-2.5 rounded-full", color)} />
    {children}
  </span>
);

const parts = [
  ["输入", "input"],
  ["输出", "output"],
  ["缓存读取", "cache_read"],
  ["缓存写入", "cache_write"],
] as const;

function Changes() {
  const [scope, setScope] = useState<(typeof scopes)[number][0]>("mine");
  const [page, setPage] = useState(1);
  const { data, error } = useQuery(queries.priceChanges(scope, page));
  return (
    <Section
      title="价格变化"
      actions={
        <Segmented
          label="范围"
          value={scope}
          options={scopes}
          onChange={(next) => {
            setScope(next);
            setPage(1);
          }}
        />
      }
    >
      {error ? <LoadError error={error} /> : null}
      {!data && !error ? <Loading /> : null}
      <ul>
        {data?.items.map((change, index) => (
          <li
            key={change.id}
            aria-label={change.model}
            style={{ "--i": Math.min(index, 12) }}
            className="rise grid min-h-[72px] items-center gap-x-6 gap-y-1.5 border-t py-3 leading-snug md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_auto]"
          >
            <b className="truncate font-semibold">{change.model}</b>
            <span className="flex flex-wrap gap-x-5 gap-y-1">
              {parts.map(([label, part]) => {
                const [before, after] = [change[`old_${part}`], change[`new_${part}`]];
                if (before === after) return null;
                const up = (after ?? 0) > (before ?? 0);
                return (
                  <span key={part} className="whitespace-nowrap">
                    <span className="text-muted-foreground text-sm">{label}</span> {perMillion(before)}
                    <Glyph
                      mark={up ? "up" : "down"}
                      size={12}
                      className={cn("mx-2 inline-block", up ? "text-destructive" : "text-brand")}
                    />
                    <b className={cn("font-semibold", up ? "text-destructive" : "text-brand")}>{perMillion(after)}</b>
                  </span>
                );
              })}
            </span>
            <span className="text-muted-foreground text-sm">{clock(change.detected_at)}</span>
          </li>
        ))}
      </ul>
      {data?.items.length === 0 ? (
        <p className="text-muted-foreground border-t py-8">还没有价格变化。同步发现变化后会记在这里。</p>
      ) : null}
      <Pages page={page} total={data?.total ?? 0} onPage={setPage} />
    </Section>
  );
}
