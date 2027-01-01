import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type OfferedModel, queries } from "@/lib/data";
import { count, money, perMillion } from "@/lib/format";
import { Input, Page } from "@/ui/basics";
import { LoadError, Table } from "@/ui/table";

export function UserModels() {
  const [search, setSearch] = useState("");
  const { data, error } = useQuery(queries.offeredModels());
  const needle = search.trim().toLowerCase();
  const rows = data?.filter((model) => model.name.toLowerCase().includes(needle));
  return (
    <Page title="模型与价格" lead="价格单位是美元每百万 tokens，调用时按这里的价格从余额扣除。">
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
          rowKey={(model) => model.name}
          empty={needle ? "没有匹配的模型，换个关键词试试。" : "管理员还没有开放模型。"}
          columns={[
            { title: "模型", cell: (model) => <span className="font-medium">{model.name}</span> },
            { title: "供应商", cell: (model) => model.providers.join("、") },
            {
              title: "上下文长度",
              numeric: true,
              cell: (model) => (model.max_input_tokens === null ? "未知" : count(model.max_input_tokens)),
            },
            { title: "输入价格", numeric: true, cell: (model) => perMillion(model.input) },
            { title: "输出价格", numeric: true, cell: (model) => perMillion(model.output) },
            ...(rows?.some((model) => model.fee > 0)
              ? [{ title: "每次请求", numeric: true, cell: (model: OfferedModel) => money(model.fee) }]
              : []),
          ]}
        />
      )}
    </Page>
  );
}
