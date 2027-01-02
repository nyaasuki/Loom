/** Every model users can call: its price, the channels it comes from, and whether they answer. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useDeferredValue, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/cn.ts";
import { actions, type Channel, type Group, type Model, queries } from "@/lib/data";
import { count, perMillion } from "@/lib/format";
import { Badge, Page } from "@/ui/basics";
import { Loading, LoadError } from "@/ui/table";
import { TagMark } from "../group-parts";
import { probeText, useProbes } from "./model-parts";
import { ModelSheet } from "./model-sheets";

const shows = [
  ["all", "全部"],
  ["unpriced", "没有价格"],
  ["failed", "连接失败"],
  ["off", "已停用"],
] as const;

/** One name that users call, with everything that can answer it. */
export type Named = {
  name: string;
  tag: string | null;
  sources: readonly Model[];
  /** The sources that answer: switched on, in a channel that is switched on too. */
  working: readonly Model[];
};

function byName(models: readonly Model[], channels: readonly Channel[]): Named[] {
  const off = new Set(channels.filter((channel) => !channel.enabled).map((channel) => channel.id));
  const found = new Map<string, Model[]>();
  for (const model of models) found.set(model.name, [...(found.get(model.name) ?? []), model]);
  return [...found].map(([name, sources]) => ({
    name,
    tag: sources[0]?.tag ?? null,
    sources,
    working: sources.filter((model) => !model.blocked && !(model.channel && off.has(model.channel))),
  }));
}

/** What a million output tokens cost in each group that has the model. */
export const groupPrices = ({ working }: Named, groups: readonly Group[]) =>
  groups.flatMap((group) => {
    const from = working.filter((model) => model.channel !== null && group.channels.includes(model.channel));
    const { markup, input, output, off_peak } = from.find((model) => model.priced) ?? from[0] ?? {};
    if (!markup) return [];
    const final = (price: number | null | undefined) =>
      price === null || price === undefined ? null : price * markup.factor * group.ratio;
    const lower = off_peak ? { ...off_peak, input: final(off_peak.input), output: final(off_peak.output) } : null;
    return [{ group, input: final(input), output: final(output), lower }];
  });

export function AdminModels() {
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [show, setShow] = useState<(typeof shows)[number][0]>("all");
  const [open, setOpen] = useState<string | null>(null);
  const { data, error } = useQuery(queries.models());
  const channels = useQuery(queries.channels()).data ?? [];
  const tags = useQuery(queries.tags()).data?.items ?? [];
  const groups = useQuery(queries.groups()).data?.items ?? [];
  const { probes, test, healthOf, everyHours } = useProbes();
  const needle = useDeferredValue(search.trim().toLowerCase());
  const failed = (model: Model) => !model.blocked && probeText(probes.get(model.id), healthOf(model.id)).bad;
  const channelName = (model: Model) => channels.find((channel) => channel.id === model.channel)?.name ?? "未归入渠道";
  const all = byName(data ?? [], channels);
  const rows = all.filter(
    ({ name, sources, working }) =>
      [name, ...sources.flatMap((model) => [model.target, channelName(model)])]
        .join(" ")
        .toLowerCase()
        .includes(needle) &&
      (show === "all" ||
        (show === "unpriced"
          ? sources.some((model) => !model.priced)
          : show === "off"
            ? working.length === 0
            : sources.some(failed))),
  );
  const on = data?.filter((model) => !model.blocked) ?? [];
  const used = all.filter(({ working }) => working.length > 0);
  const unpriced = used.filter(({ working }) => working.some((model) => !model.priced)).length;
  const testing = on.filter((model) => probes.get(model.id)?.busy).length;
  const chosen = all.find(({ name }) => name === open);
  const testAll = async () => {
    const result = await test(on.map((model) => model.id));
    toast(
      result.failed
        ? `${count(result.failed)} 个连接失败，${count(result.passed)} 个正常`
        : `${count(result.passed)} 个都连接正常`,
    );
  };
  return (
    <Page
      title={!data ? "模型。" : data.length === 0 ? "还没有模型。" : `${count(used.length)} 个模型在用。`}
      lead={
        !data
          ? "正在读取。"
          : data.length === 0
            ? "在渠道中添加。"
            : unpriced
              ? `${count(unpriced)} 个没有价格。`
              : "均已定价。"
      }
      actions={
        <>
          {on.length > 0 ? (
            <Button variant="secondary" disabled={testing > 0} onClick={() => void testAll()}>
              {testing > 0 ? `还在测 ${count(testing)} 个` : "全部测试"}
            </Button>
          ) : null}
          <Link to="/admin/models/prices" className={buttonVariants({ variant: "secondary" })}>
            官方价格
          </Link>
        </>
      }
    >
      {error ? <LoadError error={error} /> : null}
      <div className="flex flex-wrap items-center gap-2.5">
        <Input
          type="search"
          aria-label="搜索模型"
          placeholder="搜索模型或渠道"
          boxClassName="w-80 max-md:w-full"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Segmented label="筛选" value={show} options={shows} onChange={setShow} />
      </div>
      {!data && !error ? <Loading /> : null}
      {[...tags, null].map((tag) => {
        const of = rows.filter((row) => row.tag === (tag?.name ?? null));
        if (of.length === 0) return null;
        return (
          <section key={tag?.name ?? ""} aria-label={tag?.name ?? "其他模型"}>
            <h2 className="flex min-h-12 items-center gap-2.5 text-xl font-semibold">
              {tag ? <TagMark name={tag.name} icon={tag.icon} /> : null}
              {tag?.name ?? "其他模型"}
            </h2>
            <ul>
              {of.map((row, index) => (
                <ModelRow
                  key={row.name}
                  row={row}
                  index={index}
                  groups={groups}
                  channels={[...new Set(row.sources.map(channelName))]}
                  failed={row.sources.filter(failed).length}
                  onOpen={() => setOpen(row.name)}
                />
              ))}
            </ul>
          </section>
        );
      })}
      {rows.length === 0 && all.length > 0 ? (
        <p className="text-muted-foreground border-t py-10">没有符合条件的模型。</p>
      ) : null}
      <Habits everyHours={everyHours} />
      {chosen ? (
        <ModelSheet
          key={chosen.name}
          row={chosen}
          names={all.map(({ name }) => name)}
          channels={channels}
          groups={groups}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </Page>
  );
}

function ModelRow({
  row,
  index,
  groups,
  channels,
  failed,
  onOpen,
}: {
  row: Named;
  index: number;
  groups: readonly Group[];
  channels: readonly string[];
  failed: number;
  onOpen: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const { name, sources } = row;
  const editable = sources.filter((model) => model.editable);
  const toggle = useMutation({
    mutationFn: (on: boolean) => Promise.all(editable.map((model) => actions.updateModel(model.id, { blocked: !on }))),
    onSuccess: (_, on) => toast(on ? `${name} 已启用` : `${name} 已停用`),
    onError: (error) => toast(`操作失败：${error.message}`),
    onSettled: () => client.invalidateQueries(),
  });
  const on = toggle.isPending ? toggle.variables : sources.some((model) => !model.blocked);
  const base = sources.find((model) => model.priced);
  const finals = groupPrices(row, groups).flatMap(({ output }) => (output === null ? [] : [output]));
  const [low, high] = [Math.min(...finals), Math.max(...finals)];
  // Switched on, but every channel it comes from is not.
  const closed = on && !toggle.isPending && row.working.length === 0;
  const faded = cn("min-w-0 transition-opacity", (!on || closed) && "opacity-45");
  const note = "text-muted-foreground block truncate text-sm";
  return (
    <li
      aria-label={name}
      style={{ "--i": Math.min(index, 12) }}
      className="rise grid min-h-[80px] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2.5 border-t py-3.5 leading-snug lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_minmax(0,1fr)_auto_auto]"
    >
      <b className={cn(faded, "truncate font-semibold")}>{name}</b>
      <div className={cn(faded, "max-lg:col-span-2 max-lg:row-start-2")}>
        {base ? (
          <>
            <span className="block truncate">
              输入 {perMillion(base.input)}，输出 {perMillion(base.output)}
            </span>
            <span className={note}>{base.own_price ? "单独定价" : "官方价"}</span>
          </>
        ) : (
          <>
            <Badge tone="bad">没有价格</Badge>
            <span className={note}>调用时不扣余额</span>
          </>
        )}
      </div>
      <div className={cn(faded, "max-lg:col-span-2")}>
        {finals.length === 0 ? (
          <span className={note}>
            {row.working.length === 0 || groupPrices(row, groups).length > 0 ? "" : "不在任何分组"}
          </span>
        ) : (
          <>
            <span className="block truncate">
              {low === high ? perMillion(low) : `${perMillion(low)} 到 ${perMillion(high)}`}
            </span>
            <span className={note}>用户付，输出</span>
          </>
        )}
      </div>
      <div className={cn(faded, "max-lg:col-span-2")}>
        <span className="block truncate">{channels.join("、")}</span>
        <span className={cn(note, failed > 0 && "text-destructive")}>
          {failed > 0 ? `${count(failed)} 个渠道连接失败` : `${count(channels.length)} 个渠道`}
        </span>
      </div>
      {closed ? (
        <Badge tone="warn">渠道已停用</Badge>
      ) : (
        <Switch
          className="max-lg:col-start-2 max-lg:row-start-1"
          checked={on}
          disabled={toggle.isPending || editable.length === 0}
          aria-label={`启用 ${name}`}
          onCheckedChange={(next) => toggle.mutate(next)}
        />
      )}
      <Button size="sm" variant="secondary" className="justify-self-start" aria-label={`设置 ${name}`} onClick={onOpen}>
        设置
      </Button>
    </li>
  );
}

const rhythms = [
  [0, "不自动测试"],
  [1, "每小时"],
  [6, "每 6 小时"],
  [24, "每天"],
] as const;

/** The two habits that hold for every model. */
function Habits({ everyHours }: { everyHours: number | null }) {
  const client = useQueryClient();
  const toast = useToast();
  const strict = useQuery(queries.refuseUnpriced());
  const shared = {
    onError: (error: Error) => toast(`没有保存：${error.message}`),
    onSettled: () => client.invalidateQueries(),
  };
  const refuse = useMutation({ mutationFn: actions.refuseUnpriced, ...shared });
  const rhythm = useMutation({
    mutationFn: (hours: number) => actions.saveSettings({ model_check_hours: hours }),
    onSuccess: (_, hours) => toast(hours ? "定时测试已打开" : "定时测试已关闭"),
    ...shared,
  });
  const settings = useQuery(queries.settings()).data;
  const offPeak = useMutation({
    mutationFn: (on: boolean) => actions.saveSettings({ off_peak_prices: on }),
    onSuccess: (_, on) => toast(on ? "闲时价已打开" : "闲时价已关闭"),
    ...shared,
  });
  const cheaper = offPeak.isPending ? offPeak.variables : settings?.off_peak_prices ?? false;
  const refused = refuse.isPending ? refuse.variables : strict.data?.enabled ?? false;
  const hours = rhythm.isPending ? rhythm.variables : everyHours;
  const options = rhythms.map(([value, text]) => ({ value: String(value), text: text as string }));
  if (hours !== null && !rhythms.some(([value]) => value === hours))
    options.push({ value: String(hours), text: `每 ${hours} 小时` });
  const row = "flex min-h-[72px] flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3 leading-snug";
  return (
    <section aria-label="对所有模型生效" data-on="panel" className="bg-secondary rounded-[24px] px-6 py-1.5">
      <div className={row}>
        <span>
          拒绝没有价格的模型
          <span className="text-muted-foreground block text-sm">
            {refused ? "已开启，无价格的模型会被拒绝。" : "未开启，无价格的模型可免费调用。"}
          </span>
        </span>
        <Switch
          checked={refused}
          disabled={!strict.data || refuse.isPending}
          aria-label="拒绝没有价格的模型"
          onCheckedChange={(next) => refuse.mutate(next)}
        />
      </div>
      <div className={cn(row, "border-t")}>
        <span>
          闲时价
          <span className="text-muted-foreground block text-sm">
            {cheaper ? "已开启，供应商闲时降价时，用户也少付。" : "未开启，全天按高峰价扣费。"}
          </span>
        </span>
        <Switch
          checked={cheaper}
          disabled={!settings || offPeak.isPending}
          aria-label="闲时价"
          onCheckedChange={(next) => offPeak.mutate(next)}
        />
      </div>
      <div className={cn(row, "border-t")}>
        <span>
          定时测试全部模型
          <span className="text-muted-foreground block text-sm">向供应商发送真实请求，可能产生少量费用。</span>
        </span>
        <Select
          label="定时测试全部模型"
          className="min-h-11 w-48"
          value={String(hours ?? 0)}
          disabled={everyHours === null}
          options={options}
          onChange={(next) => rhythm.mutate(Number(next))}
        />
      </div>
    </section>
  );
}
