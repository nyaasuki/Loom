import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AmountDial } from "@/components/ui/amount";
import { Button } from "@/components/ui/button";
import { field } from "@/dots/field.ts";
import { Glyph } from "@/dots/glyph.tsx";
import { loadingMarks, useTurning } from "@/dots/use-field.ts";
import { inCurrency } from "@/lib/currency.ts";
import { actions, type PaymentTerms, queries } from "@/lib/data";
import { money } from "@/lib/format";
import { Notice } from "@/ui/basics";
import { FormDialog } from "@/ui/dialog";
import { useAmountArt } from "../admin/top-up";
import { UserLedgerView } from "../ledger-view";
import { Payments } from "../payment-parts";
import { Redeem } from "./redeem";

const route = getRouteApi("/shell/ledger");

export function UserLedger() {
  const { payment, cancelled } = route.useSearch();
  const navigate = route.useNavigate();
  const terms = useQuery(queries.features()).data?.payments;
  const balance = useQuery(queries.me()).data?.balance;
  const [open, setOpen] = useState<"pay" | "redeem" | null>(null);
  const done = () => void navigate({ search: {}, replace: true });
  return (
    <>
      <UserLedgerView
        actions={
          balance?.limited ? (
            <>
              <Button variant={terms ? "secondary" : "default"} onClick={() => setOpen("redeem")}>
                使用兑换码
              </Button>
              {terms ? <Button onClick={() => setOpen("pay")}>在线充值</Button> : null}
            </>
          ) : null
        }
      >
        {payment ? <Returned key={payment} id={payment} cancelled={cancelled === true} onDone={done} /> : null}
      </UserLedgerView>
      <Payments scope="mine" />
      {open === "pay" && terms ? (
        <Pay terms={terms} available={balance?.available ?? 0} onClose={() => setOpen(null)} />
      ) : null}
      {open === "redeem" ? <Redeem balance={balance} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

/** Chooses an amount here, and pays it on Stripe's own page. */
function Pay({ terms, available, onClose }: { terms: PaymentTerms; available: number; onClose: () => void }) {
  const [amount, setAmount] = useState(String(terms.presets[0] ?? terms.minimum));
  const art = useAmountArt(amount);
  const value = Number(amount) || 0;
  const valid = value >= terms.minimum && value <= terms.maximum && /^\d+(\.\d{1,2})?$/.test(amount.trim());
  const price = inCurrency(value * terms.rate, terms.currency);
  return (
    <FormDialog
      title="在线充值"
      lead={`现在可用 ${money(Math.max(0, available))}`}
      art={art}
      submit={valid ? `去付款，${price}` : `请选 ${money(terms.minimum)} 到 ${money(terms.maximum)}`}
      disabled={!valid}
      keepOpen
      onSubmit={async () => {
        const { url } = await actions.pay(amount.trim());
        window.location.assign(url);
        // The page is on its way out. Until it is gone the button should stay busy.
        await new Promise((resolve) => setTimeout(resolve, 8000));
      }}
      onClose={onClose}
    >
      <AmountDial
        value={amount}
        least={terms.minimum}
        most={terms.maximum}
        choices={terms.presets}
        onChange={setAmount}
      />
      <p className="text-muted-foreground text-[15px]">
        {terms.currency === "usd" ? "" : `$1 余额收 ${inCurrency(terms.rate, terms.currency)}。`}
        付款在 Stripe 的页面完成，Loom 看不到你的卡号。付完会自动回到这里。
      </p>
    </FormDialog>
  );
}

const TRIES = 20;

/** Asks until Stripe knows how the payment went. Nothing in the address counts as proof. */
function Returned({ id, cancelled, onDone }: { id: string; cancelled: boolean; onDone: () => void }) {
  const client = useQueryClient();
  const [tries, setTries] = useState(0);
  const { data, error, mutate } = useMutation({
    mutationFn: () => actions.refreshPayment("mine", id),
    onSuccess: async ({ status }) => {
      if (status !== "paid") return;
      await client.invalidateQueries();
      field.fly(document.querySelector("[data-slot=stage]"));
    },
    onSettled: () => setTries((before) => before + 1),
  });
  const settled = data && data.status !== "open" && data.status !== "processing";
  const over = settled || tries >= TRIES || (cancelled && tries > 0);
  useEffect(() => {
    if (over) return;
    const timer = setTimeout(() => mutate(), tries === 0 ? 0 : 3000);
    return () => clearTimeout(timer);
  }, [tries, over, mutate]);
  const mark = useTurning(!over, loadingMarks, 130, "pulse");
  const close = (
    <Button variant="ghost" size="sm" onClick={onDone}>
      知道了
    </Button>
  );
  if (data?.status === "paid")
    return (
      <Notice tone="good">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>
            <b className="font-semibold">{money(data.credit)} 已经到账。</b>
          </span>
          {close}
        </div>
      </Notice>
    );
  if (data && settled)
    return (
      <Notice tone="bad">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {data.status === "expired" ? "这笔付款已经过期，没有扣款。" : "付款没有成功，没有扣款。"}
          {close}
        </div>
      </Notice>
    );
  if (over && cancelled && !error)
    return (
      <Notice tone="warn">
        <div className="flex flex-wrap items-center justify-between gap-3">
          你取消了付款，没有扣款。
          {close}
        </div>
      </Notice>
    );
  if (over)
    return (
      <Notice tone="warn">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {error
            ? `没有查到这笔付款：${error.message}`
            : data?.status === "processing"
              ? "银行还在处理，到账后余额会自动增加，不用再付一次。"
              : "还没有收到付款。如果你已经付了，几分钟后会自动到账。"}
          {close}
        </div>
      </Notice>
    );
  return (
    <div role="status" className="bg-brand-soft flex items-center gap-3.5 rounded-[20px] px-5 py-3.5">
      <Glyph mark={mark} size={19} className="turning text-brand" />
      正在向 Stripe 核对这笔付款。
    </div>
  );
}
