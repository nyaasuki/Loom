import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { actions, type Channel, type Model, queries } from "@/lib/data";
import { money, perMillion } from "@/lib/format";
import { Badge, Button, Field, Input, Page, Segmented, Select, TextField } from "@/ui/basics";
import { FormDialog } from "@/ui/dialog";
import { LoadError, Table } from "@/ui/table";
import { useToast } from "@/ui/toast";
import { TestButton } from "./model-parts";

type Open = { kind: "edit" | "move" | "delete"; model: Model } | { kind: "create" } | null;

export function AdminModels() {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Open>(null);
  const { data, error } = useQuery(queries.models());
  const channels = useQuery(queries.channels()).data ?? [];
  const channelOf = (model: Model) => channels.find((channel) => channel.id === model.channel);
  const needle = search.trim().toLowerCase();
  const rows = data?.filter((model) => `${model.name} ${model.target ?? ""}`.toLowerCase().includes(needle));
  const close = () => setOpen(null);
  return (
    <Page
      title="模型"
      lead="价格单位是美元每百万 tokens，没有单独定价的模型使用同步来的官方价格。下面一行是供应商加价后的价格，用户支付时还要乘以分组倍率。"
      actions={
        <Button tone="primary" onClick={() => setOpen({ kind: "create" })}>
          添加模型
        </Button>
      }
    >
      <RefuseUnpriced />
      <Input
        type="search"
        aria-label="搜索模型"
        placeholder="搜索模型"
        className="max-w-xs"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {error ? (
        <LoadError error={error} />
      ) : (
        <Table
          rows={rows}
          rowKey={(model) => model.id}
          empty={needle ? "没有匹配的模型。" : "还没有模型。添加一个供应商模型，用户就能调用。"}
          columns={[
            {
              title: "名称",
              cell: (model) => (
                <span className="inline-flex flex-wrap items-center gap-2 font-medium">
                  {model.name}
                  {model.priced ? null : <Badge tone="warn">未定价</Badge>}
                  {model.own_price ? <Badge>单独定价</Badge> : null}
                  {model.blocked ? <Badge tone="bad">已停用</Badge> : null}
                </span>
              ),
            },
            {
              title: "渠道",
              cell: (model) => channelOf(model)?.name ?? <span className="text-muted">未归入渠道</span>,
            },
            { title: "供应商模型", cell: (model) => model.target },
            { title: "输入", numeric: true, cell: (model) => <Price model={model} cost={model.input} /> },
            { title: "输出", numeric: true, cell: (model) => <Price model={model} cost={model.output} /> },
            { title: "缓存读取", numeric: true, cell: (model) => <Price model={model} cost={model.cache_read} /> },
            {
              title: "操作",
              numeric: true,
              cell: (model) =>
                model.editable ? (
                  <>
                    <Button tone="quiet" onClick={() => setOpen({ kind: "edit", model })}>
                      编辑
                    </Button>
                    <TestButton model={model} />
                    <BlockButton model={model} />
                    {channels.length > 0 ? (
                      <Button tone="quiet" onClick={() => setOpen({ kind: "move", model })}>
                        移到渠道
                      </Button>
                    ) : null}
                    <Button tone="quiet" onClick={() => setOpen({ kind: "delete", model })}>
                      删除
                    </Button>
                  </>
                ) : (
                  <>
                    <TestButton model={model} />
                    <span className="text-muted">在配置文件中修改</span>
                  </>
                ),
            },
          ]}
        />
      )}
      {open?.kind === "create" ? <CreateModel onClose={close} /> : null}
      {open?.kind === "edit" ? <EditModel model={open.model} onClose={close} /> : null}
      {open?.kind === "move" ? <MoveModel model={open.model} channels={channels} onClose={close} /> : null}
      {open?.kind === "delete" ? (
        <FormDialog
          title={`删除模型“${open.model.name}”`}
          submit="删除模型"
          done="模型已删除"
          danger
          onSubmit={() => actions.deleteModel(open.model.id)}
          onClose={close}
        >
          <p>
            {open.model.channel
              ? "这个渠道不再提供它，其他渠道里的同名模型不受影响。"
              : "用户会立即无法调用它，保存的供应商密钥也会一起删除。"}
          </p>
        </FormDialog>
      ) : null}
    </Page>
  );
}

function Price({ model, cost }: { model: Model; cost: number | null }) {
  const { factor, fee } = model.markup;
  const marked = cost !== null && (factor !== 1 || fee > 0);
  return (
    <div>
      <div>{perMillion(cost)}</div>
      {marked ? (
        <div className="text-muted text-[13px]">
          加价后 {perMillion(cost * factor)}
          {fee > 0 ? ` + ${money(fee)}/次` : ""}
        </div>
      ) : null}
    </div>
  );
}

const perToken = (perMillionTokens: string) => Number(perMillionTokens) / 1_000_000;
const asField = (price: number | null) => (price === null ? "" : String(Number((price * 1_000_000).toPrecision(10))));

function PriceFields({
  input,
  output,
  required,
  onInput,
  onOutput,
}: {
  input: string;
  output: string;
  required: boolean;
  onInput: (value: string) => void;
  onOutput: (value: string) => void;
}) {
  const shared = { type: "number", min: "0", step: "any", required } as const;
  return (
    <div className="grid grid-cols-2 gap-4">
      <TextField {...shared} label="输入价格" value={input} onChange={(event) => onInput(event.target.value)} />
      <TextField {...shared} label="输出价格" value={output} onChange={(event) => onOutput(event.target.value)} />
    </div>
  );
}

function EditModel({ model, onClose }: { model: Model; onClose: () => void }) {
  const [name, setName] = useState(model.name);
  const [target, setTarget] = useState(model.target ?? "");
  const [apiKey, setApiKey] = useState("");
  const [apiBase, setApiBase] = useState(model.api_base ?? "");
  const [pricing, setPricing] = useState<"synced" | "own">(model.own_price ? "own" : "synced");
  const [input, setInput] = useState(asField(model.input));
  const [output, setOutput] = useState(asField(model.output));
  const prices =
    pricing === "own"
      ? { input_cost_per_token: perToken(input), output_cost_per_token: perToken(output) }
      : { input_cost_per_token: null, output_cost_per_token: null };
  return (
    <FormDialog
      title={`编辑模型“${model.name}”`}
      submit="保存"
      done="模型已保存"
      onSubmit={() =>
        actions.updateModel(model.id, {
          model_name: name.trim(),
          litellm_params: {
            model: target.trim(),
            ...(apiKey ? { api_key: apiKey } : {}),
            ...(apiBase.trim() ? { api_base: apiBase.trim() } : {}),
            ...prices,
          },
        })
      }
      onClose={onClose}
    >
      <TextField
        label="名称"
        hint="修改后，用户要用新名称调用。"
        required
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <TextField
        label="供应商模型"
        hint="格式为“供应商/模型”，例如 openai/gpt-4o。"
        required
        value={target}
        onChange={(event) => setTarget(event.target.value)}
      />
      {model.channel ? (
        <p className="text-muted text-[13px]">供应商密钥和接口地址由渠道提供，请在“渠道”页面修改。</p>
      ) : (
        <>
          <TextField
            label="供应商密钥"
            hint="留空则继续使用已保存的密钥。"
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
          />
          <TextField
            label="接口地址"
            hint={
              model.api_base ? "可以换成新地址。要恢复官方地址，请删除后重新添加模型。" : "只有自建或中转服务需要填写。"
            }
            type="url"
            required={model.api_base !== null}
            value={apiBase}
            onChange={(event) => setApiBase(event.target.value)}
          />
        </>
      )}
      <div>
        <p className="mb-1.5 font-medium">价格</p>
        <Segmented
          label="价格"
          value={pricing}
          options={[
            ["synced", "跟随价格同步"],
            ["own", "单独定价"],
          ]}
          onChange={setPricing}
        />
      </div>
      {pricing === "own" ? (
        <>
          <PriceFields input={input} output={output} required onInput={setInput} onOutput={setOutput} />
          <p className="text-muted -mt-2 text-[13px]">美元每百万 tokens。官方价格变化时不会跟着变。</p>
        </>
      ) : null}
    </FormDialog>
  );
}

function MoveModel({ model, channels, onClose }: { model: Model; channels: readonly Channel[]; onClose: () => void }) {
  const fitting = channels.filter((channel) => channel.provider === model.provider && channel.id !== model.channel);
  const [channel, setChannel] = useState("");
  return (
    <FormDialog
      title={`把“${model.name}”移到渠道`}
      submit="移动"
      done="模型已移到渠道"
      disabled={fitting.length === 0}
      onSubmit={() => actions.moveModel(model.id, channel)}
      onClose={onClose}
    >
      {fitting.length > 0 ? (
        <Field label="渠道" hint="模型自己的供应商密钥和接口地址会删除，改用渠道的，不能恢复。">
          {(id) => (
            <Select id={id} required value={channel} onChange={(event) => setChannel(event.target.value)}>
              <option value="">选择渠道</option>
              {fitting.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : (
        <p>没有其他渠道使用供应商 {model.provider}。请先在“渠道”页面添加一个。</p>
      )}
    </FormDialog>
  );
}

function BlockButton({ model }: { model: Model }) {
  const client = useQueryClient();
  const toast = useToast();
  const toggle = useMutation({
    mutationFn: () => actions.updateModel(model.id, { blocked: !model.blocked }),
    onSuccess: async () => {
      await client.invalidateQueries();
      toast(model.blocked ? "模型已启用" : "模型已停用");
    },
    onError: (error) => toast(`操作失败：${error.message}`),
  });
  return (
    <Button tone="quiet" busy={toggle.isPending} onClick={() => toggle.mutate()}>
      {model.blocked ? "启用" : "停用"}
    </Button>
  );
}

function RefuseUnpriced() {
  const client = useQueryClient();
  const toast = useToast();
  const setting = useQuery(queries.refuseUnpriced());
  const save = useMutation({
    mutationFn: actions.refuseUnpriced,
    onSuccess: async (_, enabled) => {
      await client.invalidateQueries();
      toast(enabled ? "没有价格的模型会被拒绝" : "没有价格的模型可以免费调用");
    },
  });
  const error = setting.error ?? save.error;
  return (
    <div>
      <label className="flex w-fit items-center gap-2">
        <input
          type="checkbox"
          disabled={!setting.data || save.isPending}
          checked={setting.data?.enabled ?? false}
          onChange={(event) => save.mutate(event.target.checked)}
        />
        拒绝调用没有价格的模型，避免用户绕过余额
      </label>
      {error ? <LoadError error={error} /> : null}
    </div>
  );
}

function CreateModel({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiBase, setApiBase] = useState("");
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const create = () =>
    actions.createModel({
      model_name: name.trim(),
      litellm_params: {
        model: target.trim(),
        ...(apiKey ? { api_key: apiKey } : {}),
        ...(apiBase ? { api_base: apiBase.trim() } : {}),
        ...(input || output
          ? { input_cost_per_token: perToken(input || "0"), output_cost_per_token: perToken(output || "0") }
          : {}),
      },
    });
  return (
    <FormDialog title="添加模型" submit="添加模型" done="模型已添加" onSubmit={create} onClose={onClose}>
      <TextField
        label="名称"
        hint="用户调用时填写的模型名。"
        required
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <TextField
        label="供应商模型"
        hint="格式为“供应商/模型”，例如 openai/gpt-4o。"
        required
        value={target}
        onChange={(event) => setTarget(event.target.value)}
      />
      <TextField
        label="供应商密钥"
        hint="加密保存在代理数据库里，之后不再显示。"
        type="password"
        autoComplete="off"
        value={apiKey}
        onChange={(event) => setApiKey(event.target.value)}
      />
      <TextField
        label="接口地址（可选）"
        hint="只有自建或中转服务需要填写。"
        type="url"
        value={apiBase}
        onChange={(event) => setApiBase(event.target.value)}
      />
      <PriceFields input={input} output={output} required={false} onInput={setInput} onOutput={setOutput} />
      <p className="text-muted -mt-2 text-[13px]">美元每百万 tokens。留空则自动使用同步来的官方价格。</p>
    </FormDialog>
  );
}
