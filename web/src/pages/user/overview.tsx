import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { actions, queries } from "@/lib/data";
import { money } from "@/lib/format";
import { BalanceBand } from "@/ui/balance-band";
import { Button, Notice, Page, TextField } from "@/ui/basics";
import { FormDialog } from "@/ui/dialog";
import { LoadError } from "@/ui/table";
import { SpendTrend } from "../usage-parts";

export function UserOverview() {
  const { data: me, error } = useQuery(queries.me());
  const [redeeming, setRedeeming] = useState(false);
  return (
    <Page
      title="概览"
      actions={me?.balance.limited ? <Button onClick={() => setRedeeming(true)}>使用兑换码</Button> : null}
    >
      {redeeming ? <Redeem onClose={() => setRedeeming(false)} /> : null}
      {error ? <LoadError error={error} /> : null}
      <section aria-label="余额" className="min-h-36">
        {me ? (
          <>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-8 gap-y-1">
              <p>
                <span className="text-muted">可用余额 </span>
                <strong className="text-3xl font-semibold">
                  {me.balance.limited ? money(me.balance.available) : "不限额度"}
                </strong>
              </p>
              <p className="text-muted">
                已用 {money(me.balance.spend)}
                {me.balance.limited ? `，累计额度 ${money(me.balance.granted)}` : ""}
                <Link to="/ledger" className="text-indigo ml-3">
                  查看流水
                </Link>
              </p>
            </div>
            <BalanceBand balance={me.balance} />
          </>
        ) : null}
      </section>
      {me ? <BalanceWarning available={me.balance.available} threshold={me.low_balance_threshold} /> : null}
      <SpendTrend scope="mine" />
    </Page>
  );
}

function Redeem({ onClose }: { onClose: () => void }) {
  const [code, setCode] = useState("");
  return (
    <FormDialog
      title="使用兑换码"
      submit="兑换"
      done="兑换成功，金额已进入余额"
      onSubmit={() => actions.redeem(code.trim())}
      onClose={onClose}
    >
      <TextField
        label="兑换码"
        placeholder="XXXX-XXXX-XXXX-XXXX"
        autoComplete="off"
        autoFocus
        required
        value={code}
        onChange={(event) => setCode(event.target.value)}
      />
    </FormDialog>
  );
}

function BalanceWarning({ available, threshold }: { available: number | null; threshold: number }) {
  if (available === null || available >= threshold) return null;
  if (available <= 0) return <Notice tone="bad">余额已用完，新的请求会被拒绝。请使用兑换码，或联系管理员充值。</Notice>;
  return <Notice tone="warn">余额低于 {money(threshold)}，用完后请求会被拒绝。请使用兑换码，或联系管理员充值。</Notice>;
}
