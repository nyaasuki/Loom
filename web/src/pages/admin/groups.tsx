/** Groups: what users choose, what it costs them, and which channels stand behind it. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { SureButton } from "@/components/sure-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { field } from "@/dots/field.ts";
import { Glyph } from "@/dots/glyph.tsx";
import { Stage } from "@/dots/stage.tsx";
import { cn } from "@/lib/cn.ts";
import { actions, type Channel, type Group, queries, type Tag } from "@/lib/data";
import { count } from "@/lib/format";
import { covers, move, words } from "@/lib/groups.ts";
import { groupMap } from "@/pictures/map.tsx";
import { Badge, Page, Panel } from "@/ui/basics";
import { Icon } from "@/ui/icon";
import { Loading, LoadError } from "@/ui/table";
import { ratioText, Tags } from "../group-parts";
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
  const title = !groups ? "分组。" : groups.length === 0 ? "还没有分组。" : "用户只看到分组，看不到渠道。";
  const lead = !groups
    ? "正在读取。"
    : groups.length === 0
      ? "新建一个并选择渠道，用户才能使用渠道里的模型。"
      : `每个分组有自己的倍率，10 个点是 1 倍。${closed ? `${count(closed)} 个分组不让用户选。` : ""}`;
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
      {tags.length > 0 ? <TagPanel tags={tags} /> : null}
      {open ? (
        <GroupSheet group={open.group} channels={channels ?? []} tags={tags} onClose={() => setOpen(null)} />
      ) : null}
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
    used.map(({ name }) => ({ name, label: <Badge>{name}</Badge> })),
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
        !group.enabled ? "已停用" : group.selectable ? "用户可以选" : "用户看不到"
      }`,
    })),
    behind.map((channel) => ({
      id: channel.id,
      enabled: channel.enabled,
      label: (
        <span className="inline-flex max-w-full items-center gap-2">
          <Icon icon={channel.icon} name={channel.name} size="sm" className="bg-card! max-md:hidden" />
          <b className={cn("truncate font-semibold", channel.enabled && "text-foreground")}>{channel.name}</b>
        </span>
      ),
    })),
  );
}

/** Rows glide to their new places when the order changes. */
function useGlide(order: string) {
  const list = useRef<HTMLUListElement>(null);
  const before = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const now = new Map<string, number>();
    for (const row of list.current?.children ?? []) {
      const { id } = (row as HTMLElement).dataset;
      if (!id) continue;
      const top = (row as HTMLElement).offsetTop;
      now.set(id, top);
      const last = before.current.get(id);
      if (last !== undefined && last !== top && !field.calm)
        row.animate([{ translate: `0 ${last - top}px` }, { translate: "0 0" }], {
          duration: 480,
          easing: "cubic-bezier(.16,1,.3,1)",
        });
    }
    before.current = now;
  }, [order]);
  return list;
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
  const order = useMutation({
    scope: { id: "group-order" }, // One after another, so that the last order is the one that stays.
    mutationFn: (ids: readonly string[]) => actions.orderGroups(ids),
    onError: fail,
    onSettled: () => client.invalidateQueries({ queryKey: ["groups"] }),
  });
  const save = useMutation({
    mutationFn: (group: Group) => actions.updateGroup(group),
    onError: fail,
    onSettled: () => client.invalidateQueries(),
  });
  const ids = order.isPending ? order.variables : groups.map((group) => group.id);
  const sorted = ids.flatMap((id) => groups.find((group) => group.id === id) ?? []);
  const list = useGlide(ids.join());
  return (
    <ul ref={list}>
      {sorted.map((stored, index) => {
        const group = save.isPending && save.variables.id === stored.id ? save.variables : stored;
        const names = group.channels.map((id) => channels?.find((channel) => channel.id === id)?.name ?? "未知渠道");
        const done = work?.find((item) => item.group === group.id);
        const flip = (name: "selectable" | "automatic", text: string) => (
          <label className="flex items-center gap-2.5 text-sm">
            <Switch
              checked={group[name]}
              disabled={save.isPending}
              aria-label={`${text}：${group.name}`}
              onCheckedChange={(on) => save.mutate({ ...stored, [name]: on })}
            />
            {text}
          </label>
        );
        return (
          <li
            key={group.id}
            data-id={group.id}
            aria-label={group.name}
            className="grid min-h-[92px] grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 border-t py-3.5 leading-snug lg:grid-cols-[40px_minmax(0,1.3fr)_84px_minmax(0,1.3fr)_auto_auto]"
          >
            <Button
              variant="ghost"
              size="icon"
              className="size-10"
              aria-label={`${group.name} 上移`}
              disabled={index === 0 || order.isPending}
              onClick={() =>
                order.mutate(
                  move(
                    groups.map(({ id }) => id),
                    index,
                    index - 1,
                  ),
                )
              }
            >
              <Glyph mark="up" size={15} />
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
                {group.enabled ? null : <Badge tone="bad">已停用</Badge>}
                {done?.down ? <Badge tone="bad">现在连不上</Badge> : null}
                <Tags tags={group.tags} />
              </span>
              <span className={cn("block truncate text-sm", names.length > 0 && "text-muted-foreground")}>
                {names.length > 0 ? names.join("，") : <Badge tone="warn">还没有渠道</Badge>}
              </span>
              {done ? (
                <span className="text-muted-foreground block text-sm">近 7 天回答 {count(done.answered)} 次</span>
              ) : null}
            </div>
            <div className="flex gap-x-5 gap-y-2 max-lg:col-span-2 lg:flex-col">
              {flip("selectable", "允许用户选")}
              {flip("automatic", "参与自动")}
            </div>
            <Button
              size="sm"
              variant="secondary"
              aria-label={`设置 ${group.name}`}
              className="max-lg:col-start-3 max-lg:justify-self-end"
              onClick={() => onOpen({ group: stored })}
            >
              设置
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

function TagPanel({ tags }: { tags: readonly Tag[] }) {
  const models = useQuery(queries.models()).data;
  const names = useMemo(() => [...new Set(models?.map((model) => model.name))].sort(), [models]);
  return (
    <Panel title="标签对应哪些模型">
      <p className="text-muted-foreground -mt-2 mb-3 max-w-[64ch]">
        模型名称里包含其中一个词，就按用户给这个标签排的分组顺序调用。多个词用逗号分开，不区分大小写。
      </p>
      <ul>
        {tags.map((tag) => (
          <TagRow key={`${tag.name}:${tag.keywords.join()}`} tag={tag} names={names} />
        ))}
      </ul>
    </Panel>
  );
}

function TagRow({ tag, names }: { tag: Tag; names: readonly string[] }) {
  const client = useQueryClient();
  const toast = useToast();
  const stored = tag.keywords.join("，");
  const [text, setText] = useState(stored);
  const typed = words(text);
  const hits = names.filter((name) => covers(typed, name));
  const save = useMutation({
    mutationFn: () => actions.saveTag({ name: tag.name, keywords: typed }),
    onSuccess: async () => {
      toast(`标签 ${tag.name} 已保存`);
      await client.invalidateQueries();
    },
    onError: (error) => toast(`没有保存：${error.message}`),
  });
  const changed = typed.join() !== tag.keywords.join();
  return (
    <li>
      <form
        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-t py-3 lg:grid-cols-[110px_minmax(0,300px)_minmax(0,1fr)_auto]"
        onSubmit={(event) => {
          event.preventDefault();
          if (changed && typed.length > 0) save.mutate();
        }}
      >
        <span>
          <Badge>{tag.name}</Badge>
        </span>
        <span className="max-lg:col-span-2 max-lg:row-start-2">
          <Input
            aria-label={`${tag.name} 的关键词`}
            value={text}
            onChange={(event) => setText(event.target.value)}
            aria-invalid={typed.length === 0}
          />
        </span>
        <span className="text-muted-foreground min-w-0 truncate text-sm max-lg:col-span-2" title={hits.join("，")}>
          {typed.length === 0 ? "至少填一个词" : hits.length > 0 ? hits.join("，") : "没有匹配的模型"}
        </span>
        <span className="flex justify-end max-lg:col-start-2 max-lg:row-start-1">
          {changed ? (
            <Button type="submit" size="sm" busy={save.isPending} disabled={typed.length === 0}>
              保存
            </Button>
          ) : (
            <SureButton
              label={`删除标签 ${tag.name}`}
              sure="确认删除"
              onSure={async () => {
                await actions.deleteTag(tag.name);
                await client.invalidateQueries();
                toast(`标签 ${tag.name} 已删除`);
              }}
            />
          )}
        </span>
      </form>
    </li>
  );
}
