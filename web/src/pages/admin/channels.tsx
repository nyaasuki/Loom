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
import { actions, type Channel, type Group, queries, type Request } from "@/lib/data";
import { count, spaced } from "@/lib/format";
import { useLive } from "@/lib/live.ts";
import { faultOf, inTurn } from "@/lib/serving.ts";
import { Hops, network, type Post } from "@/pictures/network.tsx";
import { Badge, Page } from "@/ui/basics";
import { Icon } from "@/ui/icon";
import { iconDots, useIconDots } from "@/ui/icon-dots.ts";
import { Loading, LoadError } from "@/ui/table";
import { ChannelSheet } from "./channel-sheet";
import { Tags } from "../group-parts";
import { tagsOf } from "./group-sheet.tsx";
import { linkText } from "./providers.ts";

const EVERY = "";
const MOST = 10;
type Turn = ReturnType<typeof inTurn>[number];

export function Channels() {
  const [open, setOpen] = useState<{ id: string | null; tab?: "models" } | null>(null);
  const { data, error } = useQuery(queries.channels());
  const groups = useQuery(queries.groups()).data?.items;
  // In the order in which requests reach them, and then those that no request reaches.
  const channels = useMemo(
    () => data && [...new Set([...inTurn(data, groups ?? []).map(({ channel }) => channel), ...data])],
    [data, groups],
  );
  const chosen = open?.id ? data?.find((channel) => channel.id === open.id) : undefined;
  return (
    <>
      {channels && channels.length > 0 ? (
        <Network channels={channels} groups={groups ?? []} onAdd={() => setOpen({ id: null })} />
      ) : (
        <Page
          title={data ? "还没有渠道。" : "渠道。"}
          lead={data ? "添加供应商账号以接入模型。" : "正在读取。"}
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
            groups={groups}
            onOpen={(tab) => setOpen({ id: channel.id, tab })}
          />
        ))}
      </ul>
      {open && (open.id === null || chosen) ? (
        <ChannelSheet key={open.id ?? "new"} channel={chosen} start={open.tab} onClose={() => setOpen(null)} />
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
function rehearse(turns: readonly Turn[], broken: ReadonlySet<string>, turn: number) {
  const legs: { id: string; bad: boolean }[] = [];
  let rest = turns.filter(({ channel }) => channel.enabled);
  while (rest.length > 0 && legs.length < 4) {
    const tier = rest.filter(({ step }) => step === rest[0]!.step).map(({ channel }) => channel);
    let at = ((turn * 0.618) % 1) * tier.reduce((sum, channel) => sum + channel.rules.weight, 0);
    const next = tier.find((channel) => (at -= channel.rules.weight) < 0) ?? tier[0]!;
    legs.push({ id: next.id, bad: broken.has(next.id) });
    if (!broken.has(next.id)) break;
    rest = rest.filter(({ channel }) => channel !== next);
  }
  return legs;
}

function Network({
  channels,
  groups,
  onAdd,
}: {
  channels: readonly Channel[];
  groups: readonly Group[];
  onAdd: () => void;
}) {
  const [model, setModel] = useState(EVERY);
  const [supposed, setSupposed] = useState<ReadonlySet<string>>(new Set());
  const hops = useRef<Hops>(null);
  hops.current ??= new Hops();
  const turn = useRef(0);
  const version = useIconDots(channels);
  const names = [
    ...new Set(channels.flatMap((channel) => channel.models.filter((item) => !item.blocked).map((item) => item.name))),
  ].sort();
  const serving = useMemo(
    () =>
      channels.filter(
        (channel) => model === EVERY || channel.models.some((item) => item.name === model && !item.blocked),
      ),
    [channels, model],
  );
  const turns = useMemo(() => inTurn(serving, groups), [serving, groups]);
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
    if (trying) hops.current?.send(rehearse(turns, supposed, turn.current++));
  });
  const real = failing(latest);
  const down = trying ? supposed : real;
  const facts = [...down].sort().join();
  const draw = useMemo(
    () => {
      const posts = shown.map((channel): Post => {
        const step = turns.find((other) => other.channel === channel)?.step;
        const fault = !channel.enabled
          ? "已停用"
          : faultOf(channel, groups) ?? (step === undefined ? "需手动添加" : null);
        const state = fault ? "off" : down.has(channel.id) ? "down" : "up";
        const tier = turns
          .filter((other) => other.step === step && other.channel.enabled)
          .map((other) => other.channel);
        const share = channel.rules.weight / tier.reduce((sum, other) => sum + other.rules.weight, 0);
        const order =
          model !== EVERY && tier.length > 1
            ? `分到 ${Math.round(share * 100)}%`
            : `${count(channel.models.length)} 个模型`;
        const note =
          state === "off" ? (
            fault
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
    [serving, turns, facts, trying, model, version],
  );
  const telling = tell(serving, turns, down, trying, model);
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
          <span>选择模型后可模拟渠道故障。</span>
        )}
        {serving.length > MOST ? <span>图中仅显示前 {MOST} 个渠道。</span> : null}
      </div>
    </Page>
  );
}

function tell(
  channels: readonly Channel[],
  turns: readonly Turn[],
  down: ReadonlySet<string>,
  trying: boolean,
  model: string,
) {
  const on = channels.filter((channel) => channel.enabled);
  const bad = on.filter((channel) => down.has(channel.id));
  const next = turns.find(({ channel }) => channel.enabled && !down.has(channel.id))?.channel;
  const what = model === EVERY ? "" : `${model} 的`;
  if (on.length === 0) return { title: `${what}渠道已全部停用。`, lead: "用户无法调用。" };
  if (bad.length === 0)
    return {
      title: `${what ? `${what}请求有` : ""}${count(on.length)} 个渠道${what ? "可用" : "已启用"}。`,
      lead: "按分组和分组内的顺序调用，失败自动切换。",
    };
  const names = bad.map((channel) => channel.name).join("、");
  const start = trying ? `模拟${spaced(names)}故障。` : `${names} 连接异常。`;
  if (!next) return { title: start, lead: "没有其他可用渠道，将切换到备用模型。" };
  return {
    title: start,
    lead: model === EVERY ? "已自动切换到同模型的其他渠道。" : `请求自动切换到${spaced(next.name)}。`,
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
  groups: readonly Group[] | undefined;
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
  const { rpm } = channel.rules;
  const fault = groups && enabled ? faultOf(channel, groups) : null;
  const inside = groups?.filter((group) => group.channels.includes(channel.id)).map((group) => group.name) ?? [];
  return (
    <li
      aria-label={channel.name}
      style={{ "--i": Math.min(index, 12) }}
      className="rise grid min-h-[86px] grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2.5 border-t py-3.5 leading-snug lg:grid-cols-[48px_minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto_auto]"
    >
      <Icon icon={channel.icon} name={channel.name} size="lg" className={cn(!enabled && "opacity-45")} />
      <div className={cn("min-w-0 transition-opacity", !enabled && "opacity-45")}>
        <b className="block truncate font-semibold">{channel.name}</b>
        <span className="text-muted-foreground block truncate text-sm">{linkText(channel)}</span>
      </div>
      <div className={cn("min-w-0 transition-opacity max-lg:hidden", !enabled && "opacity-45")}>
        <Tags tags={tagsOf([channel], [channel.id])} named />
        {rpm === null ? null : (
          <span className="text-muted-foreground block truncate text-sm">每分钟 {count(rpm)} 次</span>
        )}
      </div>
      <div className="min-w-0 max-lg:col-span-3 max-lg:row-start-2">
        {fault ? (
          <>
            <Badge tone="bad">{fault}</Badge>
            <span className="text-muted-foreground block truncate text-sm">{inside.join("，") || "用户无法调用"}</span>
          </>
        ) : (
          <>
            <span className="text-muted-foreground block text-sm">所在分组</span>
            <span className="block truncate">{inside.join("，") || "无"}</span>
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
