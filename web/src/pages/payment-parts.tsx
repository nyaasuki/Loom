/** Payments through Stripe as both consoles list them. */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { Glyph } from "@/dots/glyph.tsx";
import type { PatternName } from "@/dots/patterns.ts";
import { cn } from "@/lib/cn.ts";
import { charged } from "@/lib/currency.ts";
import { actions, type Payment, queries } from "@/lib/data";
import { clock, money, userLabel, when } from "@/lib/format";
import { Loading, LoadError, Pages } from "@/ui/table";

export const paymentStates: Record<Payment["status"], readonly [string, PatternName, string]> = {
  open: ["还没付款", "rest", "text-muted-foreground"],
  processing: ["付了，还没到账", "pulse", "text-brand"],
  paid: ["已入账", "check", "text-brand"],
  failed: ["付款失败", "cross", "text-destructive"],
  expired: ["已过期", "minus", "text-muted-foreground"],
};
const filters = [
  ["", "全部"],
  ["paid", "已入账"],
  ["processing", "处理中"],
  ["open", "没付款"],
  ["failed", "失败"],
] as const;

export function Payments({ scope }: { scope: "mine" | "all" }) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<(typeof filters)[number][0]>("");
  const { data, error, isPlaceholderData } = useQuery({
    ...queries.payments(scope, status ? { status } : {}, page),
    placeholderData: keepPreviousData,
  });
  // People who never paid online do not need an empty list.
  if (scope === "mine" && !data?.total) return null;
  return (
    <section aria-label="在线充值记录" className="flex flex-col gap-3 pt-4">
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">在线充值记录</h2>
        {scope === "all" ? (
          <Segmented
            label="状态"
            value={status}
            options={filters}
            onChange={(next) => {
              setStatus(next);
              setPage(1);
            }}
          />
        ) : null}
      </div>
      {error ? <LoadError error={error} /> : null}
      {!data && !error ? <Loading /> : null}
      {data ? (
        <div className={cn("transition-opacity", isPlaceholderData && "opacity-60")}>
          <ul>
            {data.items.map((item, index) => (
              <Row key={item.id} item={item} index={index} scope={scope} />
            ))}
          </ul>
          {data.items.length === 0 ? (
            <p className="text-muted-foreground border-t py-10">
              {status ? "没有这种状态的充值。" : "还没有人在线充值。"}
            </p>
          ) : null}
          <Pages page={page} total={data.total} onPage={setPage} />
        </div>
      ) : null}
    </section>
  );
}

function Row({ item, index, scope }: { item: Payment; index: number; scope: "mine" | "all" }) {
  const client = useQueryClient();
  const toast = useToast();
  const [text, mark, color] = paymentStates[item.status];
  const check = useMutation({
    mutationFn: () => actions.refreshPayment(scope, item.id),
    onSuccess: async (now) => {
      await client.invalidateQueries();
      toast(now.status === item.status ? `Stripe 说：${text}` : paymentStates[now.status][0]);
    },
    onError: (error) => toast(`没有查到：${error.message}`),
  });
  const waiting = item.status === "open" || item.status === "processing";
  return (
    <li
      style={{ "--i": Math.min(index, 12) }}
      className="rise grid min-h-[70px] grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-5 gap-y-1 border-t py-2.5 leading-snug lg:grid-cols-[20px_minmax(0,1fr)_minmax(0,1fr)_110px_130px]"
    >
      <Glyph mark={mark} size={17} className={color} />
      <span className="min-w-0">
        <b className="block truncate font-semibold">{text}</b>
        <span className="text-muted-foreground block text-sm" title={when(item.created_at)}>
          {clock(item.created_at)}
        </span>
      </span>
      <span className="truncate max-lg:col-start-2 max-lg:text-sm">
        {scope === "all" ? item.user_alias ?? item.user_email ?? userLabel(item.user_id) : null}
      </span>
      <span className="justify-self-end max-lg:col-start-3 max-lg:row-start-2">
        {waiting ? (
          <Button size="sm" variant="secondary" busy={check.isPending} onClick={() => check.mutate()}>
            查一下
          </Button>
        ) : null}
      </span>
      <span className="text-right max-lg:col-start-3 max-lg:row-start-1">
        <b className={cn("block text-[17px] font-semibold", item.status === "paid" && "text-brand")}>
          {item.status === "paid" ? "+" : ""}
          {money(item.credit)}
        </b>
        {item.currency === "usd" ? null : (
          <span className="text-muted-foreground block text-sm">付 {charged(item.charged, item.currency)}</span>
        )}
      </span>
    </li>
  );
}
