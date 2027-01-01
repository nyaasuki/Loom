/** Every change of a balance, drawn by day and listed below. Both consoles use it. */
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useMemo, useState } from "react";
import { DateRange } from "@/components/date-range";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Glyph } from "@/dots/glyph.tsx";
import { Stage } from "@/dots/stage.tsx";
import { cn } from "@/lib/cn.ts";
import { csv, download } from "@/lib/csv.ts";
import { type LedgerEntry, type LedgerFilter, queries, type Scope, wholeLedger } from "@/lib/data";
import { clock, dayKey, daysIn, lastDays, money, monthDay, userLabel, when } from "@/lib/format.ts";
import { endless } from "@/pictures/figure.ts";
import { tide, type Wave } from "@/pictures/tide.ts";
import { Notice, Page } from "@/ui/basics";
import { Loading, LoadError, Pages } from "@/ui/table";
import { useActivity } from "./spend-parts";

const kinds: Record<LedgerEntry["kind"], string> = {
  topup: "充值",
  payment: "在线充值",
  redeem: "兑换",
  deduct: "扣减",
  clear: "清零",
  limit: "改为按余额限制",
  unlimit: "改为不限额度",
};
const DAYS = 30;

const nameOf = (entry: LedgerEntry) => entry.user_email ?? userLabel(entry.user_id) ?? "";

function ledgerCsv(entries: readonly LedgerEntry[], scope: Scope): string {
  const withPeople = scope === "all";
  const head = ["时间", ...(withPeople ? ["用户"] : []), "类型", "金额（美元）", "变动后余额", "备注"];
  return csv([
    withPeople ? [...head, "操作人"] : head,
    ...entries.map((entry) => [
      when(entry.created_at),
      ...(withPeople ? [nameOf(entry)] : []),
      kinds[entry.kind],
      entry.amount,
      entry.balance_after ?? "不限",
      entry.note,
      ...(withPeople ? [userLabel(entry.operator_id) ?? ""] : []),
    ]),
  ]);
}

/** The whole ledger of the last month, for the picture. */
function useMonth(scope: Scope, userId: string | undefined) {
  const range = useMemo(() => lastDays(DAYS), []);
  const since = dayKey(range.from);
  const { data } = useQuery({
    queryKey: ["ledger", scope, "month", userId, since],
    queryFn: () => wholeLedger(scope, { userId, since }),
  });
  const byDay = useMemo(() => {
    if (!data) return null;
    const days = new Map(
      daysIn(range).map((day) => [day, { added: 0, taken: 0, changes: 0, kinds: new Set<string>() }]),
    );
    for (const entry of data) {
      const day = days.get(dayKey(new Date(entry.created_at)));
      if (!day) continue;
      if (entry.amount > 0) day.added += entry.amount;
      else day.taken -= entry.amount;
      day.changes += 1;
      day.kinds.add(entry.kind);
    }
    return days;
  }, [data, range]);
  const total = (field: "added" | "taken" | "changes") =>
    [...(byDay?.values() ?? [])].reduce((sum, day) => sum + day[field], 0);
  return { byDay, added: total("added"), taken: total("taken"), changes: total("changes") };
}

const labelOf = (day: string, last: boolean) => (last ? "今天" : monthDay(day));

/** Only what was credited and taken, for everyone's ledger and a team's. */
export function ChangesView({
  scope,
  userId,
  children,
}: {
  scope: Exclude<Scope, "mine">;
  userId?: string;
  children?: ReactNode;
}) {
  const { byDay, added, taken } = useMonth(scope, userId);
  const draw = useMemo(() => {
    if (!byDay) return null;
    const days = [...byDay];
    return tide(
      days.map(([day, { added, taken }], index): Wave => {
        const facts = [added > 0 ? `充值 ${money(added)}` : null, taken > 0 ? `扣减 ${money(taken)}` : null];
        return {
          base: 0,
          added,
          taken,
          label: labelOf(day, index === days.length - 1),
          tip: `${monthDay(day)}　${facts.filter(Boolean).join("，") || "没有变动"}`,
        };
      }),
    );
  }, [byDay]);
  const title = byDay ? `最近 ${DAYS} 天一共充值 ${money(added)}。` : "余额流水。";
  const lead = byDay ? `扣减 ${money(taken)}${scope === "all" ? "，每一笔都记着是谁操作的" : ""}。` : "正在读取。";
  return (
    <LedgerPage scope={scope} userId={userId} title={title} lead={lead} draw={draw} days={byDay && [...byDay.keys()]}>
      {children}
    </LedgerPage>
  );
}

export function UserLedgerView({ actions, children }: { actions?: ReactNode; children?: ReactNode }) {
  const balance = useQuery(queries.me()).data?.balance;
  const { byDay, added, changes } = useMonth("mine", undefined);
  const { activity } = useActivity("mine", DAYS);
  const available = balance?.available ?? null;
  const limited = balance?.limited;
  const draw = useMemo(() => {
    if (limited === false) return endless;
    if (!byDay || !activity || available === null) return null;
    const spent = new Map(activity.results.map((day) => [day.date, day.metrics.spend]));
    // Only today's balance is known. Each earlier day follows from what was spent and credited after it.
    let end = Math.max(0, available);
    let known = true;
    const waves = [...byDay].reverse().map(([day, { added, taken, kinds }], index): Wave => {
      const highest = known ? end + (spent.get(day) ?? 0) + taken : 0;
      const base = Math.max(0, highest - added);
      end = base;
      // Before a limit was set there was no balance to draw.
      if (kinds.has("limit") || kinds.has("unlimit")) known = false;
      const tip =
        added > 0 ? `充值 ${money(added)}，变成 ${money(highest)}` : highest > 0 ? `余额 ${money(base)}` : "没有余额";
      return {
        base,
        added: known || highest > 0 ? added : 0,
        taken: 0,
        label: labelOf(day, index === 0),
        tip: `${monthDay(day)}　${tip}`,
      };
    });
    return tide(waves.reverse());
  }, [byDay, activity, available, limited]);
  const title = !balance
    ? "余额流水。"
    : available === null
      ? "你不限额度。"
      : `余额还有 ${money(Math.max(0, available))}。`;
  const lead = !byDay
    ? "正在读取。"
    : changes > 0
      ? `最近 ${DAYS} 天变动 ${changes} 次，进账 ${money(added)}。${available === null ? "" : "蓝色是进来的钱。"}`
      : `最近 ${DAYS} 天没有充值或调整。`;
  return (
    <LedgerPage
      scope="mine"
      title={title}
      lead={lead}
      draw={draw}
      days={limited === false ? null : byDay && [...byDay.keys()]}
      actions={actions}
    >
      {children}
    </LedgerPage>
  );
}

function LedgerPage({
  scope,
  userId,
  title,
  lead,
  draw,
  days,
  actions,
  children,
}: {
  scope: Scope;
  userId?: string;
  title: string;
  lead: string;
  draw: Parameters<typeof Stage>[0]["draw"];
  /** What each column of the picture stands for. Pressing one shows only that day. */
  days: readonly string[] | null;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState("");
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const filter: LedgerFilter = { userId, kind, since, until };
  const filtered = Boolean(kind || since || until);
  // A team's ledger is short, and its endpoint has no filters.
  const filters = !scope.startsWith("team:");
  const { data, error, isPlaceholderData } = useQuery({
    ...queries.ledger(scope, filter, page),
    placeholderData: keepPreviousData,
  });
  const save = useMutation({
    mutationFn: async () => download("余额流水.csv", ledgerCsv(await wholeLedger(scope, filter), scope)),
  });
  const change = (set: (value: string) => void) => (value: string) => {
    set(value);
    setPage(1);
  };
  return (
    <Page title={title} lead={lead} actions={actions}>
      {children}
      <Stage
        label={`${title}${lead}`}
        draw={draw}
        className="h-[clamp(220px,34vh,320px)]"
        onPick={
          days && filters
            ? (index) => {
                const day = days[index] ?? "";
                change(setSince)(day);
                setUntil(day);
              }
            : undefined
        }
      />
      <div className="flex flex-wrap items-center gap-2.5">
        {filters ? (
          <>
            <Select
              label="类型"
              className="min-h-11"
              value={kind}
              options={[
                { value: "", text: "全部类型" },
                ...Object.entries(kinds).map(([value, text]) => ({ value, text })),
              ]}
              onChange={change(setKind)}
            />
            <DateRange since={since} until={until} onSince={change(setSince)} onUntil={change(setUntil)} />
          </>
        ) : null}
        {filtered ? (
          <Button
            variant="ghost"
            onClick={() => {
              change(setKind)("");
              setSince("");
              setUntil("");
            }}
          >
            清除筛选
          </Button>
        ) : null}
        <Button variant="secondary" className="md:ml-auto" busy={save.isPending} onClick={() => save.mutate()}>
          导出 CSV
        </Button>
      </div>
      {save.error ? <Notice tone="bad">导出失败：{save.error.message}</Notice> : null}
      {error ? <LoadError error={error} /> : null}
      {!data && !error ? <Loading /> : null}
      {data ? (
        <div className={cn("transition-opacity", isPlaceholderData && "opacity-60")}>
          <ul>
            {data.items.map((entry, index) => (
              <Entry key={entry.id} entry={entry} index={index} scope={scope} />
            ))}
          </ul>
          {data.items.length === 0 ? (
            <p className="text-muted-foreground border-t py-10">
              {filtered
                ? "没有符合条件的流水。"
                : scope === "mine"
                  ? "还没有余额变动。充值或兑换后会显示在这里。"
                  : "还没有余额变动。"}
            </p>
          ) : null}
          <Pages page={page} total={data.total} onPage={setPage} />
        </div>
      ) : null}
    </Page>
  );
}

function Entry({ entry, index, scope }: { entry: LedgerEntry; index: number; scope: Scope }) {
  const { amount } = entry;
  const all = scope === "all";
  return (
    <li
      style={{ "--i": Math.min(index, 12) }}
      className={cn(
        "rise grid min-h-[70px] grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-5 gap-y-0.5 border-t py-2.5 leading-snug",
        all ? "lg:grid-cols-[20px_190px_1fr_1.2fr_130px_130px]" : "lg:grid-cols-[20px_220px_1fr_130px_130px]",
      )}
    >
      <Glyph
        mark={amount > 0 ? "up" : amount < 0 ? "down" : "pulse"}
        size={17}
        className={amount > 0 ? "text-brand" : amount < 0 ? "text-destructive" : "text-muted-foreground"}
      />
      <div className="min-w-0">
        <b className="block truncate font-semibold">{kinds[entry.kind]}</b>
        <span className="text-muted-foreground block text-sm" title={when(entry.created_at)}>
          {clock(entry.created_at)}
        </span>
      </div>
      {all ? (
        <span className="truncate max-lg:col-start-2 max-lg:row-start-2 max-lg:text-sm">{nameOf(entry)}</span>
      ) : null}
      <div className={cn("min-w-0 text-[15px] max-lg:col-span-2 max-lg:col-start-2", !entry.note && "max-lg:hidden")}>
        <span className={cn("block truncate", !entry.note && "text-muted-foreground")} title={entry.note}>
          {entry.note || "没有备注"}
        </span>
        {all && entry.operator_id ? (
          <span className="text-muted-foreground block truncate text-sm">由{userLabel(entry.operator_id)}操作</span>
        ) : null}
      </div>
      <b
        className={cn(
          "text-right text-[17px] font-semibold max-lg:col-start-3 max-lg:row-start-1",
          amount > 0 ? "text-brand" : amount < 0 ? "text-destructive" : "text-muted-foreground font-normal",
        )}
      >
        {amount > 0 ? "+" : ""}
        {amount === 0 ? "没有变动" : money(amount)}
      </b>
      <span className="text-right max-lg:col-start-3 max-lg:row-start-2 max-lg:text-sm">
        <span className="text-muted-foreground block text-sm max-lg:inline">变动后 </span>
        {money(entry.balance_after)}
      </span>
    </li>
  );
}
