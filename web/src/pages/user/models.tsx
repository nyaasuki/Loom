import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type Offer, type OfferedModel, queries } from "@/lib/data";
import { count, money, perMillion } from "@/lib/format";
import { Input, Page } from "@/ui/basics";
import { Icon } from "@/ui/icon";
import { type Column, LoadError, Table } from "@/ui/table";
import { ratioText, Tags } from "../group-parts";

type Row = OfferedModel & { offer: Offer };

export function UserModels() {
  const [search, setSearch] = useState("");
  const { data, error } = useQuery(queries.offeredModels());
  const groups = useQuery(queries.offeredGroups()).data?.items;
  const needle = search.trim().toLowerCase();
  const rows = data
    ?.filter((model) => model.name.toLowerCase().includes(needle))
    .flatMap((model) => model.offers.map((offer): Row => ({ ...model, offer })));
  const grouped = rows?.some(({ offer }) => offer.group !== null) ?? false;
  const groupColumn: Column<Row> = {
    title: "分组",
    cell: ({ offer }) => {
      const group = groups?.find((item) => item.id === offer.group);
      if (!group) return offer.group === null ? <span className="text-muted">不分组</span> : null;
      return (
        <span className="inline-flex flex-wrap items-center gap-2">
          <Icon small icon={group.icon} name={group.name} />
          {group.name}（{ratioText(group.ratio)}）
          <Tags tags={group.tags} />
        </span>
      );
    },
  };
  return (
    <Page
      title="模型与价格"
      lead={`价格单位是美元每百万 tokens，调用时按这里的价格从余额扣除。${
        grouped ? "同一个模型在不同分组里价格不同，按实际回答的分组收费。" : ""
      }`}
    >
      <Input
        type="search"
        aria-label="搜索模型"
        placeholder="搜索模型"
        className="max-w-xs"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {error ? (
        <LoadError error={error} />
      ) : (
        <Table
          rows={rows}
          rowKey={({ name, offer }) => `${name} ${offer.group}`}
          empty={needle ? "没有匹配的模型，换个关键词试试。" : "管理员还没有开放模型。"}
          columns={[
            { title: "模型", cell: (model) => <span className="font-medium">{model.name}</span> },
            ...(grouped ? [groupColumn] : []),
            {
              title: "上下文长度",
              numeric: true,
              cell: (model) => (model.max_input_tokens === null ? "未知" : count(model.max_input_tokens)),
            },
            { title: "输入价格", numeric: true, cell: ({ offer }) => perMillion(offer.input) },
            { title: "输出价格", numeric: true, cell: ({ offer }) => perMillion(offer.output) },
            ...(rows?.some(({ offer }) => offer.fee > 0)
              ? [{ title: "每次请求", numeric: true, cell: ({ offer }: Row) => money(offer.fee) }]
              : []),
          ]}
        />
      )}
    </Page>
  );
}
