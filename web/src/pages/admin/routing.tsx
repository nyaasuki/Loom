/** What happens when a model fails: how often it is tried again, and which model answers instead. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { SaveBar } from "@/components/save-bar";
import { Joint } from "@/components/way";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { useToast } from "@/components/ui/toast";
import { Glyph } from "@/dots/glyph.tsx";
import { Stage } from "@/dots/stage.tsx";
import { actions, queries, type RouterSettings } from "@/lib/data";
import { count } from "@/lib/format";
import { waits } from "@/pictures/waits.ts";
import { Page, Panel } from "@/ui/basics";
import { Loading, LoadError } from "@/ui/table";

const strategies = [
  ["simple-shuffle", "随机分配"],
  ["least-busy", "优先当前请求最少的"],
  ["latency-based-routing", "优先响应最快的"],
  ["cost-based-routing", "优先价格最低的"],
  ["usage-based-routing-v2", "优先用量最低的"],
] as const;

/** name, label, hint, the slider's range, and the most the server takes. */
const numbers = [
  ["num_retries", "失败后重试几次", "每个分组里先重试，还不行才走下一步", 0, 5, 1, 10, "次"],
  ["timeout", "每次最多等多久", "超过这个时间没有答完就算失败", 5, 600, 5, 86_400, "秒"],
  ["allowed_fails", "一分钟失败几次就暂停", "超过这个次数，这个接口先不用", 0, 10, 1, 1_000, "次"],
  ["cooldown_time", "暂停多久", "时间到了会再试", 0, 600, 5, 86_400, "秒"],
] as const;
type Name = (typeof numbers)[number][0] | "routing_strategy";
type Draft = Record<Name, string>;

const draftOf = ({ current_values: now }: RouterSettings): Draft => ({
  routing_strategy: now.routing_strategy,
  num_retries: String(now.num_retries ?? ""),
  timeout: String(now.timeout ?? ""),
  allowed_fails: String(now.allowed_fails ?? ""),
  cooldown_time: String(now.cooldown_time ?? ""),
});

const lasting = (seconds: number) =>
  seconds >= 3600
    ? `${Number((seconds / 3600).toFixed(1))} 小时`
    : seconds >= 180
      ? `${Number((seconds / 60).toFixed(1))} 分钟`
      : `${Number(seconds.toFixed(1))} 秒`;

export function Routing() {
  const settings = useQuery(queries.routerSettings());
  const models = useQuery(queries.models());
  const error = settings.error ?? models.error;
  if (settings.data && models.data) {
    const names = [...new Set(models.data.map((model) => model.name))].sort();
    return <Rules key={JSON.stringify(draftOf(settings.data))} settings={settings.data} names={names} />;
  }
  return (
    <Page title="故障切换。" lead="正在读取。">
      {error ? <LoadError error={error} /> : <Loading />}
    </Page>
  );
}

function Rules({ settings, names }: { settings: RouterSettings; names: readonly string[] }) {
  const client = useQueryClient();
  const toast = useToast();
  const saved = draftOf(settings);
  const [draft, setDraft] = useState(saved);
  const rules = new Map(
    settings.current_values.fallbacks?.flatMap((rule) =>
      Object.entries(rule).map(([model, backups]) => [model, backups.map(String)] as const),
    ),
  );
  const changed = (Object.keys(draft) as Name[]).filter((name) => draft[name] !== saved[name]);
  const save = useMutation({
    mutationFn: () =>
      actions.saveRouterSettings(
        Object.fromEntries(
          changed.map((name) => [name, name === "routing_strategy" ? draft[name] : Number(draft[name])]),
        ),
      ),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["router-settings"] });
      toast("重试规则已保存");
    },
    onError: (error) => toast(`没有保存：${error.message}`),
  });
  const fixed = (name: string) => settings.source[name] === "config";
  const set = (name: Name, value: string) => setDraft({ ...draft, [name]: value });
  const wrong = numbers.some(
    ([name, , , low, , , most]) =>
      changed.includes(name) &&
      (draft[name].trim() === "" ||
        !(Number(draft[name]) >= (name === "timeout" ? 1 : low) && Number(draft[name]) <= most)),
  );
  const retries = Math.max(0, Math.min(10, Math.round(Number(draft.num_retries) || 0)));
  const each = Math.max(0, Number(draft.timeout) || 0);
  const [example] = rules;
  const draw = useMemo(
    () =>
      waits([
        ...Array.from({ length: retries + 1 }, (_, index) => ({
          name: index === 0 ? "第一次" : `重试 ${index}`,
          note: `最多等 ${lasting(each)}`,
          seconds: Math.max(1, each),
          last: false,
        })),
        {
          name: example ? `换备用模型，例如 ${example[0]} 换成 ${example[1][0]}` : "没有备用模型",
          note: example ? "重新开始算" : "告诉用户失败原因",
          seconds: 0,
          last: true,
        },
      ]),
    [retries, each, example?.[0], example?.[1][0]],
  );
  const title = each > 0 ? `在一个分组里，用户最多等 ${lasting(each * (retries + 1))}。` : "没有设置等待上限。";
  const lead = `每次最多 ${lasting(each)}，一共试 ${retries + 1} 次。都失败就走密钥的下一个分组，最后换备用模型。`;
  return (
    <Page title={title} lead={lead}>
      <Stage
        label={`${title}${lead}`}
        draw={draw}
        flight={{ ms: 450, spread: 60 }}
        className="h-[clamp(260px,38vh,380px)]"
      />
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Panel title="重试规则">
          {numbers.map(([name, label, hint, low, high, step, most, unit]) => (
            <div key={name} className="border-t py-3">
              <div className="flex items-center justify-between gap-4">
                <span className="min-w-0 leading-snug">
                  {label}
                  <span className="text-muted-foreground block text-sm">
                    {fixed(name) ? "写在配置文件里，只能在那里修改" : hint}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <Input
                    aria-label={`${label}，${unit}`}
                    boxClassName="w-28 min-h-11"
                    className="min-h-10 text-right"
                    type="number"
                    min={name === "timeout" ? 1 : low}
                    max={most}
                    step={unit === "秒" ? "any" : "1"}
                    disabled={fixed(name)}
                    value={draft[name]}
                    onChange={(event) => set(name, event.target.value)}
                  />
                  {unit}
                </span>
              </div>
              <Slider
                label={label}
                value={Number(draft[name]) || 0}
                min={low}
                max={high}
                step={step}
                disabled={fixed(name)}
                onChange={(value) => set(name, String(value))}
              />
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t py-4">
            <span className="leading-snug">
              同名模型怎么分流
              <span className="text-muted-foreground block text-sm">用在同一个渠道里。渠道之间看优先级和权重</span>
            </span>
            <Select
              label="同名模型怎么分流"
              className="min-h-11 max-w-60"
              disabled={fixed("routing_strategy")}
              value={draft.routing_strategy}
              options={[
                ...strategies.map(([value, text]) => ({ value, text })),
                ...(strategies.some(([value]) => value === draft.routing_strategy)
                  ? []
                  : [{ value: draft.routing_strategy, text: draft.routing_strategy }]),
              ]}
              onChange={(value) => set("routing_strategy", value)}
            />
          </div>
        </Panel>
        <Backups rules={rules} names={names} />
      </div>
      {changed.length > 0 ? (
        <SaveBar
          text={wrong ? "有数字超出范围" : `改了 ${count(changed.length)} 项重试规则`}
          busy={save.isPending}
          disabled={wrong}
          onSave={() => save.mutate()}
          onUndo={() => setDraft(saved)}
        />
      ) : null}
    </Page>
  );
}

const MOST_BACKUPS = 5;

function Backups({ rules, names }: { rules: ReadonlyMap<string, readonly string[]>; names: readonly string[] }) {
  const client = useQueryClient();
  const toast = useToast();
  const [started, setStarted] = useState<readonly string[]>([]);
  const save = useMutation({
    mutationFn: ({ model, backups }: { model: string; backups: readonly string[] }) =>
      backups.length > 0 ? actions.saveFallback(model, [...backups]) : actions.deleteFallback(model),
    onSuccess: (_, { model, backups }) =>
      toast(backups.length > 0 ? `${model} 的备用模型已保存` : `${model} 不再有备用模型`),
    onError: (error) => toast(`没有保存：${error.message}`),
    onSettled: () => client.invalidateQueries({ queryKey: ["router-settings"] }),
  });
  const shown = [...new Set([...rules.keys(), ...started])];
  const rest = names.filter((name) => !shown.includes(name));
  const gone = (name: string) => name !== "*" && !names.includes(name);
  return (
    <Panel title="备用模型">
      <p className="text-muted-foreground -mt-2 mb-4">
        所有分组都失败后，按顺序换成这些模型，费用按实际回答的模型算。用户能调用原来的模型，就会用到它的备用模型，即使你没有单独开放。
      </p>
      <ul>
        {shown.map((model) => {
          const backups =
            save.isPending && save.variables.model === model ? save.variables.backups : rules.get(model) ?? [];
          const left = names.filter((name) => name !== model && !backups.includes(name));
          return (
            <li key={model} aria-label={model} className="border-t py-3.5">
              <b className="block font-semibold">
                {model === "*" ? "其他所有模型" : model}
                {gone(model) ? <span className="text-destructive ml-2 text-sm font-medium">已经不存在</span> : null}
              </b>
              <span className="mt-2 flex flex-wrap items-center gap-y-2">
                {backups.map((name) => (
                  <span key={name} className="inline-flex items-center">
                    <button
                      type="button"
                      aria-label={`去掉 ${name}`}
                      disabled={save.isPending}
                      className="bg-card hover:text-destructive ease-spring group inline-flex min-h-10 animate-[rise_300ms_var(--ease-out)] items-center gap-2.5 rounded-full pr-3.5 pl-4 transition-[color,scale] duration-300 active:scale-95"
                      onClick={() => save.mutate({ model, backups: backups.filter((other) => other !== name) })}
                    >
                      <span className={gone(name) ? "text-destructive line-through" : undefined}>{name}</span>
                      <Glyph mark="cross" size={11} />
                    </button>
                    <Joint />
                  </span>
                ))}
                {backups.length < MOST_BACKUPS && left.length > 0 ? (
                  <Select
                    label={`给 ${model} 加备用模型`}
                    className="min-h-10 w-auto min-w-36"
                    placeholder={backups.length > 0 ? "再加一个" : "选备用模型"}
                    value=""
                    disabled={save.isPending}
                    options={left.map((name) => ({ value: name, text: name }))}
                    onChange={(name) => save.mutate({ model, backups: [...backups, name] })}
                  />
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t py-4">
        <span>{names.length < 2 ? "至少要有两个模型，才能设置备用。" : "给另一个模型加备用"}</span>
        {names.length >= 2 && rest.length > 0 ? (
          <Select
            label="给哪个模型加备用"
            className="min-h-11 max-w-60"
            placeholder="选择模型"
            value=""
            options={rest.map((name) => ({ value: name, text: name }))}
            onChange={(name) => setStarted((before) => [...before, name])}
          />
        ) : null}
      </div>
    </Panel>
  );
}
