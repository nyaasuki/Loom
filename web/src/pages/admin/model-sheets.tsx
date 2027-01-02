/** Everything about one model: its price, the channels it comes from, and which model answers when all of them fail. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { SureButton } from "@/components/sure-button";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { type Art, Sheet } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { Glyph } from "@/dots/glyph.tsx";
import { halftone } from "@/dots/halftone.ts";
import { offPeakToday } from "@/lib/off-peak.ts";
import { cn } from "@/lib/cn.ts";
import { actions, type Channel, type Group, type Health, queries } from "@/lib/data";
import { count, perMillion, when } from "@/lib/format";
import { move } from "@/lib/groups.ts";
import { fieldLegend, TextField } from "@/ui/basics";
import { SheetForm } from "@/ui/dialog";
import { Icon } from "@/ui/icon";
import { groupPrices, type Named } from "./models.tsx";
import { PlainPulse, probeText, useProbes } from "./model-parts";
import { officialName } from "./providers.ts";

const useNameArt = (name: string): Art => useCallback((area) => halftone(name, area, 4.4, "ink"), [name]);

const perToken = (perMillionTokens: string) => Number(perMillionTokens) / 1_000_000;
const asField = (price: number | null) => (price === null ? "" : String(Number((price * 1_000_000).toPrecision(10))));

type Pricing = "synced" | "own";
type Prices = { pricing: Pricing; input: string; output: string };

function PriceFields({
  value,
  row = null,
  onChange,
}: {
  value: Prices;
  /** The row of the price table that was matched with the model. */
  row?: string | null;
  onChange: (value: Prices) => void;
}) {
  const shared = { type: "number", min: "0", step: "any", before: "$", required: true } as const;
  return (
    <fieldset>
      <legend className={fieldLegend}>价格</legend>
      <Segmented<Pricing>
        label="价格"
        value={value.pricing}
        options={[
          ["synced", "官方价"],
          ["own", "单独定价"],
        ]}
        onChange={(pricing) => onChange({ ...value, pricing })}
      />
      {value.pricing === "own" ? (
        <div className="mt-3 grid grid-cols-2 gap-4">
          <TextField
            {...shared}
            label="输入，每百万"
            value={value.input}
            onChange={(event) => onChange({ ...value, input: event.target.value })}
          />
          <TextField
            {...shared}
            label="输出，每百万"
            value={value.output}
            onChange={(event) => onChange({ ...value, output: event.target.value })}
          />
        </div>
      ) : null}
      <p className="text-muted-foreground mt-2 text-sm">
        {value.pricing === "own"
          ? "对所有渠道生效，不随官方价变化。"
          : row
            ? `按 ${officialName(row)} 的官方价计费。`
            : "没有匹配的官方价格。"}
      </p>
    </fieldset>
  );
}

const tabs = [
  ["price", "价格"],
  ["sources", "渠道"],
  ["backups", "备用模型"],
] as const;

export function ModelSheet({
  row,
  names,
  channels,
  groups,
  onClose,
}: {
  row: Named;
  names: readonly string[];
  channels: readonly Channel[];
  groups: readonly Group[];
  onClose: () => void;
}) {
  const [tab, setTab] = useState<(typeof tabs)[number][0]>("price");
  const art = useNameArt(row.name);
  return (
    <Sheet title={row.name} lead={row.tag ?? "其他模型"} art={art} artHeight={84} onClose={onClose}>
      <Segmented label="内容" value={tab} options={tabs} onChange={setTab} className="mb-5" />
      {tab === "price" ? <Price row={row} groups={groups} /> : null}
      {tab === "sources" ? <Sources row={row} channels={channels} /> : null}
      {tab === "backups" ? <Backups name={row.name} names={names} /> : null}
    </Sheet>
  );
}

function Price({ row, groups }: { row: Named; groups: readonly Group[] }) {
  const base = row.sources.find((model) => model.priced) ?? row.sources[0];
  const [prices, setPrices] = useState<Prices>({
    pricing: base?.own_price ? "own" : "synced",
    input: asField(base?.input ?? null),
    output: asField(base?.output ?? null),
  });
  const final = groupPrices(row, groups);
  const lower = final.find((price) => price.lower)?.lower;
  const note = "text-muted-foreground block text-sm font-normal";
  return (
    <SheetForm
      submit="保存"
      done="价格已保存"
      onSubmit={() =>
        actions.setPrice(
          row.name,
          prices.pricing === "own" ? { input: perToken(prices.input), output: perToken(prices.output) } : null,
        )
      }
    >
      <PriceFields value={prices} row={base?.priced_as ?? base?.price_key ?? null} onChange={setPrices} />
      {final.length > 0 ? (
        <table className="w-full text-[15px]">
          <thead className="text-muted-foreground text-sm">
            <tr>
              <th className="py-1.5 text-left font-normal">用户付，每百万</th>
              <th className="py-1.5 text-right font-normal">输入</th>
              <th className="py-1.5 text-right font-normal">输出</th>
            </tr>
          </thead>
          <tbody>
            {final.map(({ group, input, output, lower }) => (
              <tr key={group.id} className="border-t">
                <td className="py-2.5">
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon icon={group.icon} name={group.name} size="sm" />
                    <span className="truncate">{group.name}</span>
                  </span>
                </td>
                <td className="py-2.5 text-right">
                  {perMillion(input)}
                  {lower ? <span className={note}>闲时 {perMillion(lower.input)}</span> : null}
                </td>
                <td className="py-2.5 text-right font-semibold">
                  {perMillion(output)}
                  {lower ? <span className={note}>闲时 {perMillion(lower.output)}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-muted-foreground">不在任何分组中，用户无法调用。</p>
      )}
      {lower ? <p className="text-muted-foreground text-sm">今天的闲时：{offPeakToday(lower.hours) || "无"}</p> : null}
    </SheetForm>
  );
}

function Sources({ row, channels }: { row: Named; channels: readonly Channel[] }) {
  const client = useQueryClient();
  const toast = useToast();
  const { probes, test, healthOf } = useProbes();
  return (
    <ul className="pb-6">
      {row.sources.map((model) => {
        const channel = channels.find((item) => item.id === model.channel);
        const name = channel?.name ?? "未归入渠道";
        const probe = probes.get(model.id);
        const health = healthOf(model.id);
        const { text, bad } = probeText(probe, health);
        return (
          <li key={model.id} aria-label={name} className="border-t py-3.5 leading-snug">
            <div className="flex items-center gap-3">
              <Icon icon={channel?.icon ?? ""} name={name} />
              <span className="min-w-0 flex-1">
                <b className="block truncate font-semibold">{name}</b>
                <span className="text-muted-foreground block truncate text-sm">{model.target}</span>
                {channel && !channel.enabled ? (
                  <span className="text-destructive block text-sm">渠道已停用</span>
                ) : null}
              </span>
              <Button
                size="sm"
                variant="secondary"
                disabled={probe?.busy}
                aria-label={`测试 ${name}`}
                onClick={() => void test([model.id])}
              >
                测试
              </Button>
              <Switch
                checked={!model.blocked}
                disabled={!model.editable}
                aria-label={`启用 ${name}`}
                onCheckedChange={async (on) => {
                  await actions.updateModel(model.id, { blocked: !on }).catch((error: Error) => toast(error.message));
                  await client.invalidateQueries();
                }}
              />
            </div>
            <div className="mt-2 grid grid-cols-[1fr_auto] items-center gap-4">
              <PlainPulse probe={probe} health={health} />
              <span role="status" className={cn("text-muted-foreground text-sm", bad && "text-destructive")}>
                {text}
              </span>
            </div>
            <details className="group/more mt-1">
              <summary className="text-muted-foreground flex min-h-10 cursor-pointer list-none items-center justify-between text-sm">
                测试记录
                <Glyph mark="chevron" size={12} className="transition-transform group-open/more:rotate-180" />
              </summary>
              <Checks health={health} />
            </details>
          </li>
        );
      })}
    </ul>
  );
}

const MOST_BACKUPS = 5;

function Backups({ name, names }: { name: string; names: readonly string[] }) {
  const client = useQueryClient();
  const saved = useQuery(queries.routerSettings()).data?.current_values.fallbacks;
  const before = saved?.flatMap((rule) => rule[name] ?? []).map(String) ?? [];
  const [draft, setDraft] = useState<readonly string[] | null>(null);
  const backups = draft ?? before;
  const left = names.filter((other) => other !== name && !backups.includes(other));
  return (
    <SheetForm
      submit="保存"
      done="备用模型已保存"
      disabled={draft === null}
      onSubmit={async () => {
        await (backups.length > 0 ? actions.saveFallback(name, [...backups]) : actions.deleteFallback(name));
        await client.invalidateQueries({ queryKey: ["router-settings"] });
      }}
    >
      <p className="text-muted-foreground">
        所有分组失败后按顺序切换，按实际回答的模型扣费。备用模型不受用户的模型权限限制。
      </p>
      <ol>
        {backups.map((other, index) => (
          <li key={other} className="flex min-h-14 items-center gap-2 border-t">
            <span className="text-muted-foreground w-8">{index + 1}</span>
            <b
              className={cn(
                "min-w-0 flex-1 truncate font-semibold",
                !names.includes(other) && "text-destructive line-through",
              )}
            >
              {other}
            </b>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={index === 0}
              aria-label={`${other} 上移`}
              onClick={() => setDraft(move(backups, index, index - 1))}
            >
              <Glyph mark="up" size={14} />
            </Button>
            <SureButton
              label={`去掉 ${other}`}
              sure="确认去掉"
              onSure={async () => setDraft(backups.filter((item) => item !== other))}
            />
          </li>
        ))}
      </ol>
      {backups.length < MOST_BACKUPS && left.length > 0 ? (
        <Select
          label="添加备用模型"
          placeholder="添加备用模型"
          value=""
          options={left.map((other) => ({ value: other, text: other }))}
          onChange={(other) => setDraft([...backups, other])}
        />
      ) : null}
    </SheetForm>
  );
}

function Checks({ health }: { health: Health | undefined }) {
  if (!health || health.points.length === 0) return <p className="text-muted-foreground">还没有测试记录。</p>;
  return (
    <div className="pb-6">
      <p className="mb-3">
        近 30 天测试 {count(health.checks)} 次，{count(health.passed)} 次正常。
      </p>
      <ul>
        {health.points.toReversed().map((point, index) => (
          <li key={`${point.at}${index}`} className="grid grid-cols-[18px_1fr_auto] gap-x-3 border-t py-3 leading-snug">
            <Glyph
              mark={point.ok ? "check" : "cross"}
              size={15}
              className={point.ok ? "text-brand mt-1" : "text-destructive mt-1"}
            />
            <span>{when(point.at)}</span>
            <span className="text-muted-foreground">
              {point.ms === null ? "" : `${count(Math.round(point.ms))} 毫秒`}
            </span>
            {point.error ? (
              <span className="text-destructive col-span-2 col-start-2 max-h-28 overflow-y-auto text-sm break-words">
                {point.error}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
