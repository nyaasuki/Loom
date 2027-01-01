import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { LiveList } from "@/components/live-list";
import { Rolling } from "@/components/rolling";
import { Way } from "@/components/way";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { field } from "@/dots/field.ts";
import { Meter } from "@/dots/meter.tsx";
import { Stage } from "@/dots/stage.tsx";
import { type Balance, queries, type Ranked } from "@/lib/data";
import { count, money } from "@/lib/format";
import { useLive } from "@/lib/live.ts";
import { endless, figure } from "@/pictures/figure.ts";
import { Page, Panel } from "@/ui/basics";
import { LoadError } from "@/ui/table";
import { useGroups } from "../group-parts";
import { type Telling, totalSpend, useActivity, useModels, useSpendTelling } from "../spend-parts";
import { Redeem } from "./redeem";

const views = [
  ["balance", "余额"],
  ["7", "7 天"],
  ["30", "30 天"],
  ["models", "模型"],
] as const;
type View = (typeof views)[number][0];

function tellBalance(balance: Balance, threshold: number, week: number | null): Telling {
  if (!balance.limited || balance.available === null)
    return {
      title: "你的额度不限。",
      lead: week === null ? "花费照样记账。" : `最近 7 天花了 ${money(week)}，照样记账。`,
      label: "额度不限",
      draw: endless,
    };
  const left = money(Math.max(0, balance.available));
  const title = (
    <>
      你还有 <Rolling>{left}</Rolling>。
    </>
  );
  if (balance.available <= 0)
    return {
      title: "你的余额用完了。",
      lead: "新的请求会被拒绝。请使用兑换码，或联系管理员充值。",
      label: "可用余额 $0",
      draw: figure("$0.00", "coral"),
    };
  const days = week ? Math.round(balance.available / (week / 7)) : null;
  const lead =
    balance.available < threshold
      ? `已经低于 ${money(threshold)} 的提醒线，用完后请求会被拒绝。`
      : days === null
        ? "最近 7 天没有花费。"
        : `按最近 7 天的用量，大约还能用 ${days > 999 ? "999 天以上" : `${Math.max(1, days)} 天`}。`;
  return {
    title,
    lead,
    label: `可用余额 ${left}`,
    draw: figure(left, balance.available < threshold ? "coral" : "ink"),
  };
}

export function UserOverview() {
  const client = useQueryClient();
  const { data: me, error } = useQuery(queries.me());
  const [view, setView] = useState<View>("balance");
  const [redeeming, setRedeeming] = useState(false);
  const { groups } = useGroups(false);
  const { activity } = useActivity("mine", 7);
  const { models } = useModels("mine", 7);
  const week = activity ? totalSpend(activity) : null;
  const spend = useSpendTelling("mine", view === "7" ? 7 : 30, view === "models", view !== "balance");
  const balance = me?.balance;
  const ownTelling = useMemo(
    () => (balance && me ? tellBalance(balance, me.low_balance_threshold, week) : null),
    [balance, me, week],
  );
  const telling: Telling =
    view === "balance"
      ? ownTelling ?? { title: "你的余额。", lead: "正在读取。", label: "正在读取余额", draw: null }
      : spend.telling;
  const items = useLive("mine", 6, () => {
    const stage = document.querySelector("[data-slot=stage]");
    if (stage) field.ringOn(stage);
    void client.invalidateQueries({ queryKey: ["me"] });
    void client.invalidateQueries({ queryKey: ["activity", "mine"] });
    void client.invalidateQueries({ queryKey: ["requests", "mine", "ranking"] });
  });
  const keys = useQuery(queries.keys({ page: 1, userId: me?.user_id }));
  const payable = useQuery(queries.features()).data?.payments != null;
  const isNew = me !== undefined && keys.data?.keys.length === 0;
  return (
    <Page
      title={telling.title}
      lead={telling.lead}
      actions={
        <>
          <Segmented label="点阵显示的内容" value={view} options={views} onChange={setView} />
          {balance?.limited ? (
            payable ? (
              <Button asChild>
                <Link to="/ledger">去充值</Link>
              </Button>
            ) : (
              <Button onClick={() => setRedeeming(true)}>使用兑换码</Button>
            )
          ) : null}
        </>
      }
    >
      {error ? <LoadError error={error} /> : null}
      {spend.error ? <LoadError error={spend.error} /> : null}
      <Stage
        label={telling.label}
        draw={telling.draw}
        flight={{ ms: 1000, spread: 450 }}
        className={view === "balance" ? "max-md:h-[220px]" : undefined}
      />
      {isNew ? (
        <div className="bg-brand-soft flex flex-wrap items-center justify-between gap-4 rounded-[22px] px-6 py-4">
          <p>
            <b className="font-semibold">先建一个密钥。</b>应用用它调用模型，地址是 {window.location.origin}/v1，和
            OpenAI 的接口兼容。
          </p>
          <Button asChild>
            <Link to="/keys">去新建密钥</Link>
          </Button>
        </div>
      ) : null}
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="最近 7 天花在哪些模型上">
          <ModelShares models={models} />
        </Panel>
        <Panel
          title="最近的请求"
          actions={
            <Button variant="secondary" size="sm" className="bg-card" asChild>
              <Link to="/logs">查看日志</Link>
            </Button>
          }
        >
          <LiveList
            items={items}
            empty="最近一天没有请求。用你的密钥调用一次模型，几秒后就会出现在这里。"
            lead={(item) => <Way item={item} groups={groups} named={false} />}
            title={(item) => <b className="font-semibold">{item.model ?? "未知模型"}</b>}
          />
        </Panel>
      </div>
      {redeeming ? <Redeem balance={balance} onClose={() => setRedeeming(false)} /> : null}
    </Page>
  );
}

function ModelShares({ models }: { models: readonly Ranked[] | undefined }) {
  if (!models) return <p className="text-muted-foreground py-4">正在读取花费。</p>;
  if (models.length === 0) return <p className="text-muted-foreground border-t py-5">最近 7 天没有请求。</p>;
  const top = models[0]?.spend || 1;
  return (
    <ul>
      {models.slice(0, 6).map((model) => (
        <li key={model.name} className="grid min-h-[58px] grid-cols-[1fr_auto] items-center gap-x-4 border-t py-2">
          <span className="min-w-0 leading-snug">
            <b className="block truncate font-semibold">{model.name || "未知模型"}</b>
            <Meter share={model.spend / top} dots={24} largest={9} label={money(model.spend)} className="h-3.5" />
          </span>
          <span className="text-right leading-snug">
            {money(model.spend)}
            <span className="text-muted-foreground block text-sm">{count(model.requests)} 次</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
