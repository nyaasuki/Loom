/** How far the price is above or below the official one, for everyone or for one provider. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { SaveBar } from "@/components/save-bar";
import { Chip } from "@/components/ui/checks";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { useToast } from "@/components/ui/toast";
import { Stage } from "@/dots/stage.tsx";
import { cn } from "@/lib/cn.ts";
import { actions, type Channel, type Margin, type Model, queries } from "@/lib/data";
import { count, money } from "@/lib/format";
import { coins } from "@/pictures/coins.ts";
import { Notice, Page } from "@/ui/basics";
import { Loading, LoadError } from "@/ui/table";
import { providerText, RELAY_TEXT, sourceText } from "./providers.ts";

const DEFAULT = "global";
/** LiteLLM keeps a surcharge for its own customer feature in the same map. */
const RESERVED = new Set([DEFAULT, "customer"]);

type Margins = Readonly<Record<string, Margin>>;
/** As typed, so that an unfinished number survives. */
type Row = { percent: string; fee: string };
type Draft = Readonly<Record<string, Row>>;

const rowOf = (margin: Margin | undefined): Row => ({
  percent: String(Number(((margin?.percentage ?? 0) * 100).toPrecision(10))),
  fee: String(margin?.fixed_amount ?? 0),
});
const draftOf = (values: Margins): Draft => ({
  [DEFAULT]: rowOf(values[DEFAULT]),
  ...Object.fromEntries(
    Object.entries(values)
      .filter(([name]) => !RESERVED.has(name))
      .map(([name, margin]) => [name, rowOf(margin)]),
  ),
});
const isWrong = ({ percent, fee }: Row) =>
  percent.trim() === "" ||
  fee.trim() === "" ||
  !(Number(percent) >= -100 && Number(percent) <= 1000 && Number(fee) >= 0);

export function MarkupPage() {
  const margins = useQuery(queries.margins());
  const models = useQuery(queries.models());
  const channels = useQuery(queries.channels());
  const error = margins.error ?? models.error ?? channels.error;
  if (margins.data && models.data && channels.data)
    return (
      <Markup
        key={JSON.stringify(margins.data.values)}
        values={margins.data.values}
        editable={margins.data.editable}
        models={models.data}
        channels={channels.data}
      />
    );
  return (
    <Page title="加价。" lead="正在读取。">
      {error ? <LoadError error={error} /> : <Loading />}
    </Page>
  );
}

function Markup({
  values,
  editable,
  models,
  channels,
}: {
  values: Margins;
  editable: boolean;
  models: readonly Model[];
  channels: readonly Channel[];
}) {
  const client = useQueryClient();
  const toast = useToast();
  const saved = useMemo(() => draftOf(values), [values]);
  const [draft, setDraft] = useState(saved);
  const [shown, setShown] = useState(DEFAULT);
  const inUse = models.flatMap((model) => model.provider ?? []);
  const providers = [...new Set([...inUse, ...Object.keys(saved).filter((name) => name !== DEFAULT)])].sort();
  const changed = [...new Set([...Object.keys(saved), ...Object.keys(draft)])].filter(
    (name) => saved[name]?.percent !== draft[name]?.percent || saved[name]?.fee !== draft[name]?.fee,
  );
  const save = useMutation({
    mutationFn: () =>
      actions.saveMargins({
        ...Object.fromEntries(
          Object.entries(draft).map(([name, row]) => [
            name,
            { percentage: Number((Number(row.percent) / 100).toPrecision(10)), fixed_amount: Number(row.fee) },
          ]),
        ),
      }),
    onSuccess: async () => {
      await client.invalidateQueries();
      toast("加价已保存，立即生效");
    },
    onError: (error) => toast(`没有保存：${error.message}`),
  });
  // Relays are billed as OpenAI, so one markup holds for both.
  const relays = channels.some((channel) => sourceText(channel.provider, channel.address) === RELAY_TEXT);
  const labelOf = (name: string) => (name === "openai" && relays ? "OpenAI 和兼容接口" : providerText(name));
  const row = draft[shown] ?? draft[DEFAULT]!;
  const extra = Math.max(-100, Number(row.percent) || 0) / 100;
  const fee = Math.max(0, Number(row.fee) || 0);
  const draw = useMemo(() => coins(extra), [extra]);
  const title = `${shown === DEFAULT ? "" : `${labelOf(shown)} 的`}官方价 $1，用户付 ${money(1 + extra)}。`;
  const lead = `${fee > 0 ? `每次请求再加 ${money(fee)}。` : ""}实际扣款再乘分组倍率。`;
  const change = (name: string, next: Row) => {
    setShown(name);
    setDraft({ ...draft, [name]: next });
  };
  const wrong = Object.values(draft).some(isWrong);
  return (
    <Page title={title} lead={lead}>
      {editable ? null : <Notice tone="warn">加价由配置文件管理，此处不可修改。</Notice>}
      <Stage
        label={`${title}${lead}`}
        draw={draw}
        flight={{ ms: 320, spread: 60 }}
        className="h-[clamp(200px,32vh,300px)]"
      />
      {extra === -1 && fee === 0 ? <Notice tone="warn">下调 100%，这些模型将免费。</Notice> : null}
      <ul>
        {[DEFAULT, ...providers].map((name) => {
          const own = draft[name];
          const value = own ?? draft[DEFAULT]!;
          const label = name === DEFAULT ? "默认" : labelOf(name);
          const billed = models.filter((model) => model.provider === name);
          const sources = channels.filter((channel) => billed.some((model) => model.channel === channel.id));
          const from = [
            ...sources.map((channel) => channel.name),
            ...(billed.some((model) => !model.channel) ? ["未归入渠道"] : []),
          ].join("、");
          const shared = { type: "number", step: "any", disabled: !editable } as const;
          return (
            <li
              key={name}
              aria-label={label}
              className="grid min-h-[88px] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 border-t py-3.5 leading-snug lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_130px_150px_120px]"
              onFocus={() => setShown(name)}
              onPointerDown={() => setShown(name)}
            >
              <div className="min-w-0">
                <b className="block font-semibold">{label}</b>
                <span className="text-muted-foreground block truncate text-sm">
                  {name === DEFAULT
                    ? "未单独设置的供应商"
                    : billed.length > 0
                      ? `${count(billed.length)} 个模型，渠道：${from}`
                      : "没有模型"}
                </span>
              </div>
              <Slider
                label={`${label}加价`}
                className={cn("max-lg:order-3 max-lg:col-span-2", !own && "opacity-45")}
                value={Number(value.percent) || 0}
                min={-100}
                max={100}
                from={0}
                step={1}
                disabled={!editable}
                onChange={(next) => change(name, { ...value, percent: String(next) })}
              />
              <div className="grid grid-cols-2 gap-4 max-lg:order-4 max-lg:col-span-2 lg:contents">
                <label className="flex items-center gap-2">
                  <Input
                    {...shared}
                    aria-label={`${label}加价，百分比`}
                    min="-100"
                    max="1000"
                    boxClassName={cn("min-h-11 pr-4", !own && "opacity-60")}
                    className="min-h-10 text-right"
                    value={value.percent}
                    onChange={(event) => change(name, { ...value, percent: event.target.value })}
                  />
                  %
                </label>
                <label className="flex items-center gap-2">
                  <span className="text-muted-foreground text-sm whitespace-nowrap">每次加</span>
                  <Input
                    {...shared}
                    min="0"
                    before="$"
                    aria-label={`${label}每次请求加收，美元`}
                    boxClassName={cn("min-h-11 pr-4", !own && "opacity-60")}
                    className="min-h-10"
                    value={value.fee}
                    onChange={(event) => change(name, { ...value, fee: event.target.value })}
                  />
                </label>
              </div>
              <span className="flex justify-end max-lg:order-2">
                {name === DEFAULT ? null : (
                  <Chip
                    pressed={!own}
                    className="min-h-10 px-4 text-[15px]"
                    onPress={(follow) => {
                      setShown(name);
                      if (!editable) return;
                      const { [name]: _, ...rest } = draft;
                      setDraft(follow ? rest : { ...draft, [name]: value });
                    }}
                  >
                    跟随默认
                  </Chip>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {changed.length > 0 ? (
        <SaveBar
          text={
            wrong
              ? "加价范围 -100% 到 1000%，每次加收不能小于 0"
              : `改了${changed.map((name) => (name === DEFAULT ? "默认" : ` ${labelOf(name)} `)).join("、")}加价`
          }
          busy={save.isPending}
          disabled={wrong}
          onSave={() => save.mutate()}
          onUndo={() => setDraft(saved)}
        />
      ) : null}
    </Page>
  );
}
