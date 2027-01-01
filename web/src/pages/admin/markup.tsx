import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { actions, type Margin, queries } from "@/lib/data";
import { money } from "@/lib/format";
import { Badge, Button, Notice, Page, TextField } from "@/ui/basics";
import { FormDialog } from "@/ui/dialog";
import { LoadError, Table } from "@/ui/table";
import { useToast } from "@/ui/toast";

const DEFAULT = "global";
/** LiteLLM keeps a surcharge for its own customer feature in the same map. */
const RESERVED = new Set([DEFAULT, "customer"]);
const none: Margin = { percentage: 0, fixed_amount: 0 };

const percentText = (margin: Margin) => String(Number((margin.percentage * 100).toPrecision(10)));
const labelOf = (name: string) => (name === DEFAULT ? "默认" : name);

export function MarkupPage() {
  const margins = useQuery(queries.margins());
  const models = useQuery(queries.models());
  const client = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<string | null>(null);
  const values = margins.data?.values ?? {};
  const inUse = models.data?.flatMap((model) => model.provider ?? []) ?? [];
  const providers = [...new Set([...inUse, ...Object.keys(values).filter((name) => !RESERVED.has(name))])].sort();
  const reset = useMutation({
    mutationFn: (name: string) =>
      actions.saveMargins(Object.fromEntries(Object.entries(values).filter(([key]) => key !== name))),
    onSuccess: async () => {
      await client.invalidateQueries();
      toast("已改为跟随默认加价");
    },
  });
  const failure = margins.error ?? models.error ?? reset.error;
  const editable = margins.data?.editable ?? false;
  const marginOf = (name: string) => values[name] ?? values[DEFAULT] ?? none;
  return (
    <Page
      title="加价倍率"
      lead="在模型价格上统一加价，用户的余额按加价后的金额扣除。供应商有单独设置时，不再叠加默认加价。请求走分组时，还要再乘以分组倍率。"
    >
      {failure ? <LoadError error={failure} /> : null}
      {margins.data && !editable ? <Notice tone="warn">加价写在代理的配置文件里，只能在那里修改。</Notice> : null}
      <Table
        rows={margins.data && models.data ? [DEFAULT, ...providers] : undefined}
        rowKey={(name) => name}
        empty=""
        columns={[
          {
            title: "供应商",
            cell: (name) => (
              <span className="inline-flex items-center gap-2 font-medium">
                {labelOf(name)}
                {name !== DEFAULT && !(name in values) ? <Badge>跟随默认</Badge> : null}
              </span>
            ),
          },
          { title: "加价", numeric: true, cell: (name) => `${percentText(marginOf(name))}%` },
          { title: "每次请求加收", numeric: true, cell: (name) => money(marginOf(name).fixed_amount) },
          {
            title: "原价 $1 的请求，用户支付",
            numeric: true,
            cell: (name) => money(1 + marginOf(name).percentage + marginOf(name).fixed_amount),
          },
          {
            title: "操作",
            numeric: true,
            cell: (name) => (
              <>
                <Button tone="quiet" disabled={!editable} onClick={() => setEditing(name)}>
                  编辑
                </Button>
                {name !== DEFAULT && name in values ? (
                  <Button tone="quiet" disabled={!editable || reset.isPending} onClick={() => reset.mutate(name)}>
                    跟随默认
                  </Button>
                ) : null}
              </>
            ),
          },
        ]}
      />
      {editing ? (
        <EditMargin
          name={editing}
          current={marginOf(editing)}
          onSave={(margin) => actions.saveMargins({ ...values, [editing]: margin })}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </Page>
  );
}

function EditMargin({
  name,
  current,
  onSave,
  onClose,
}: {
  name: string;
  current: Margin;
  onSave: (margin: Margin) => Promise<unknown>;
  onClose: () => void;
}) {
  const [percent, setPercent] = useState(percentText(current));
  const [fee, setFee] = useState(String(current.fixed_amount));
  return (
    <FormDialog
      title={name === DEFAULT ? "编辑默认加价" : `编辑“${name}”的加价`}
      submit="保存"
      done="加价已保存，对新请求立即生效"
      onSubmit={() =>
        onSave({ percentage: Number((Number(percent) / 100).toPrecision(10)), fixed_amount: Number(fee) })
      }
      onClose={onClose}
    >
      <TextField
        label="加价（%）"
        hint="填 50 表示用户支付原价的 1.5 倍，填 0 表示不加价。最高 1000。"
        type="number"
        min="0"
        max="1000"
        step="any"
        required
        value={percent}
        onChange={(event) => setPercent(event.target.value)}
      />
      <TextField
        label="每次请求加收（美元）"
        hint="每次成功的请求固定多收的金额，一般填 0。"
        type="number"
        min="0"
        step="any"
        required
        value={fee}
        onChange={(event) => setFee(event.target.value)}
      />
    </FormDialog>
  );
}
