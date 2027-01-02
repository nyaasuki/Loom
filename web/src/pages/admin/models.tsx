/** Every model Loom can call: what it costs, where it comes from, and whether it answers. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/cn.ts";
import { actions, type Channel, type Health, type Model, PAGE_SIZE, queries } from "@/lib/data";
import { count, money, perMillion } from "@/lib/format";
import { Badge, Page } from "@/ui/basics";
import { Loading, LoadError, Pages } from "@/ui/table";
import { type Probe, Pulse, probeText, useProbes } from "./model-parts";
import { CreateModel, ManageModel } from "./model-sheets";
import { officialName, sourceText } from "./providers.ts";

const shows = [
  ["all", "全部"],
  ["unpriced", "没有价格"],
  ["failed", "连接失败"],
  ["off", "已停用"],
] as const;

export function AdminModels() {
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [show, setShow] = useState<(typeof shows)[number][0]>("all");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<{ id: string | null } | null>(null);
  const { data, error } = useQuery(queries.models());
  const channels = useQuery(queries.channels()).data ?? [];
  const { probes, test, healthOf, everyHours } = useProbes();
  const needle = useDeferredValue(search.trim().toLowerCase());
  const channelOf = (model: Model) => channels.find((channel) => channel.id === model.channel);
  const failed = (model: Model) => probeText(probes.get(model.id), healthOf(model.id)).bad;
  const rows = data?.filter(
    (model) =>
      [model.name, model.target, channelOf(model)?.name].join(" ").toLowerCase().includes(needle) &&
      (show === "all" || (show === "unpriced" ? !model.priced : show === "off" ? model.blocked : failed(model))),
  );
  const on = data?.filter((model) => !model.blocked && channelOf(model)?.enabled !== false) ?? [];
  const unpriced = on.filter((model) => !model.priced).length;
  const names = new Set(on.map((model) => model.name)).size;
  const testing = on.filter((model) => probes.get(model.id)?.busy).length;
  const chosen = open?.id ? data?.find((model) => model.id === open.id) : undefined;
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
      title={!data ? "模型。" : data.length === 0 ? "还没有模型。" : `${count(names)} 个模型在用。`}
      lead={
        !data
          ? "正在读取。"
          : data.length === 0
            ? "可在渠道中批量添加。"
            : `${names < on.length ? `共 ${count(on.length)} 个接口。` : ""}${
                unpriced ? `${count(unpriced)} 个没有价格。` : "均已定价。"
              }`
      }
      actions={
        <>
          {on.length > 0 ? (
            <Button variant="secondary" disabled={testing > 0} onClick={() => void testAll()}>
              {testing > 0 ? `还在测 ${count(testing)} 个` : "全部测试"}
            </Button>
          ) : null}
          <Button onClick={() => setOpen({ id: null })}>添加模型</Button>
        </>
      }
    >
      {error ? <LoadError error={error} /> : null}
      <div className="flex flex-wrap items-center gap-2.5">
        <Input
          type="search"
          aria-label="搜索模型"
          placeholder="搜索名称、供应商模型或渠道"
          boxClassName="w-80 max-md:w-full"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
        <Segmented
          label="筛选"
          value={show}
          options={shows}
          onChange={(next) => {
            setShow(next);
            setPage(1);
          }}
        />
      </div>
      {!data && !error ? <Loading /> : null}
      {rows ? (
        <div>
          <ul>
            {rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((model, index) => (
              <ModelRow
                key={model.id}
                model={model}
                index={index}
                channel={channelOf(model)}
                probe={probes.get(model.id)}
                health={healthOf(model.id)}
                onTest={() => void test([model.id])}
                onOpen={() => setOpen({ id: model.id })}
              />
            ))}
          </ul>
          {rows.length === 0 && data && data.length > 0 ? (
            <p className="text-muted-foreground border-t py-10">没有符合条件的模型。</p>
          ) : null}
          <Pages page={page} total={rows.length} onPage={setPage} />
        </div>
      ) : null}
      <Habits everyHours={everyHours} />
      {open && open.id === null ? <CreateModel onClose={() => setOpen(null)} /> : null}
      {chosen ? (
        <ManageModel
          key={chosen.id}
          model={chosen}
          channels={channels}
          health={healthOf(chosen.id)}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </Page>
  );
}

function ModelRow({
  model,
  index,
  channel,
  probe,
  health,
  onTest,
  onOpen,
}: {
  model: Model;
  index: number;
  channel: Channel | undefined;
  probe: Probe | undefined;
  health: Health | undefined;
  onTest: () => void;
  onOpen: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const toggle = useMutation({
    mutationFn: (on: boolean) => actions.updateModel(model.id, { blocked: !on }),
    onSuccess: (_, on) => toast(on ? `${model.name} 已启用` : `${model.name} 已停用`),
    onError: (error) => toast(`操作失败：${error.message}`),
    onSettled: () => client.invalidateQueries(),
  });
  const on = toggle.isPending ? toggle.variables : !model.blocked;
  const { text, bad } = probeText(probe, health);
  const { factor, fee } = model.markup;
  const refused = useQuery(queries.refuseUnpriced()).data?.enabled ?? false;
  const faded = cn("min-w-0 transition-opacity", !on && "opacity-45");
  const marked = (factor !== 1 && (model.input !== null || model.output !== null)) || fee > 0;
  return (
    <li
      aria-label={channel ? `${model.name}，${channel.name}` : model.name}
      style={{ "--i": Math.min(index, 12) }}
      className="rise grid min-h-[88px] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2.5 border-t py-3.5 leading-snug lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,1.1fr)_auto_auto]"
    >
      <div className={faded}>
        <b className="block truncate font-semibold">{model.name}</b>
        <span className="text-muted-foreground block truncate text-sm">{model.target}</span>
      </div>
      <div className={cn(faded, "max-lg:col-span-2 max-lg:row-start-2")}>
        {model.priced ? (
          <>
            <span className="block truncate">
              输入 {perMillion(model.input)}，输出 {perMillion(model.output)}
            </span>
            <span className="text-muted-foreground block truncate text-sm">
              {model.own_price
                ? "单独定价"
                : model.priced_as
                  ? `按 ${officialName(model.priced_as)} 的官方价`
                  : "跟随同步"}
              {model.tiered && !model.own_price ? "，分档价取最高档" : ""}
              {marked
                ? `，${factor < 1 ? "降价" : "加价"}后 ${model.input === null ? "" : perMillion(model.input * factor)}${
                    model.output === null ? "" : ` 和 ${perMillion(model.output * factor)}`
                  }${fee > 0 ? `，每次加 ${money(fee)}` : ""}`
                : ""}
            </span>
          </>
        ) : (
          <>
            <Badge tone="bad">没有价格</Badge>
            <span className="text-muted-foreground block text-sm">{refused ? "调用会被拒绝" : "调用时不扣余额"}</span>
          </>
        )}
      </div>
      <div className={cn(faded, "max-lg:col-span-2")}>
        <span className="block truncate">{channel?.name ?? "没有归入渠道"}</span>
        <span className="text-muted-foreground block truncate text-sm">
          {channel?.enabled === false
            ? "渠道已停用"
            : sourceText(model.provider, channel ? channel.address : model.api_base)}
        </span>
      </div>
      <div className="min-w-0 max-lg:col-span-2">
        <Pulse probe={probe} health={health} name={model.name} />
        <span
          role="status"
          title={probe?.error ?? undefined}
          className={cn("text-muted-foreground block truncate text-sm", bad && "text-destructive")}
        >
          {text}
        </span>
      </div>
      <Switch
        className="max-lg:col-start-2 max-lg:row-start-1"
        checked={on}
        disabled={toggle.isPending || !model.editable}
        aria-label={`启用 ${model.name}`}
        onCheckedChange={(next) => toggle.mutate(next)}
      />
      <div className="flex gap-2 max-lg:col-span-2">
        <Button size="sm" variant="secondary" disabled={probe?.busy} aria-label={`测试 ${model.name}`} onClick={onTest}>
          测试
        </Button>
        <Button size="sm" variant="secondary" aria-label={`设置 ${model.name}`} onClick={onOpen}>
          {model.editable ? "设置" : "查看"}
        </Button>
      </div>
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
