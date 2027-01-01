/** What one dollar buys from each model, group by group. */
import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { Input } from "@/components/ui/input";
import { Meter } from "@/dots/meter.tsx";
import { type Offer, type OfferedGroup, type OfferedModel, queries } from "@/lib/data";
import { compact, money, perMillion } from "@/lib/format";
import { Badge, Page } from "@/ui/basics";
import { Icon } from "@/ui/icon";
import { Loading, LoadError } from "@/ui/table";
import { ratioText } from "../group-parts";

/** How many tokens one dot stands for. */
const PER_DOT = 50_000;
const DOTS = 50;

const context = (tokens: number | null) =>
  tokens === null
    ? "上下文长度未知"
    : `最长 ${tokens >= 1_000_000 ? `${Number((tokens / 1_000_000).toFixed(1))}M` : `${Math.round(tokens / 1000)}K`} 上下文`;

export function UserModels() {
  const [search, setSearch] = useState("");
  const { data, error } = useQuery(queries.offeredModels());
  const groups = useQuery(queries.offeredGroups()).data?.items;
  const needle = useDeferredValue(search.trim().toLowerCase());
  const rows = data?.filter((model) => model.name.toLowerCase().includes(needle));
  const grouped = data?.some((model) => model.offers.length > 1) ?? false;
  return (
    <Page
      title={data?.length === 0 ? "还没有开放的模型。" : "1 美元能买多少输出。"}
      lead={
        data?.length === 0
          ? "请联系管理员。"
          : `一个点是 5 万 tokens${grouped ? "，同一个模型在不同分组里价格不同" : ""}。`
      }
      actions={
        <Input
          type="search"
          aria-label="搜索模型"
          placeholder="搜索模型"
          boxClassName="w-72 max-md:w-full"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      }
    >
      {error ? <LoadError error={error} /> : null}
      {!data && !error ? <Loading /> : null}
      <ul>{rows?.map((model, index) => <ModelRow key={model.name} model={model} index={index} groups={groups} />)}</ul>
      {rows?.length === 0 && needle ? (
        <p className="text-muted-foreground border-t py-10">没有匹配的模型，换个关键词试试。</p>
      ) : null}
      {data && data.length > 0 ? (
        <p className="text-muted-foreground text-sm">
          价格按每百万 tokens 计算，和实际扣款一致。走了多个分组时，按最后回答的那个分组收费。
        </p>
      ) : null}
    </Page>
  );
}

function ModelRow({
  model,
  index,
  groups,
}: {
  model: OfferedModel;
  index: number;
  groups: readonly OfferedGroup[] | undefined;
}) {
  const offers = model.offers.toSorted((a, b) => (a.output ?? 0) - (b.output ?? 0));
  return (
    <li
      aria-label={model.name}
      style={{ "--i": Math.min(index, 12) }}
      className="rise grid gap-x-8 gap-y-3 border-t py-5 leading-snug lg:grid-cols-[minmax(0,240px)_minmax(0,1fr)]"
    >
      <div className="min-w-0">
        <b className="block text-[17px] font-semibold break-words">{model.name}</b>
        <span className="text-muted-foreground block text-sm">{context(model.max_input_tokens)}</span>
      </div>
      <div className="grid gap-3.5">
        {offers.map((offer) => (
          <OfferRow
            key={offer.group}
            offer={offer}
            model={model.name}
            group={groups?.find((group) => group.id === offer.group)}
          />
        ))}
      </div>
    </li>
  );
}

function OfferRow({ offer, model, group }: { offer: Offer; model: string; group: OfferedGroup | undefined }) {
  const tokens = offer.output ? 1 / offer.output : null;
  const name = group?.name ?? (offer.group === null ? "不分组" : "分组");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 md:grid-cols-[minmax(0,290px)_minmax(0,1fr)_190px]">
      <span className="flex min-w-0 items-center gap-2.5 max-md:col-span-2">
        <Icon icon={group?.icon ?? ""} name={name} size="sm" />
        <b className="truncate font-semibold">{name}</b>
        {group ? (
          <span className="text-brand text-sm font-semibold whitespace-nowrap">{ratioText(group.ratio)}</span>
        ) : null}
        {offer.automatic ? <Badge>自动</Badge> : null}
      </span>
      <div className="min-w-0 max-md:col-span-2 max-md:row-start-2">
        {tokens === null ? (
          <span className="text-muted-foreground text-sm">不按输出 tokens 收费</span>
        ) : (
          <Meter
            share={Math.min(1, tokens / PER_DOT / DOTS)}
            tint="blue"
            dots={DOTS}
            largest={11}
            label={`${model} 走${name}，1 美元约买 ${compact(tokens)} tokens 输出`}
          />
        )}
      </div>
      <span className="text-[15px] max-md:text-muted-foreground max-md:col-span-2 max-md:text-sm md:text-right">
        输入 {perMillion(offer.input)}，输出 {perMillion(offer.output)}
        {offer.fee > 0 ? (
          <span className="text-muted-foreground block text-sm">每次请求另加 {money(offer.fee)}</span>
        ) : null}
      </span>
    </div>
  );
}
