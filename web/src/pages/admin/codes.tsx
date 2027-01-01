import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { csv, download } from "@/lib/csv.ts";
import { actions, type Code, type CodeBatch, queries } from "@/lib/data";
import { count, money, userLabel, when } from "@/lib/format.ts";
import { Badge, Button, Field, Page, Section, Segmented, Select, TextField } from "@/ui/basics";
import { Dialog, FormDialog } from "@/ui/dialog";
import { type Column, LoadError, PagedTable } from "@/ui/table";
import { useToast } from "@/ui/toast";

const modes = [
  ["closed", "关闭"],
  ["code", "凭兑换码"],
  ["open", "开放"],
] as const;

const modeText = {
  closed: "只有管理员能新建用户。",
  code: "有兑换码的人可以在登录页注册，兑换码的金额直接进入余额。",
  open: "任何人都可以在登录页注册，初始余额为 0。邮箱不会验证，同一地址每小时最多注册 20 个。",
};

const statuses: Record<Code["status"], string> = {
  unused: "未使用",
  used: "已使用",
  expired: "已过期",
  disabled: "已停用",
};

type Open = { kind: "create" } | { kind: "codes" | "disable"; batch: CodeBatch } | null;

export function Codes() {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  return (
    <Page
      title="注册与兑换码"
      lead="每个兑换码只能用一次，用户兑换后金额直接进入余额。"
      actions={
        <Button tone="primary" onClick={() => setOpen({ kind: "create" })}>
          生成兑换码
        </Button>
      }
    >
      <RegistrationMode />
      <Section title="兑换码批次">
        <PagedTable
          query={queries.codeBatches(page)}
          page={page}
          onPage={setPage}
          rows={(data) => data.items}
          total={(data) => data.total}
          rowKey={(batch) => batch.id}
          empty="还没有兑换码。"
          columns={[
            { title: "生成时间", cell: (batch) => when(batch.created_at) },
            { title: "备注", cell: (batch) => batch.note || <span className="text-muted">无</span> },
            { title: "面额", numeric: true, cell: (batch) => money(batch.amount) },
            { title: "已用", numeric: true, cell: (batch) => `${count(batch.used)} / ${count(batch.codes)}` },
            { title: "可用", numeric: true, cell: (batch) => count(batch.unused) },
            { title: "有效期至", cell: (batch) => (batch.expires_at ? when(batch.expires_at) : "永久有效") },
            {
              title: "操作",
              numeric: true,
              cell: (batch) => (
                <>
                  <Button tone="quiet" onClick={() => setOpen({ kind: "codes", batch })}>
                    查看
                  </Button>
                  {batch.unused > 0 ? (
                    <Button tone="quiet" onClick={() => setOpen({ kind: "disable", batch })}>
                      停用
                    </Button>
                  ) : null}
                </>
              ),
            },
          ]}
        />
      </Section>
      {open?.kind === "create" ? <CreateCodes onClose={close} /> : null}
      {open?.kind === "codes" ? <BatchCodes batch={open.batch} onClose={close} /> : null}
      {open?.kind === "disable" ? (
        <FormDialog
          title="停用这批兑换码"
          submit="停用"
          done="兑换码已停用"
          danger
          onSubmit={() => actions.disableCodes({ batch_id: open.batch.id })}
          onClose={close}
        >
          <p>还没用过的 {count(open.batch.unused)} 个兑换码会立即失效，不能恢复。已经兑换的余额不受影响。</p>
        </FormDialog>
      ) : null}
    </Page>
  );
}

function RegistrationMode() {
  const client = useQueryClient();
  const toast = useToast();
  const { data, error } = useQuery(queries.registration());
  const save = useMutation({
    mutationFn: actions.saveRegistration,
    onSuccess: async () => {
      await client.invalidateQueries();
      toast("注册方式已保存");
    },
  });
  return (
    <Section title="自助注册">
      {data ? (
        <div className="flex flex-wrap items-center gap-3">
          <Segmented label="自助注册" value={data.mode} options={modes} onChange={(mode) => save.mutate(mode)} />
          <span className="text-muted">{modeText[data.mode]}</span>
        </div>
      ) : null}
      {error ?? save.error ? <LoadError error={(error ?? save.error)!} /> : null}
    </Section>
  );
}

function CreateCodes({ onClose }: { onClose: () => void }) {
  const [amount, setAmount] = useState("");
  const [number, setNumber] = useState("10");
  const [expires, setExpires] = useState("");
  const [note, setNote] = useState("");
  const [made, setMade] = useState<readonly string[] | null>(null);
  const [copied, setCopied] = useState(false);
  if (made) {
    return (
      <Dialog title={`已生成 ${count(made.length)} 个兑换码`} onClose={onClose}>
        <div className="flex flex-col gap-4">
          <p>完整的兑换码只显示这一次，请现在复制或导出。</p>
          <textarea
            readOnly
            aria-label="兑换码"
            rows={Math.min(made.length, 10)}
            className="border-line bg-panel rounded-md border px-3 py-2 font-mono text-[13px]"
            value={made.join("\n")}
          />
          <div className="flex justify-end gap-2">
            <Button
              onClick={async () => {
                await navigator.clipboard.writeText(made.join("\n"));
                setCopied(true);
              }}
            >
              {copied ? "已复制" : "全部复制"}
            </Button>
            <Button
              onClick={() =>
                download(
                  "兑换码.csv",
                  csv([["兑换码", "面额（美元）", "备注"], ...made.map((code) => [code, Number(amount), note])]),
                )
              }
            >
              导出 CSV
            </Button>
            <Button tone="primary" onClick={onClose}>
              我已保存
            </Button>
          </div>
        </div>
      </Dialog>
    );
  }
  return (
    <FormDialog
      title="生成兑换码"
      submit="生成"
      keepOpen
      onClose={onClose}
      onSubmit={async () =>
        setMade(
          (
            await actions.createCodes({
              amount,
              count: Number(number),
              note,
              ...(expires ? { expires_at: new Date(`${expires}T23:59:59`).toISOString() } : {}),
            })
          ).codes,
        )
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label="面额（美元）"
          type="number"
          min="0.01"
          step="any"
          required
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        <TextField
          label="数量"
          hint="一次最多 1000 个。"
          type="number"
          min="1"
          max="1000"
          step="1"
          required
          value={number}
          onChange={(event) => setNumber(event.target.value)}
        />
      </div>
      <TextField
        label="有效期至（可选）"
        hint="包含当天。留空则永久有效。"
        type="date"
        value={expires}
        onChange={(event) => setExpires(event.target.value)}
      />
      <TextField
        label="备注（可选）"
        hint="只有管理员能看到。"
        maxLength={500}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
    </FormDialog>
  );
}

const codeColumns: readonly Column<Code>[] = [
  { title: "尾号", cell: (code) => <code>{code.hint}</code> },
  {
    title: "状态",
    cell: (code) => <Badge tone={code.status === "unused" ? "good" : undefined}>{statuses[code.status]}</Badge>,
  },
  { title: "使用者", cell: (code) => code.used_by_email ?? userLabel(code.used_by) ?? "" },
  { title: "使用时间", cell: (code) => (code.used_at ? when(code.used_at) : "") },
];

function BatchCodes({ batch, onClose }: { batch: CodeBatch; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("all");
  const client = useQueryClient();
  const disable = useMutation({
    mutationFn: (code: Code) => actions.disableCodes({ batch_id: batch.id, code_id: code.id }),
    onSuccess: () => client.invalidateQueries(),
  });
  return (
    <Dialog title={`${money(batch.amount)} 兑换码`} wide onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Field label="状态">
          {(id) => (
            <Select
              id={id}
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">全部</option>
              {Object.entries(statuses).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {disable.error ? <LoadError error={disable.error} /> : null}
        <PagedTable
          query={queries.codes(batch.id, status, page)}
          page={page}
          onPage={setPage}
          rows={(data) => data.items}
          total={(data) => data.total}
          rowKey={(code) => code.id}
          empty="没有符合条件的兑换码。"
          columns={[
            ...codeColumns,
            {
              title: "操作",
              numeric: true,
              cell: (code) =>
                code.status === "unused" ? (
                  <Button tone="quiet" busy={disable.isPending} onClick={() => disable.mutate(code)}>
                    停用
                  </Button>
                ) : null,
            },
          ]}
        />
        <Button className="self-end" onClick={onClose}>
          关闭
        </Button>
      </div>
    </Dialog>
  );
}
