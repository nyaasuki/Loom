/** Groups: what users choose, what it costs them, and which channels stand behind it. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useSortable } from "@/components/sortable.ts";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { Glyph } from "@/dots/glyph.tsx";
import { Stage } from "@/dots/stage.tsx";
import { cn } from "@/lib/cn.ts";
import { actions, type Channel, type Group, queries, type Tag } from "@/lib/data";
import { count } from "@/lib/format";
import { tagName } from "@/lib/groups.ts";
import { shadowOf, workingChannels, workingModels } from "@/lib/serving.ts";
import { groupMap } from "@/pictures/map.tsx";
import { Badge, Page } from "@/ui/basics";
import { Icon } from "@/ui/icon";
import { Loading, LoadError } from "@/ui/table";
import { ratioText, TagMark, Tags } from "../group-parts";
import { GroupSheet } from "./group-sheet";

const MOST_GROUPS = 9;
const MOST_CHANNELS = 11;

export function Groups() {
  const [open, setOpen] = useState<{ group?: Group } | null>(null);
  const { data, error } = useQuery(queries.groups());
  const channels = useQuery(queries.channels()).data;
  const groups = data?.items;
  const tags = data?.tags ?? [];
  const closed = groups?.filter((group) => !group.selectable).length ?? 0;
  const draw = useMemo(
    () => (groups && channels && groups.length > 0 ? map(groups, data.tags, channels) : null),
    [groups, channels, data],
  );
  const title = !groups ? "分组。" : groups.length === 0 ? "还没有分组。" : `${count(groups.length)} 个分组。`;
  const lead = !groups
    ? "正在读取。"
    : groups.length === 0
      ? "渠道需加入分组后才对用户可用。"
      : closed
        ? `${count(closed)} 个仅指定用户可用。`
        : undefined;
  return (
    <Page title={title} lead={lead} actions={<Button onClick={() => setOpen({})}>新建分组</Button>}>
      {error ? <LoadError error={error} /> : null}
      {!data && !error ? <Loading /> : null}
      {draw && groups ? (
        <Stage
          label={`${groups.length} 个分组，连着 ${tags.length} 个标签和 ${channels?.length ?? 0} 个渠道`}
          draw={draw}
          flight={{ ms: 700, spread: 200 }}
          className="h-[clamp(320px,50vh,480px)]"
          onPick={(index) => groups[index] && setOpen({ group: groups[index] })}
        />
      ) : null}
      {groups && groups.length > 0 ? <Rows groups={groups} channels={channels} onOpen={setOpen} /> : null}
      {open ? <GroupSheet group={open.group} channels={channels ?? []} onClose={() => setOpen(null)} /> : null}
    </Page>
  );
}

function map(groups: readonly Group[], tags: readonly Tag[], channels: readonly Channel[]) {
  const shown = groups.slice(0, MOST_GROUPS);
  const used = tags.filter((tag) => shown.some((group) => group.tags.includes(tag.name))).slice(0, MOST_CHANNELS);
  const behind = channels
    .filter((channel) => shown.some((group) => group.channels.includes(channel.id)))
    .slice(0, MOST_CHANNELS);
  return groupMap(
    used.map(({ name }) => ({
      name,
      label: (
        <span className="text-foreground inline-flex items-center gap-2 font-semibold">
          {name ? <TagMark name={name} /> : null}
          <span className={name ? "max-md:sr-only" : undefined}>{tagName(name)}</span>
        </span>
      ),
    })),
    shown.map((group) => ({
      ...group,
      open: group.selectable,
      label: (
        <span className="inline-flex max-w-full items-center gap-2">
          <Icon icon={group.icon} name={group.name} size="sm" className="bg-card! max-md:hidden" />
          <b className="text-foreground truncate font-semibold">{group.name}</b>
          <span className="max-md:hidden">{ratioText(group.ratio)}</span>
        </span>
      ),
      tip: `${group.name}，${ratioText(group.ratio)}，${
        !group.enabled ? "已停用" : group.selectable ? "所有用户可用" : "仅指定用户可用"
      }`,
    })),
    behind.map((channel) => ({
      id: channel.id,
      enabled: workingModels(channel).length > 0,
      label: (
        <span className="inline-flex max-w-full items-center gap-2">
          <Icon icon={channel.icon} name={channel.name} size="sm" className="bg-card! max-md:hidden" />
          <b className={cn("truncate font-semibold", workingModels(channel).length > 0 && "text-foreground")}>
            {channel.name}
          </b>
        </span>
      ),
    })),
  );
}

function Rows({
  groups,
  channels,
  onOpen,
}: {
  groups: readonly Group[];
  channels: readonly Channel[] | undefined;
  onOpen: (open: { group: Group }) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const work = useQuery(queries.groupWork("all", undefined)).data;
  const fail = (problem: Error) => toast(`操作失败：${problem.message}`);
  const saveOrder = useMutation({
    scope: { id: "group-order" }, // One after another, so that the last order is the one that stays.
    mutationFn: (ids: readonly string[]) => actions.orderGroups(ids),
    onError: fail,
    onSettled: () => client.invalidateQueries({ queryKey: ["groups"] }),
  });
  const { list, order, handle } = useSortable(
    groups.map((group) => group.id),
    saveOrder.mutateAsync,
  );
  const sorted = order.flatMap((id) => groups.find((group) => group.id === id) ?? []);
  return (
    <section aria-label="分组的顺序">
      {groups.length > 1 ? (
        <p className="text-muted-foreground mb-4 max-w-[64ch]">推荐顺序。用户没有自己排时，按此顺序调用。</p>
      ) : null}
      <ul ref={list}>
        {sorted.map((group, index) => {
          const names = group.channels.map((id) => {
            const channel = channels?.find((other) => other.id === id);
            if (!channel) return channels ? "未知渠道" : "";
            const fault = !channel.enabled ? "已停用" : workingModels(channel).length === 0 ? "没有模型" : null;
            return fault ? `${channel.name}（${fault}）` : channel.name;
          });
          const empty = group.enabled && names.length > 0 && channels && workingChannels(group, channels).length === 0;
          const shadow = channels ? shadowOf(group, groups, channels) : null;
          const done = work?.find((item) => item.group === group.id);
          return (
            <li
              key={group.id}
              data-id={group.id}
              aria-label={group.name}
              className="grid min-h-[92px] grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 border-t py-3.5 leading-snug data-held:bg-card data-held:relative data-held:z-10 data-held:rounded-[18px] data-held:border-transparent data-held:shadow-[0_0_0_10px_var(--card),0_14px_44px_10px_rgb(20_20_19/0.16)] lg:grid-cols-[40px_minmax(0,1.3fr)_84px_minmax(0,1.3fr)_auto_auto]"
            >
              <Button
                variant="ghost"
                size="icon"
                className="size-10 cursor-grab touch-none active:cursor-grabbing"
                aria-label={`${group.name}，第 ${index + 1} 个，拖动或按上下方向键换顺序`}
                title="拖动换顺序"
                disabled={groups.length < 2}
                {...handle(group.id)}
              >
                <Glyph mark="grip" size={17} />
              </Button>
              <div className={cn("flex min-w-0 items-center gap-3.5", !group.enabled && "opacity-50")}>
                <Icon icon={group.icon} name={group.name} size="lg" />
                <span className="min-w-0">
                  <b className="block truncate font-semibold">{group.name}</b>
                  <span className="text-muted-foreground block truncate text-sm">{group.note || "没有说明"}</span>
                </span>
              </div>
              <b className="text-brand text-[19px] font-semibold max-lg:text-right">{ratioText(group.ratio)}</b>
              <div className="min-w-0 max-lg:col-span-3">
                <span className="flex flex-wrap items-center gap-1.5">
                  {empty ? <Badge tone="bad">没有可用模型</Badge> : null}
                  {done?.down ? <Badge tone="bad">现在连不上</Badge> : null}
                  <Tags tags={group.tags} named />
                </span>
                <span className={cn("block truncate text-sm", names.length > 0 && "text-muted-foreground")}>
                  {names.length > 0 ? names.join("，") : <Badge tone="warn">还没有渠道</Badge>}
                </span>
                {shadow ? (
                  <span className="text-destructive block text-sm">可用渠道均在 {shadow.name} 中，不能作备用</span>
                ) : null}
                {done ? (
                  <span className="text-muted-foreground block text-sm">近 7 天回答 {count(done.answered)} 次</span>
                ) : null}
              </div>
              <span className="text-muted-foreground text-sm max-lg:col-span-2">
                {!group.enabled
                  ? "已停用"
                  : group.selectable
                    ? "所有用户"
                    : `指定用户 ${count(group.members.length)} 人`}
                {group.enabled && !group.automatic ? <span className="block">需手动添加</span> : null}
              </span>
              <Button
                size="sm"
                variant="secondary"
                aria-label={`设置 ${group.name}`}
                className="max-lg:col-start-3 max-lg:justify-self-end"
                onClick={() => onOpen({ group })}
              >
                设置
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
