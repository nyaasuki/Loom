import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { actions, queries, type RouterSettings } from "@/lib/data";
import { Badge, Button, Field, Notice, Page, Section, Select, TextField } from "@/ui/basics";
import { FormDialog } from "@/ui/dialog";
import { LoadError, Table } from "@/ui/table";
import { useToast } from "@/ui/toast";

type Rule = { model: string; backups: readonly string[] };
type Open = { kind: "create" } | { kind: "edit" | "delete"; rule: Rule } | null;

export function Routing() {
  const [open, setOpen] = useState<Open>(null);
  const settings = useQuery(queries.routerSettings());
  const models = useQuery(queries.models());
  const names = [...new Set(models.data?.map((model) => model.name))].sort();
  const rules = settings.data?.current_values.fallbacks?.flatMap((rule) =>
    Object.entries(rule).map(([model, backups]) => ({ model, backups: backups.map(String) })),
  );
  const error = settings.error ?? models.error;
  const close = () => setOpen(null);
  const nameCell = (name: string): ReactNode =>
    !models.data || names.includes(name) || name === "*" ? name : <Badge tone="warn">{name}（已不存在）</Badge>;
  return (
    <Page
      title="故障切换"
      lead="模型出错时自动重试，重试后仍然失败，就按顺序换成备用模型来回答。"
      actions={
        <Button tone="primary" disabled={names.length < 2} onClick={() => setOpen({ kind: "create" })}>
          添加备用模型
        </Button>
      }
    >
      {error ? <LoadError error={error} /> : null}
      <Table
        rows={error ? [] : rules ?? (settings.data ? [] : undefined)}
        rowKey={(rule) => rule.model}
        empty="还没有备用模型。至少要有两个模型才能添加。"
        columns={[
          { title: "模型", cell: (rule) => <span className="font-medium">{nameCell(rule.model)}</span> },
          {
            title: "备用模型（按顺序尝试）",
            cell: (rule) => (
              <ol className="flex flex-wrap gap-x-4">
                {rule.backups.map((name, index) => (
                  <li key={name}>
                    {index + 1}. {nameCell(name)}
                  </li>
                ))}
              </ol>
            ),
          },
          {
            title: "操作",
            numeric: true,
            cell: (rule) => (
              <>
                <Button tone="quiet" onClick={() => setOpen({ kind: "edit", rule })}>
                  编辑
                </Button>
                <Button tone="quiet" onClick={() => setOpen({ kind: "delete", rule })}>
                  删除
                </Button>
              </>
            ),
          },
        ]}
      />
      <Notice tone="warn">
        用户只要能调用主模型，切换时就会用到备用模型，即使你没有给他开放备用模型。但只会用他可用的分组。费用按实际回答的模型和分组计算。
      </Notice>
      {settings.data ? <RetrySettings settings={settings.data} /> : null}
      {open?.kind === "create" ? (
        <EditRule names={names} taken={rules?.map((rule) => rule.model) ?? []} onClose={close} />
      ) : null}
      {open?.kind === "edit" ? <EditRule names={names} rule={open.rule} taken={[]} onClose={close} /> : null}
      {open?.kind === "delete" ? (
        <FormDialog
          title={`删除“${open.rule.model}”的备用模型`}
          submit="删除"
          done="备用模型已删除"
          danger
          onSubmit={() => actions.deleteFallback(open.rule.model)}
          onClose={close}
        >
          <p>以后这个模型出错时，用户会直接收到错误。</p>
        </FormDialog>
      ) : null}
    </Page>
  );
}

const order = ["第一", "第二", "第三", "第四", "第五"] as const;

function EditRule({
  names,
  rule,
  taken,
  onClose,
}: {
  names: readonly string[];
  rule?: Rule;
  taken: readonly string[];
  onClose: () => void;
}) {
  const [model, setModel] = useState(rule?.model ?? "");
  const [backups, setBackups] = useState<readonly string[]>(rule?.backups ?? []);
  const places = Math.min(order.length, Math.max(3, backups.length));
  const choose = (index: number, name: string) =>
    setBackups(
      name
        ? [...backups.slice(0, index), name, ...backups.slice(index + 1)]
        : backups.filter((_, place) => place !== index),
    );
  return (
    <FormDialog
      title={rule ? `编辑“${rule.model}”的备用模型` : "添加备用模型"}
      submit="保存"
      done="备用模型已保存"
      onSubmit={() => actions.saveFallback(model, [...backups])}
      onClose={onClose}
    >
      {rule ? null : (
        <Field label="模型" hint="这个模型出错时才会切换。">
          {(id) => (
            <Select
              id={id}
              required
              value={model}
              onChange={(event) => {
                setModel(event.target.value);
                setBackups(backups.filter((name) => name !== event.target.value));
              }}
            >
              <option value="">选择模型</option>
              {names
                .filter((name) => !taken.includes(name))
                .map((name) => (
                  <option key={name}>{name}</option>
                ))}
            </Select>
          )}
        </Field>
      )}
      {order.slice(0, places).map((label, index) => (
        <Field key={label} label={`${label}备用`}>
          {(id) => (
            <Select
              id={id}
              required={index === 0}
              disabled={index > backups.length}
              value={backups[index] ?? ""}
              onChange={(event) => choose(index, event.target.value)}
            >
              <option value="">{index === 0 ? "选择模型" : "不设置"}</option>
              {[...new Set([...names, ...backups])]
                .filter((name) => name !== model && (name === backups[index] || !backups.includes(name)))
                .map((name) => (
                  <option key={name}>{name}</option>
                ))}
            </Select>
          )}
        </Field>
      ))}
    </FormDialog>
  );
}

const strategies: Record<string, string> = {
  "simple-shuffle": "随机分配",
  "least-busy": "优先当前请求最少的",
  "latency-based-routing": "优先响应最快的",
  "cost-based-routing": "优先价格最低的",
  "usage-based-routing-v2": "优先用量最低的",
};

const numbers = [
  ["num_retries", "重试次数", "失败后先重试几次，再换备用模型。", "0", "10"],
  ["timeout", "单次请求超时（秒）", "超过这个时间没有完成就算失败。", "1", "86400"],
  ["allowed_fails", "允许的失败次数", "一分钟内失败超过这个次数，就暂停使用。", "0", "1000"],
  ["cooldown_time", "暂停时长（秒）", "暂停结束后会再次尝试。", "0", "86400"],
] as const;

type Draft = Record<(typeof numbers)[number][0] | "routing_strategy", string>;

function RetrySettings({ settings }: { settings: RouterSettings }) {
  const client = useQueryClient();
  const toast = useToast();
  const { current_values: current, source } = settings;
  const [draft, setDraft] = useState<Draft>({
    routing_strategy: current.routing_strategy,
    num_retries: String(current.num_retries ?? ""),
    timeout: String(current.timeout ?? ""),
    allowed_fails: String(current.allowed_fails ?? ""),
    cooldown_time: String(current.cooldown_time ?? ""),
  });
  const [saved, setSaved] = useState(draft);
  const changed = (Object.keys(draft) as (keyof Draft)[]).filter((name) => draft[name] !== saved[name]);
  const save = useMutation({
    mutationFn: () =>
      actions.saveRouterSettings(
        Object.fromEntries(
          changed.map((name) => [name, name === "routing_strategy" ? draft[name] : Number(draft[name])]),
        ),
      ),
    onSuccess: async () => {
      setSaved(draft);
      await client.invalidateQueries({ queryKey: ["router-settings"] });
      toast("设置已保存");
    },
  });
  const fixed = (name: string) => source[name] === "config";
  const set = (name: keyof Draft, value: string) => setDraft({ ...draft, [name]: value });
  return (
    <Section title="重试与分流">
      <form
        className="flex max-w-2xl flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <Field
          label="同名模型怎么分流"
          hint={
            fixed("routing_strategy")
              ? "在配置文件中设置。"
              : "用于同一个渠道里的同名模型。渠道之间先看优先级，再看权重。"
          }
        >
          {(id) => (
            <Select
              id={id}
              className="w-fit"
              disabled={fixed("routing_strategy")}
              value={draft.routing_strategy}
              onChange={(event) => set("routing_strategy", event.target.value)}
            >
              {draft.routing_strategy in strategies ? null : <option>{draft.routing_strategy}</option>}
              {Object.entries(strategies).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          {numbers.map(([name, label, hint, min, max]) => (
            <TextField
              key={name}
              label={label}
              hint={fixed(name) ? "在配置文件中设置。" : hint}
              type="number"
              min={min}
              max={max}
              step={name === "timeout" || name === "cooldown_time" ? "any" : "1"}
              required={saved[name] !== ""}
              disabled={fixed(name)}
              value={draft[name]}
              onChange={(event) => set(name, event.target.value)}
            />
          ))}
        </div>
        {save.error ? <Notice tone="bad">{save.error.message}</Notice> : null}
        <Button type="submit" tone="primary" className="self-start" busy={save.isPending} disabled={!changed.length}>
          保存设置
        </Button>
      </form>
    </Section>
  );
}
