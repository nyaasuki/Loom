/** Spend and request views shared by both consoles. */
import { useQuery } from "@tanstack/react-query";
import { Fragment, useDeferredValue, useMemo, useState } from "react";
import { translate } from "@/lib/api";
import { type Activity, type Channel, type LogRow, queries } from "@/lib/data";
import { count, lastDays, money, type Range, userLabel, when } from "@/lib/format";
import { useModelNames } from "./pickers";
import { Trail, TrailSummary } from "./route-parts";
import { Badge, Button, Input, Notice, Section, Segmented, Select } from "@/ui/basics";
import { Dialog } from "@/ui/dialog";
import { SpendChart } from "@/ui/spend-chart";
import { type Column, LoadError, PagedTable, Table } from "@/ui/table";

const spans = [
  ["7", "7 天"],
  ["30", "30 天"],
  ["90", "90 天"],
] as const;
type Span = (typeof spans)[number][0];

const total = (activity: Activity, field: "spend" | "api_requests" | "total_tokens") =>
  activity.results.reduce((sum, day) => sum + day.metrics[field], 0);

export function SpendTrend({ scope, withModels = false }: { scope: "mine" | "all"; withModels?: boolean }) {
  const [span, setSpan] = useState<Span>("30");
  const range = useMemo(() => lastDays(Number(span)), [span]);
  const { data, error } = useQuery(queries.activity(scope, range));
  return (
    <>
      <Section
        title="每日花费"
        actions={<Segmented label="时间范围" value={span} options={spans} onChange={setSpan} />}
      >
        {error ? <LoadError error={error} /> : null}
        {data ? (
          <>
            <p className="text-muted">
              共花费 {money(total(data, "spend"))}，{count(total(data, "api_requests"))} 次请求，
              {count(total(data, "total_tokens"))} tokens
            </p>
            <SpendChart activity={data} range={range} />
          </>
        ) : error ? null : (
          <div className="bg-panel h-56 rounded-md" />
        )}
      </Section>
      {withModels ? (
        <Section title="按模型">
          <ModelSpend activity={data} />
        </Section>
      ) : null}
    </>
  );
}

type ModelTotal = { name: string; spend: number; requests: number; tokens: number };

export function spendByModel(activity: Activity): ModelTotal[] {
  const totals = new Map<string, ModelTotal>();
  for (const day of activity.results) {
    for (const [name, { metrics }] of Object.entries(day.breakdown.model_groups ?? {})) {
      const before = totals.get(name) ?? { name, spend: 0, requests: 0, tokens: 0 };
      totals.set(name, {
        name,
        spend: before.spend + metrics.spend,
        requests: before.requests + metrics.api_requests,
        tokens: before.tokens + metrics.total_tokens,
      });
    }
  }
  return [...totals.values()].sort((a, b) => b.spend - a.spend || b.requests - a.requests);
}

function ModelSpend({ activity }: { activity: Activity | undefined }) {
  return (
    <Table
      rows={activity && spendByModel(activity)}
      rowKey={(model) => model.name}
      empty="这段时间没有请求。"
      columns={[
        { title: "模型", cell: (model) => model.name || "未知模型" },
        { title: "请求", numeric: true, cell: (model) => count(model.requests) },
        { title: "Tokens", numeric: true, cell: (model) => count(model.tokens) },
        { title: "花费", numeric: true, cell: (model) => money(model.spend) },
      ]}
    />
  );
}

const failed = (row: LogRow) => (row.status ?? row.metadata?.status) === "failure";

const chargeOf = (row: LogRow) => row.metadata?.spend_logs_metadata?.loom_charge;

const trailOf = (row: LogRow) => row.metadata?.spend_logs_metadata?.loom_trail ?? [];

const logColumns: readonly Column<LogRow>[] = [
  { title: "时间", cell: (row) => <span className="whitespace-nowrap">{when(row.startTime)}</span> },
  { title: "模型", cell: (row) => row.model_group || row.model || "未知模型" },
  { title: "密钥", cell: (row) => row.metadata?.user_api_key_alias ?? "未命名" },
  { title: "状态", cell: (row) => (failed(row) ? <Badge tone="bad">失败</Badge> : <Badge tone="good">成功</Badge>) },
  { title: "输入", numeric: true, cell: (row) => count(row.prompt_tokens) },
  { title: "输出", numeric: true, cell: (row) => count(row.completion_tokens) },
  {
    title: "耗时",
    numeric: true,
    cell: (row) =>
      row.endTime ? `${((Date.parse(row.endTime) - Date.parse(row.startTime)) / 1000).toFixed(1)} 秒` : "未知",
  },
  { title: "花费", numeric: true, cell: (row) => money(row.spend) },
];

const groupColumn = (all: boolean): Column<LogRow> => ({
  title: "分组",
  cell: (row) => <TrailSummary steps={trailOf(row)} ratio={chargeOf(row)?.ratio} all={all} />,
});

const userColumn: Column<LogRow> = {
  title: "用户",
  cell: (row) => row.metadata?.user_api_key_user_email ?? (userLabel(row.user) || "未绑定"),
};

/** Only administrators see what a request cost before the markup and the group's ratio. */
function priceParts(row: LogRow): string | null {
  const cost = row.metadata?.cost_breakdown;
  if (cost?.original_cost == null) return null;
  const markup = [
    cost.margin_percent ? ` × 供应商加价 ${Number((1 + cost.margin_percent).toFixed(4))}` : "",
    cost.margin_fixed_amount ? ` + 每次加价 ${money(cost.margin_fixed_amount)}` : "",
  ].join("");
  const ratio = chargeOf(row)?.ratio ?? 1;
  const before =
    markup && ratio !== 1
      ? `（官方价 ${money(cost.original_cost)}${markup}）`
      : `官方价 ${money(cost.original_cost)}${markup}`;
  return ratio === 1 ? before : `${before} × 分组倍率 ${ratio}`;
}

function RequestDetail({
  row,
  all,
  channels,
  onClose,
}: {
  row: LogRow;
  all: boolean;
  channels: readonly Channel[] | undefined;
  onClose: () => void;
}) {
  const failure = row.metadata?.error_information;
  const charge = chargeOf(row);
  const channel = channels?.find((item) => item.models.some((model) => model.id === row.model_id));
  const facts: readonly (readonly [string, string | null])[] = [
    ["请求 ID", row.request_id],
    ["时间", when(row.startTime)],
    ["用户", row.metadata?.user_api_key_user_email ?? userLabel(row.user)],
    ["密钥", row.metadata?.user_api_key_alias ?? null],
    ["模型", row.model_group],
    ["渠道", channel?.name ?? null],
    ["供应商模型", row.model],
    ["分组", charge ? `${charge.name}，价格 ${charge.ratio} 倍` : null],
    ["Tokens", `输入 ${count(row.prompt_tokens)}，输出 ${count(row.completion_tokens)}`],
    ["花费", money(row.spend)],
    ["计费", priceParts(row)],
  ];
  return (
    <Dialog title="请求详情" onClose={onClose}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        {facts.map(([name, value]) =>
          value ? (
            <Fragment key={name}>
              <dt className="text-muted">{name}</dt>
              <dd className="break-all">{value}</dd>
            </Fragment>
          ) : null,
        )}
      </dl>
      {trailOf(row).length > 0 ? (
        <div className="mt-4 flex flex-col gap-2">
          <h3 className="font-medium">请求走向</h3>
          <Trail steps={trailOf(row)} asked={row.model_group} channels={channels} all={all} />
        </div>
      ) : null}
      {failed(row) ? (
        <div className="mt-4">
          <Notice tone="bad">
            <p className="font-medium">失败原因{failure?.error_code ? `（${failure.error_code}）` : ""}</p>
            <p className="mt-1 max-h-48 overflow-y-auto break-words">
              {(all ? failure?.error_message : translate(failure?.error_message ?? "")) || "代理没有记录原因。"}
            </p>
          </Notice>
        </div>
      ) : null}
      <div className="mt-5 flex justify-end">
        <Button onClick={onClose}>关闭</Button>
      </div>
    </Dialog>
  );
}

/** Scope "mine" leaves out everything about where a request went. */
export function RequestLog({ scope, userId }: { scope: "mine" | "all"; userId?: string }) {
  const all = scope === "all";
  const [page, setPage] = useState(1);
  const [span, setSpan] = useState<Span>("7");
  const [status, setStatus] = useState("all");
  const [model, setModel] = useState("");
  const [alias, setAlias] = useState("");
  const [open, setOpen] = useState<LogRow | null>(null);
  const models = useModelNames(all);
  const channels = useQuery({ ...queries.channels(), enabled: all }).data;
  const keyAlias = useDeferredValue(alias.trim());
  const range: Range = useMemo(() => lastDays(Number(span)), [span]);
  const columns = [
    ...logColumns.slice(0, 1),
    ...(all ? [userColumn] : []),
    ...logColumns.slice(1, 3),
    groupColumn(all),
    ...logColumns.slice(3),
    {
      title: "操作",
      numeric: true,
      cell: (row: LogRow) => (
        <Button tone="quiet" onClick={() => setOpen(row)}>
          详情
        </Button>
      ),
    },
  ];
  function filter<T>(set: (value: T) => void, value: T) {
    set(value);
    setPage(1);
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Segmented label="时间范围" value={span} options={spans} onChange={(next) => filter(setSpan, next)} />
        <Select aria-label="状态" value={status} onChange={(event) => filter(setStatus, event.target.value)}>
          <option value="all">全部状态</option>
          <option value="failed">只看失败</option>
        </Select>
        <Select aria-label="模型" value={model} onChange={(event) => filter(setModel, event.target.value)}>
          <option value="">全部模型</option>
          {models.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </Select>
        <Input
          type="search"
          aria-label="密钥名称"
          placeholder="完整的密钥名称"
          className="max-w-48"
          value={alias}
          onChange={(event) => filter(setAlias, event.target.value)}
        />
      </div>
      <PagedTable
        query={queries.logs({ scope, page, range, userId, model, keyAlias, failed: status === "failed" })}
        page={page}
        onPage={setPage}
        rows={(data) => data.data}
        total={(data) => data.total}
        rowKey={(row) => row.request_id}
        columns={columns}
        empty="没有符合条件的请求。"
      />
      {open ? <RequestDetail all={all} row={open} channels={channels} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
