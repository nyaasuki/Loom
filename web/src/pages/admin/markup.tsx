/** Tags: what kind of model each one is, and how far its price is above or below the official one. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { SaveBar } from "@/components/save-bar";
import { useSortable } from "@/components/sortable.ts";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/checks";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { useToast } from "@/components/ui/toast";
import { Glyph } from "@/dots/glyph.tsx";
import { Stage } from "@/dots/stage.tsx";
import { cn } from "@/lib/cn.ts";
import { actions, type FullTag, type Markup, type MarkupChange, queries } from "@/lib/data";
import { money } from "@/lib/format";
import { coins } from "@/pictures/coins.ts";
import { Notice, Page } from "@/ui/basics";
import { Icon } from "@/ui/icon";
import { Loading, LoadError } from "@/ui/table";
import { TagSheet } from "./tag-sheet.tsx";

const OTHER = "";
/** As typed, so that an unfinished number survives. */
type Row = { percent: string; fee: string };
type Draft = Readonly<Record<string, Row | null>>;

const rowOf = ({ percentage, fixed_amount }: Markup): Row => ({
  percent: String(Number((percentage * 100).toPrecision(10))),
  fee: String(fixed_amount),
});
const markupOf = ({ percent, fee }: Row): Markup => ({
  percentage: Number((Number(percent) / 100).toPrecision(10)),
  fixed_amount: Number(fee),
});
const isWrong = ({ percent, fee }: Row) =>
  percent.trim() === "" ||
  fee.trim() === "" ||
  !(Number(percent) >= -100 && Number(percent) <= 1000 && Number(fee) >= 0);

export function MarkupPage() {
  const { data, error } = useQuery(queries.tags());
  if (data) return <Tags key={JSON.stringify(data)} tags={data.items} other={data.other} changes={data.changes} />;
  return (
    <Page title="标签与加价。" lead="正在读取。">
      {error ? <LoadError error={error} /> : <Loading />}
    </Page>
  );
}

function Tags({ tags, other, changes }: { tags: readonly FullTag[]; other: Markup; changes: readonly MarkupChange[] }) {
  const client = useQueryClient();
  const toast = useToast();
  const saved = useMemo(
    (): Draft => ({
      [OTHER]: rowOf(other),
      ...Object.fromEntries(tags.map(({ name, markup }) => [name, markup && rowOf(markup)])),
    }),
    [tags, other],
  );
  const [draft, setDraft] = useState(saved);
  const [shown, setShown] = useState(OTHER);
  const [open, setOpen] = useState<{ tag?: FullTag } | null>(null);
  const names = tags.map((tag) => tag.name);
  const changed = [OTHER, ...names].filter((name) => JSON.stringify(saved[name]) !== JSON.stringify(draft[name]));
  const general = draft[OTHER]!;
  const save = useMutation({
    mutationFn: () =>
      actions.saveTags(
        tags.map(({ models: _, ...tag }) => ({ ...tag, markup: draft[tag.name] ? markupOf(draft[tag.name]!) : null })),
        markupOf(general),
      ),
    onSuccess: async () => {
      await client.invalidateQueries();
      toast("加价已保存，立即生效");
    },
    onError: (error) => toast(`没有保存：${error.message}`),
  });
  const sort = useMutation({
    mutationFn: (ids: readonly string[]) =>
      actions.saveTags(
        ids.flatMap((id) => tags.filter((tag) => tag.name === id)).map(({ models: _, ...tag }) => tag),
        other,
      ),
    onError: (error) => toast(`没有保存：${error.message}`),
    onSettled: () => client.invalidateQueries(),
  });
  const { list, order, handle } = useSortable(names, sort.mutateAsync);
  const row = draft[shown] ?? general;
  const extra = Math.max(-100, Number(row.percent) || 0) / 100;
  const fee = Math.max(0, Number(row.fee) || 0);
  const draw = useMemo(() => coins(extra), [extra]);
  const title = `${shown ? `${shown} ` : ""}官方价 $1，加价后 ${money(1 + extra)}。`;
  const lead = `${fee > 0 ? `每次请求再加 ${money(fee)}。` : ""}用户付的再乘分组倍率。`;
  const change = (name: string, next: Row | null) => {
    setShown(name);
    setDraft({ ...draft, [name]: next });
  };
  const wrong = Object.values(draft).some((item) => item !== null && isWrong(item));
  const line = (name: string, tag?: FullTag) => {
    const own = draft[name];
    const value = own ?? general;
    const label = tag?.name ?? "其他模型";
    const shared = { type: "number", step: "any" } as const;
    return (
      <li
        key={name}
        data-id={tag ? name : undefined}
        aria-label={label}
        className="data-held:bg-card grid min-h-[88px] grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-t py-3.5 leading-snug data-held:relative data-held:z-10 data-held:rounded-[18px] lg:grid-cols-[40px_minmax(0,1.1fr)_minmax(0,1fr)_120px_150px_116px_70px]"
        onFocus={() => setShown(name)}
        onPointerDown={() => setShown(name)}
      >
        {tag ? (
          <Button
            variant="ghost"
            size="icon"
            className="size-10 cursor-grab touch-none active:cursor-grabbing"
            aria-label={`${label}，拖动或按上下方向键换顺序`}
            title="拖动换顺序"
            {...handle(name)}
          >
            <Glyph mark="grip" size={17} />
          </Button>
        ) : (
          <span />
        )}
        <div className="flex min-w-0 items-center gap-3">
          <Icon icon={tag?.icon ?? ""} name={label} />
          <span className="min-w-0">
            <b className="block truncate font-semibold">{label}</b>
            <span className="text-muted-foreground block truncate text-sm" title={tag?.models.join("，")}>
              {tag ? tag.models.join("，") || "没有匹配的模型" : "没有匹配到标签"}
            </span>
          </span>
        </div>
        <Slider
          label={`${label}加价`}
          className={cn("max-lg:order-3 max-lg:col-span-3", !own && "opacity-45")}
          value={Number(value.percent) || 0}
          min={-100}
          max={100}
          from={0}
          step={1}
          onChange={(next) => change(name, { ...value, percent: String(next) })}
        />
        <div className="grid grid-cols-2 gap-4 max-lg:order-4 max-lg:col-span-3 lg:contents">
          <label className="flex items-center gap-2">
            <Input
              {...shared}
              aria-label={`${label}加价，百分比`}
              min="-100"
              max="1000"
              boxClassName={cn("min-h-11 pr-4", !own && "opacity-60")}
              className="min-h-10 text-right"
              value={value.percent}
              onChange={(event) => change(name, { ...value, percent: event.target.value })}
            />
            %
          </label>
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground text-sm whitespace-nowrap">每次加</span>
            <Input
              {...shared}
              min="0"
              before="$"
              aria-label={`${label}每次请求加收，美元`}
              boxClassName={cn("min-h-11 pr-4", !own && "opacity-60")}
              className="min-h-10"
              value={value.fee}
              onChange={(event) => change(name, { ...value, fee: event.target.value })}
            />
          </label>
        </div>
        <span className="flex justify-end max-lg:order-2">
          {tag ? (
            <Chip
              pressed={!own}
              className="min-h-10 px-4 text-[15px]"
              onPress={(follow) => change(name, follow ? null : value)}
            >
              跟随其他
            </Chip>
          ) : null}
        </span>
        <span className="flex justify-end max-lg:order-5 max-lg:col-span-3">
          {tag ? (
            <Button size="sm" variant="secondary" aria-label={`设置 ${label}`} onClick={() => setOpen({ tag })}>
              设置
            </Button>
          ) : null}
        </span>
      </li>
    );
  };
  return (
    <Page title={title} lead={lead} actions={<Button onClick={() => setOpen({})}>新建标签</Button>}>
      <Stage
        label={`${title}${lead}`}
        draw={draw}
        flight={{ ms: 320, spread: 60 }}
        className="h-[clamp(200px,32vh,300px)]"
      />
      {changes.length > 0 ? <Convert changes={changes} /> : null}
      {extra === -1 && fee === 0 ? <Notice tone="warn">下调 100%，这些模型将免费。</Notice> : null}
      <section>
        <p className="text-muted-foreground mb-4">按模型名称匹配。符合多个标签时，用排在最前的一个。</p>
        <ul ref={list}>
          {order.map((name) =>
            line(
              name,
              tags.find((tag) => tag.name === name),
            ),
          )}
        </ul>
        <ul>{line(OTHER)}</ul>
      </section>
      {open ? <TagSheet tag={open.tag} tags={tags} other={other} onClose={() => setOpen(null)} /> : null}
      {changed.length > 0 ? (
        <SaveBar
          text={
            wrong
              ? "加价范围 -100% 到 1000%，每次加收不能小于 0"
              : `改了 ${changed.map((name) => name || "其他模型").join("、")} 的加价`
          }
          busy={save.isPending}
          disabled={wrong}
          onSave={() => save.mutate()}
          onUndo={() => setDraft(saved)}
        />
      ) : null}
    </Page>
  );
}

const markupText = ({ percentage, fixed_amount }: Markup) =>
  `${percentage > 0 ? "+" : ""}${Number((percentage * 100).toFixed(2))}%${
    fixed_amount > 0 ? `，每次 ${money(fixed_amount)}` : ""
  }`;

/** Earlier versions kept a markup for each provider. Those hold until an administrator agrees to new prices. */
function Convert({ changes }: { changes: readonly MarkupChange[] }) {
  const client = useQueryClient();
  const toast = useToast();
  const convert = useMutation({
    mutationFn: actions.convertMarkups,
    onSuccess: async () => {
      await client.invalidateQueries();
      toast("已改为按标签加价");
    },
    onError: (error) => toast(`没有保存：${error.message}`),
  });
  return (
    <section aria-label="旧的加价" data-on="panel" className="bg-secondary rounded-[24px] px-6 py-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <span className="leading-snug">
          <b className="block font-semibold">旧版按供应商的加价仍在生效</b>
          <span className="text-muted-foreground block text-sm">改为按标签后，以下模型的价格会变化。</span>
        </span>
        <Button busy={convert.isPending} onClick={() => convert.mutate()}>
          改为按标签加价
        </Button>
      </div>
      <ul className="mt-4 max-h-72 overflow-y-auto">
        {changes.map(({ model, before, after }, index) => (
          <li key={index} className="flex min-h-11 items-center justify-between gap-4 border-t">
            <b className="min-w-0 truncate font-semibold">{model}</b>
            <span className="whitespace-nowrap">
              {markupText(before)} 改为 {markupText(after)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
