/** Channels: where requests go, and what happens when one of them fails. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/checks";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { Stage } from "@/dots/stage.tsx";
import { useEvery } from "@/dots/use-field.ts";
import { cn } from "@/lib/cn.ts";
import { actions, type Channel, queries, type Request } from "@/lib/data";
import { count, spaced } from "@/lib/format";
import { useLive } from "@/lib/live.ts";
import { Hops, network, type Post } from "@/pictures/network.tsx";
import { Badge, Page } from "@/ui/basics";
import { Icon } from "@/ui/icon";
import { iconDots, useIconDots } from "@/ui/icon-dots.ts";
import { Loading, LoadError } from "@/ui/table";
import { ChannelSheet } from "./channel-sheet";
import { providerText } from "./providers.ts";

const EVERY = "";
const MOST = 10;
const inOrder = (a: Channel, b: Channel) => a.rules.priority - b.rules.priority || b.rules.weight - a.rules.weight;

export function Channels() {
  const [open, setOpen] = useState<{ id: string | null; tab?: "models" } | null>(null);
  const { data, error } = useQuery(queries.channels());
  const groups = useQuery(queries.groups()).data?.items;
  const channels = useMemo(() => data?.toSorted(inOrder), [data]);
  const chosen = open?.id ? data?.find((channel) => channel.id === open.id) : undefined;
  return (
    <>
      {channels && channels.length > 0 ? (
        <Network channels={channels} onAdd={() => setOpen({ id: null })} />
      ) : (
        <Page
          title={data ? "还没有渠道。" : "渠道。"}
          lead={data ? "渠道是模型接口的来源。添加一个供应商账号，再给它添加模型。" : "正在读取。"}
          actions={<Button onClick={() => setOpen({ id: null })}>添加渠道</Button>}
        >
          {error ? <LoadError error={error} /> : data ? null : <Loading />}
        </Page>
      )}
      <ul className="mt-6">
        {channels?.map((channel, index) => (
          <ChannelRow
            key={channel.id}
            channel={channel}
            index={index}
            groups={groups?.filter((group) => group.channels.includes(channel.id)).map((group) => group.name)}
            onOpen={(tab) => setOpen({ id: channel.id, tab })}
          />
        ))}
      </ul>
      {open && (open.id === null || chosen) ? (
        <ChannelSheet
          key={open.id ?? "new"}
          channel={chosen}
          start={open.tab}
          onMade={(id) => setOpen({ id, tab: "models" })}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </>
  );
}

/** A channel whose last three requests all failed is shown as down. */
function failing(latest: readonly Request[] | null): ReadonlySet<string> {
  const seen = new Map<string, boolean[]>();
  for (const request of latest ?? [])
    for (const step of request.steps.toReversed())
      if (step.channel && step.result !== "skipped")
        seen.set(step.channel, [...(seen.get(step.channel) ?? []), step.result === "failed"]);
  return new Set([...seen].filter(([, bad]) => bad.length >= 3 && bad.slice(0, 3).every(Boolean)).map(([id]) => id));
}

/** The order in which one request would try the channels, drawn by weight among equals. */
function rehearse(channels: readonly Channel[], broken: ReadonlySet<string>, turn: number) {
  const legs: { id: string; bad: boolean }[] = [];
  let rest = channels.filter((channel) => channel.enabled);
  while (rest.length > 0 && legs.length < 4) {
    const tier = rest.filter((channel) => channel.rules.priority === rest[0]!.rules.priority);
    let at = ((turn * 0.618) % 1) * tier.reduce((sum, channel) => sum + channel.rules.weight, 0);
    const next = tier.find((channel) => (at -= channel.rules.weight) < 0) ?? tier[0]!;
    legs.push({ id: next.id, bad: broken.has(next.id) });
    if (!broken.has(next.id)) break;
    rest = rest.filter((channel) => channel !== next);
  }
  return legs;
}

function Network({ channels, onAdd }: { channels: readonly Channel[]; onAdd: () => void }) {
  const [model, setModel] = useState(EVERY);
  const [supposed, setSupposed] = useState<ReadonlySet<string>>(new Set());
  const hops = useRef<Hops>(null);
  hops.current ??= new Hops();
  const turn = useRef(0);
  const version = useIconDots(channels);
  const names = [...new Set(channels.flatMap((channel) => channel.models.map((item) => item.name)))].sort();
  const serving = useMemo(
    () => channels.filter((channel) => model === EVERY || channel.models.some((item) => item.name === model)),
    [channels, model],
  );
  const shown = serving.slice(0, MOST);
  const trying = supposed.size > 0;
  const latest = useLive("all", 60, (request) => {
    if (trying || (model !== EVERY && request.model !== model)) return;
    hops.current?.send(
      request.steps.flatMap((step) =>
        step.channel && step.result !== "skipped" ? [{ id: step.channel, bad: step.result === "failed" }] : [],
      ),
    );
  });
  useEvery(720, () => {
    if (trying) hops.current?.send(rehearse(serving, supposed, turn.current++));
  });
  const real = failing(latest);
  const down = trying ? supposed : real;
  const facts = [...down].sort().join();
  const draw = useMemo(
    () => {
      const posts = shown.map((channel): Post => {
        const state = !channel.enabled ? "off" : down.has(channel.id) ? "down" : "up";
        const tier = serving.filter((other) => other.enabled && other.rules.priority === channel.rules.priority);
        const share = channel.rules.weight / tier.reduce((sum, other) => sum + other.rules.weight, 0);
        const order = `优先级 ${channel.rules.priority}${
          model !== EVERY && tier.length > 1 ? `，分到 ${Math.round(share * 100)}%` : ""
        }`;
        const note =
          state === "off" ? (
            "已停用"
          ) : state === "down" ? (
            <i className="text-destructive not-italic">{trying ? "假设坏了" : "最近 3 次都失败"}</i>
          ) : (
            order
          );
        return { id: channel.id, name: channel.name, outline: iconDots(channel), state, note };
      });
      return network(posts, hops.current!);
    },
    // facts stands for the set of channels that are down.
    [serving, facts, trying, model, version],
  );
  const telling = tell(serving, down, trying, model);
  const clear = () => {
    hops.current!.packets = [];
  };
  return (
    <Page title={telling.title} lead={telling.lead} actions={<Button onClick={onAdd}>添加渠道</Button>}>
      <Stage label={`${telling.title}${telling.lead}`} draw={draw} flight={{ ms: 700, spread: 200 }} />
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <Select
          label="看哪个模型"
          className="min-h-11 max-w-72"
          value={model}
          options={[{ value: EVERY, text: "全部模型" }, ...names.map((name) => ({ value: name, text: name }))]}
          onChange={(next) => {
            clear();
            setSupposed(new Set());
            setModel(next);
          }}
        />
        {model !== EVERY && serving.length > 0 ? (
          <>
            <span>假设它坏了会怎样</span>
            <span className="flex flex-wrap gap-2">
              {serving
                .filter((channel) => channel.enabled)
                .map((channel) => (
                  <Chip
                    key={channel.id}
                    tone="destructive"
                    pressed={supposed.has(channel.id)}
                    onPress={(on) => {
                      clear();
                      setSupposed((before) => {
                        const next = new Set(before);
                        if (on) next.add(channel.id);
                        else next.delete(channel.id);
                        return next;
                      });
                    }}
                  >
                    {channel.name}
                  </Chip>
                ))}
            </span>
          </>
        ) : (
          <span>选一个模型，可以试试某个渠道坏了会怎样。</span>
        )}
        {serving.length > MOST ? <span>图里只画前 {MOST} 个渠道。</span> : null}
      </div>
    </Page>
  );
}

function tell(channels: readonly Channel[], down: ReadonlySet<string>, trying: boolean, model: string) {
  const on = channels.filter((channel) => channel.enabled);
  const bad = on.filter((channel) => down.has(channel.id));
  const [next] = on.filter((channel) => !down.has(channel.id));
  const what = model === EVERY ? "" : `${model} 的`;
  if (on.length === 0) return { title: `${what}渠道都停用了。`, lead: "用户现在调用不到，打开下面的开关就能恢复。" };
  if (bad.length === 0)
    return {
      title: `${what ? `${what}请求有` : ""}${count(on.length)} 个渠道${what ? "可走" : "在用"}。`,
      lead: "优先级数字小的先用，同一级按权重分流，失败就换下一个。",
    };
  const names = bad.map((channel) => channel.name).join("、");
  const start = trying ? `假设${spaced(names)}坏了。` : `${names} 最近一直失败。`;
  if (!next) return { title: start, lead: "请求会换到备用模型，没有设置备用模型时，用户会看到失败原因。" };
  return {
    title: start,
    lead:
      model === EVERY ? "提供同一个模型的其他渠道会自动接手。" : `请求自动换到${spaced(next.name)}，用户照常收到回答。`,
  };
}

function ChannelRow({
  channel,
  index,
  groups,
  onOpen,
}: {
  channel: Channel;
  index: number;
  groups: readonly string[] | undefined;
  onOpen: (tab?: "models") => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => actions.setChannelEnabled(channel.id, enabled),
    onSuccess: (_, enabled) => toast(enabled ? `${channel.name} 已启用` : `${channel.name} 已停用`),
    onError: (error) => toast(`操作失败：${error.message}`),
    onSettled: () => client.invalidateQueries(),
  });
  const enabled = toggle.isPending ? toggle.variables : channel.enabled;
  const { priority, weight, rpm, timeout } = channel.rules;
  return (
    <li
      aria-label={channel.name}
      style={{ "--i": Math.min(index, 12) }}
      className="rise grid min-h-[86px] grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2.5 border-t py-3.5 leading-snug lg:grid-cols-[48px_minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto_auto]"
    >
      <Icon icon={channel.icon} name={channel.name} size="lg" className={cn(!enabled && "opacity-45")} />
      <div className={cn("min-w-0 transition-opacity", !enabled && "opacity-45")}>
        <b className="block truncate font-semibold">{channel.name}</b>
        <span className="text-muted-foreground block truncate text-sm">{providerText(channel.provider)}</span>
      </div>
      <div className={cn("min-w-0 transition-opacity max-lg:hidden", !enabled && "opacity-45")}>
        优先级 {priority}，权重 {weight}
        <span className="text-muted-foreground block truncate text-sm">
          {rpm === null ? "不限速" : `每分钟 ${count(rpm)} 次`}，{timeout === null ? "默认超时" : `${timeout} 秒超时`}
        </span>
      </div>
      <div className="min-w-0 max-lg:col-span-3 max-lg:row-start-2">
        {groups?.length === 0 ? (
          <>
            <Badge tone="bad">没有加入分组</Badge>
            <span className="text-muted-foreground block text-sm">用户用不到它的模型</span>
          </>
        ) : (
          <>
            <span className="text-muted-foreground block text-sm">所在分组</span>
            <span className="block truncate">{groups?.join("，")}</span>
          </>
        )}
      </div>
      <Switch
        className="max-lg:col-start-3 max-lg:row-start-1"
        checked={enabled}
        disabled={toggle.isPending}
        aria-label={`启用 ${channel.name}`}
        onCheckedChange={(next) => toggle.mutate(next)}
      />
      <div className="flex gap-2 max-lg:col-span-3 max-lg:row-start-3">
        <Button size="sm" variant="secondary" aria-label={`${channel.name} 的模型`} onClick={() => onOpen("models")}>
          {count(channel.models.length)} 个模型
        </Button>
        <Button size="sm" variant="secondary" aria-label={`设置 ${channel.name}`} onClick={() => onOpen()}>
          设置
        </Button>
      </div>
    </li>
  );
}
