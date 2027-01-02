/** Adding a model by hand, and everything that can be changed about one. */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { type Art, Danger, Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { Glyph } from "@/dots/glyph.tsx";
import { halftone } from "@/dots/halftone.ts";
import { bigMark } from "@/dots/shapes.ts";
import { patterns } from "@/dots/patterns.ts";
import { actions, type Channel, type Health, type Model } from "@/lib/data";
import { count, spaced, when } from "@/lib/format";
import { Field, fieldLegend, Notice, TextField } from "@/ui/basics";
import { FormDialog, SheetForm } from "@/ui/dialog";
import { officialName, providerText } from "./providers.ts";

const useNameArt = (name: string): Art =>
  useCallback((area) => (name ? halftone(name, area, 4.4, "ink") : bigMark(patterns.price, area)), [name]);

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
          ["synced", "跟随价格同步"],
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
          ? "官方价格变化时不会跟着变。"
          : row
            ? `现在按 ${officialName(row)} 的官方价计费，官方调价时跟着变。`
            : "使用同步来的官方价格，官方没有公布时就没有价格。"}
      </p>
    </fieldset>
  );
}

export function CreateModel({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiBase, setApiBase] = useState("");
  const [prices, setPrices] = useState<Prices>({ pricing: "synced", input: "", output: "" });
  const art = useNameArt(name.trim());
  return (
    <FormDialog
      title="添加模型"
      lead="要和其他供应商互相切换，就在“渠道”里添加。"
      art={art}
      artHeight={84}
      submit="添加模型"
      done="模型已添加"
      onClose={onClose}
      onSubmit={async () => {
        await actions.createModel({
          model_name: name.trim(),
          litellm_params: {
            model: target.trim(),
            ...(apiKey ? { api_key: apiKey } : {}),
            ...(apiBase.trim() ? { api_base: apiBase.trim() } : {}),
            ...(prices.pricing === "own"
              ? { input_cost_per_token: perToken(prices.input), output_cost_per_token: perToken(prices.output) }
              : {}),
          },
        });
        // The model is saved either way, and the server looks again by itself.
        await actions.matchPrices().catch(() => undefined);
      }}
    >
      <TextField
        label="名称，用户调用时填这个"
        placeholder="例如：gpt-4o"
        required
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <TextField
        label="供应商模型"
        hint="写成“供应商/模型”。"
        placeholder="例如：openai/gpt-4o"
        required
        value={target}
        onChange={(event) => setTarget(event.target.value)}
      />
      <TextField
        label="供应商密钥"
        hint="加密保存，以后不再显示。"
        placeholder="sk-…"
        type="password"
        autoComplete="off"
        value={apiKey}
        onChange={(event) => setApiKey(event.target.value)}
      />
      <TextField
        label="接口地址（可选）"
        hint="只有自建或中转服务需要填写。"
        placeholder="https://"
        type="url"
        value={apiBase}
        onChange={(event) => setApiBase(event.target.value)}
      />
      <PriceFields value={prices} onChange={setPrices} />
    </FormDialog>
  );
}

type Tab = "rules" | "checks" | "channel";

export function ManageModel({
  model,
  channels,
  health,
  onClose,
}: {
  model: Model;
  channels: readonly Channel[];
  health: Health | undefined;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>(model.editable ? "rules" : "checks");
  const art = useNameArt(model.name);
  const fitting = channels.filter((channel) => channel.provider === model.provider && channel.id !== model.channel);
  const tabs: (readonly [Tab, string])[] = [
    ...(model.editable ? [["rules", "设置"] as const] : []),
    ["checks", "测试记录"],
    ...(model.editable && fitting.length > 0 ? [["channel", "换渠道"] as const] : []),
  ];
  const home = channels.find((channel) => channel.id === model.channel);
  return (
    <Sheet
      title={model.editable ? "设置模型" : "查看模型"}
      lead={`${model.name}，来自${home ? spaced(home.name) : `${providerText(model.provider)}，没有归入渠道`}`}
      art={art}
      artHeight={84}
      onClose={onClose}
    >
      <Segmented label="内容" value={tab} options={tabs} onChange={setTab} className="mb-5" />
      {tab === "rules" ? <Rules model={model} /> : null}
      {tab === "checks" ? <Checks model={model} health={health} /> : null}
      {tab === "channel" ? <Move model={model} channels={fitting} /> : null}
    </Sheet>
  );
}

function Rules({ model }: { model: Model }) {
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(model.name);
  const [target, setTarget] = useState(model.target ?? "");
  const [apiKey, setApiKey] = useState("");
  const [apiBase, setApiBase] = useState(model.api_base ?? "");
  const [prices, setPrices] = useState<Prices>({
    pricing: model.own_price ? "own" : "synced",
    input: asField(model.input),
    output: asField(model.output),
  });
  return (
    <SheetForm
      submit="保存"
      done="模型已保存"
      onSubmit={async () => {
        await actions.updateModel(model.id, {
          model_name: name.trim(),
          // The price was matched with the old name, and must not stay for another model.
          ...(model.priced_as && target.trim() !== model.target ? { model_info: { base_model: target.trim() } } : {}),
          litellm_params: {
            model: target.trim(),
            ...(apiKey ? { api_key: apiKey } : {}),
            ...(apiBase.trim() && !model.channel ? { api_base: apiBase.trim() } : {}),
            ...(prices.pricing === "own"
              ? { input_cost_per_token: perToken(prices.input), output_cost_per_token: perToken(prices.output) }
              : { input_cost_per_token: null, output_cost_per_token: null }),
          },
        });
        // The model is saved either way, and the server looks again by itself.
        await actions.matchPrices().catch(() => undefined);
      }}
      after={
        <Danger
          text="不再提供这个模型"
          action="删除模型"
          question={
            model.channel ? "这个渠道不再提供它，其他渠道里的同名模型照常。" : "用户立即无法调用，供应商密钥一起删除。"
          }
          onConfirm={async () => {
            await actions.deleteModel(model.id);
            await client.invalidateQueries();
            toast("模型已删除");
          }}
        />
      }
    >
      <TextField
        label="名称，用户调用时填这个"
        hint={name.trim() === model.name ? undefined : "保存后，用户要用新名称调用。"}
        required
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <TextField
        label="供应商模型"
        hint="写成“供应商/模型”。"
        required
        value={target}
        onChange={(event) => setTarget(event.target.value)}
      />
      {model.channel ? null : (
        <>
          <TextField
            label="供应商密钥"
            placeholder="已保存，填写就会替换"
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
          />
          <TextField
            label="接口地址"
            hint={
              model.api_base ? "可以换成新地址。要恢复官方地址，请删除后重新添加。" : "只有自建或中转服务需要填写。"
            }
            placeholder="https://"
            type="url"
            required={model.api_base !== null}
            value={apiBase}
            onChange={(event) => setApiBase(event.target.value)}
          />
        </>
      )}
      <PriceFields value={prices} row={target.trim() === model.target ? model.priced_as : null} onChange={setPrices} />
    </SheetForm>
  );
}

function Checks({ model, health }: { model: Model; health: Health | undefined }) {
  if (!health || health.points.length === 0)
    return <p className="text-muted-foreground">还没有测试过 {model.name}。点列表里的“测试”，结果会记在这里。</p>;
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

function Move({ model, channels }: { model: Model; channels: readonly Channel[] }) {
  const [channel, setChannel] = useState("");
  return (
    <SheetForm
      submit="移过去"
      done="模型已换到新渠道"
      disabled={!channel}
      onSubmit={() => actions.moveModel(model.id, channel)}
    >
      <Field label="换到哪个渠道">
        {(id) => (
          <Select
            id={id}
            placeholder="选择渠道"
            value={channel}
            options={channels.map((item) => ({ value: item.id, text: item.name }))}
            onChange={setChannel}
          />
        )}
      </Field>
      {model.channel ? null : <Notice tone="warn">模型自己的供应商密钥和接口地址会删除，改用渠道的，不能恢复。</Notice>}
    </SheetForm>
  );
}
