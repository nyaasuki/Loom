import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { csv, download } from "@/lib/csv.ts";
import { type LedgerEntry, type LedgerFilter, queries, wholeLedger } from "@/lib/data";
import { money, userLabel, when } from "@/lib/format.ts";
import { Button, Input, Notice, Select } from "@/ui/basics";
import { type Column, PagedTable } from "@/ui/table";

const kinds: Record<LedgerEntry["kind"], string> = {
  topup: "充值",
  redeem: "兑换",
  payment: "在线支付",
  deduct: "扣减",
  clear: "清零",
  limit: "改为按余额限制",
  unlimit: "改为不限额度",
};

function Amount({ entry }: { entry: LedgerEntry }) {
  if (entry.kind === "topup" || entry.kind === "redeem" || entry.kind === "payment")
    return <span className="text-fern">+{money(entry.amount)}</span>;
  if (entry.amount < 0) return <span className="text-madder">{money(entry.amount)}</span>;
  return <span className="text-muted">无变动</span>;
}

const userOf = (entry: LedgerEntry) => entry.user_email ?? userLabel(entry.user_id) ?? "";

const shared: readonly Column<LedgerEntry>[] = [
  { title: "类型", cell: (entry) => <span className="whitespace-nowrap">{kinds[entry.kind]}</span> },
  { title: "金额", numeric: true, cell: (entry) => <Amount entry={entry} /> },
  { title: "变动后余额", numeric: true, cell: (entry) => money(entry.balance_after) },
  { title: "备注", cell: (entry) => entry.note || <span className="text-muted">无</span> },
];
const time: Column<LedgerEntry> = {
  title: "时间",
  cell: (entry) => <span className="whitespace-nowrap">{when(entry.created_at)}</span>,
};
const mine = [time, ...shared];
const all: readonly Column<LedgerEntry>[] = [
  time,
  { title: "用户", cell: userOf },
  ...shared,
  { title: "操作人", cell: (entry) => userLabel(entry.operator_id) },
];

function ledgerCsv(entries: readonly LedgerEntry[], scope: "mine" | "all"): string {
  const withPeople = scope === "all";
  const head = ["时间", ...(withPeople ? ["用户"] : []), "类型", "金额（美元）", "变动后余额", "备注"];
  return csv([
    withPeople ? [...head, "操作人"] : head,
    ...entries.map((entry) => [
      when(entry.created_at),
      ...(withPeople ? [userOf(entry)] : []),
      kinds[entry.kind],
      entry.amount,
      entry.balance_after ?? "不限",
      entry.note,
      ...(withPeople ? [userLabel(entry.operator_id) ?? ""] : []),
    ]),
  ]);
}

export function LedgerView({ scope, userId }: { scope: "mine" | "all"; userId?: string }) {
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState("");
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const filter: LedgerFilter = { userId, kind, since, until };
  const save = useMutation({
    mutationFn: async () => download("余额流水.csv", ledgerCsv(await wholeLedger(scope, filter), scope)),
  });
  const change = (set: (value: string) => void) => (event: { target: { value: string } }) => {
    set(event.target.value);
    setPage(1);
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="类型" value={kind} onChange={change(setKind)}>
          <option value="">全部类型</option>
          {Object.entries(kinds).map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </Select>
        <span className="flex items-center gap-2">
          <Input type="date" aria-label="开始日期" max={until || undefined} value={since} onChange={change(setSince)} />
          至
          <Input type="date" aria-label="结束日期" min={since || undefined} value={until} onChange={change(setUntil)} />
        </span>
        <Button busy={save.isPending} onClick={() => save.mutate()}>
          导出 CSV
        </Button>
      </div>
      {save.error ? <Notice tone="bad">导出失败：{save.error.message}</Notice> : null}
      <PagedTable
        query={queries.ledger(scope, filter, page)}
        page={page}
        onPage={setPage}
        rows={(data) => data.items}
        total={(data) => data.total}
        rowKey={(entry) => entry.id}
        columns={scope === "all" ? all : mine}
        empty={
          kind || since || until
            ? "没有符合条件的流水。"
            : scope === "all"
              ? "还没有余额变动。"
              : "还没有余额变动。管理员充值后会显示在这里。"
        }
      />
    </div>
  );
}
