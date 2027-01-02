import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { AmountDial } from "@/components/ui/amount";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { type Art, Danger } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { field, idle, type Scene } from "@/dots/field.ts";
import { Glyph } from "@/dots/glyph.tsx";
import { halftone } from "@/dots/halftone.ts";
import { clamp, type Dot } from "@/dots/pool.ts";
import { useScene, useSize } from "@/dots/use-field.ts";
import { cn } from "@/lib/cn.ts";
import { csv, download } from "@/lib/csv.ts";
import { actions, type Code, type CodeBatch, PAGE_SIZE, queries } from "@/lib/data";
import { count, dayOf, money, userLabel, when } from "@/lib/format.ts";
import { Badge, Field, Page, TextField } from "@/ui/basics";
import { CloseButton, Dialog, FormDialog } from "@/ui/dialog";
import { type Column, Loading, LoadError, PagedTable, Pages } from "@/ui/table";

const modes = [
  ["closed", "不开放"],
  ["code", "凭兑换码"],
  ["open", "所有人"],
] as const;

const modeText = {
  closed: "现在只有管理员能新建用户。",
  code: "有兑换码的人可以在登录页注册，码里的金额直接进余额。",
  open: "任何人都能在登录页注册，新用户的余额是 $0。同一地址每小时最多注册 20 个。",
};

const statuses: Record<Code["status"], string> = {
  unused: "未使用",
  used: "已使用",
  expired: "已过期",
  disabled: "已停用",
};

export function Codes() {
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [shown, setShown] = useState<CodeBatch | null>(null);
  const { data, error } = useQuery({ ...queries.codeBatches(page), placeholderData: keepPreviousData });
  const sum = (part: (batch: CodeBatch) => number) => data?.items.reduce((total, batch) => total + part(batch), 0) ?? 0;
  const free = sum((batch) => batch.unused);
  const title = !data
    ? "兑换码。"
    : data.total === 0
      ? "还没有兑换码。"
      : data.total > PAGE_SIZE
        ? `一共生成过 ${count(data.total)} 批兑换码。`
        : free > 0
          ? `还有 ${count(free)} 个兑换码没用，一共值 ${money(sum((batch) => batch.unused * batch.amount))}。`
          : "兑换码都用完了。";
  return (
    <Page
      title={title}
      lead={data?.total ? "一个点是一个码，用掉就熄灭。" : "生成一批，发给用户，兑换后金额直接进余额。"}
      actions={<Button onClick={() => setCreating(true)}>生成兑换码</Button>}
    >
      <Registration />
      {error ? <LoadError error={error} /> : null}
      {!data && !error ? <Loading /> : null}
      <ul>
        {data?.items.map((batch, index) => (
          <Batch key={batch.id} batch={batch} index={index} onOpen={() => setShown(batch)} />
        ))}
      </ul>
      <Pages page={page} total={data?.total ?? 0} onPage={setPage} />
      {creating ? <CreateCodes onClose={() => setCreating(false)} /> : null}
      {shown ? <BatchCodes batch={shown} onClose={() => setShown(null)} /> : null}
    </Page>
  );
}

function Registration() {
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
  const mode = save.isPending ? save.variables : data?.mode;
  return (
    <section
      data-on="panel"
      aria-label="自助注册"
      className="bg-secondary flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[24px] px-6 py-4"
    >
      <h2 className="font-semibold">谁可以自己注册</h2>
      {mode ? (
        <>
          <Segmented label="谁可以自己注册" value={mode} options={modes} onChange={(next) => save.mutate(next)} />
          <span className="text-muted-foreground min-w-0 flex-1 basis-64">{modeText[mode]}</span>
        </>
      ) : null}
      {error ?? save.error ? <LoadError error={(error ?? save.error)!} /> : null}
    </section>
  );
}

const TALLEST = 84;
/** The largest dots with which a whole batch fits into a row. */
function packing(width: number, total: number) {
  let gap = 11;
  while (gap > 4 && Math.ceil(total / Math.floor(width / gap)) * gap > TALLEST) gap -= 0.5;
  return { gap, across: Math.max(1, Math.floor(width / gap)) };
}

function CodeDots({ batch }: { batch: CodeBatch }) {
  const [ref, { w }] = useSize<HTMLDivElement>();
  const { codes, used, unused, id } = batch;
  const { gap, across } = packing(w || 300, codes);
  const scene = useMemo((): Scene | null => {
    if (w === 0) return null;
    return {
      dots: Array.from({ length: codes }, (_, n): Dot => {
        const state = n < used ? "used" : n < used + unused ? "free" : "off";
        return {
          x: ((n % across) + 0.5) * gap,
          y: (Math.floor(n / across) + 0.5) * gap,
          r: gap * (state === "free" ? 0.41 : state === "off" ? 0.26 : 0.14),
          c: state === "free" ? "blue" : "dim",
          s: n / codes,
        };
      }),
      soft: 0.5,
      tick: (pool, i, now, look) => {
        if (pool.tint[i] === "blue")
          look.r *= 1 + Math.sin(pool.toX[i]! * 0.03 + pool.toY[i]! * 0.05 - idle(now) * 0.002) * 0.1;
      },
    };
  }, [w, codes, used, unused, across, gap]);
  useScene(ref, scene, false, { ms: 700, spread: 300 });
  return (
    <div
      ref={ref}
      role="img"
      data-codes={id}
      aria-label={`共 ${count(codes)} 个，用了 ${count(used)} 个，还能用 ${count(unused)} 个`}
      className="min-w-0"
      style={{ height: Math.ceil(codes / across) * gap }}
    />
  );
}

function Batch({ batch, index, onOpen }: { batch: CodeBatch; index: number; onOpen: () => void }) {
  const name = batch.note || "没有备注";
  return (
    <li
      aria-label={name}
      style={{ "--i": Math.min(index, 12) }}
      className="rise grid min-h-[86px] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 border-t py-4 leading-snug lg:grid-cols-[minmax(0,1fr)_90px_minmax(0,1.6fr)_150px_auto]"
    >
      <div className="min-w-0">
        <b className={cn("block truncate font-semibold", !batch.note && "text-muted-foreground")}>{name}</b>
        <span className="text-muted-foreground block truncate text-sm">
          {dayOf(batch.created_at)}生成，{batch.expires_at ? `${dayOf(batch.expires_at)}过期` : "不过期"}
        </span>
      </div>
      <b className="text-[19px] font-semibold max-lg:text-right">{money(batch.amount)}</b>
      <div className="min-w-0 max-lg:col-span-2">
        <CodeDots batch={batch} />
      </div>
      <div>
        {batch.unused > 0 ? `剩 ${count(batch.unused)} 个` : "不能再用"}
        <span className="text-muted-foreground block text-sm">
          用了 {count(batch.used)} 个，共 {count(batch.codes)} 个
        </span>
      </div>
      <Button
        size="sm"
        variant="secondary"
        aria-label={`查看 ${name}`}
        className="max-lg:justify-self-end"
        onClick={onOpen}
      >
        查看
      </Button>
    </li>
  );
}

const lifetimes = [
  ["7", "7 天"],
  ["30", "30 天"],
  ["90", "90 天"],
  ["", "不过期"],
] as const;
const MOST = 1000;

/** What one code is worth, above a dot for each code. */
function useBatchArt(amount: number, number: number): Art {
  return useCallback(
    (area) => {
      const total = clamp(Math.floor(number), 0, MOST);
      const gap = total > 400 ? 5 : total > 150 ? 6.5 : 9;
      const across = Math.floor(area.w / gap);
      const top = { ...area, h: area.h * 0.58 };
      return [
        ...halftone(`$${amount.toLocaleString("en-US")}`, top, 4.6, amount > 0 ? "ink" : "dim"),
        ...Array.from(
          { length: total },
          (_, n): Dot => ({
            x: area.x + ((n % across) + 0.5) * gap,
            y: area.y + area.h * 0.66 + (Math.floor(n / across) + 0.5) * gap,
            r: gap * 0.38,
            c: "blue",
          }),
        ).filter((dot) => dot.y < area.y + area.h + 2),
      ];
    },
    [amount, number],
  );
}

function CreateCodes({ onClose }: { onClose: () => void }) {
  const [amount, setAmount] = useState("20");
  const [number, setNumber] = useState("10");
  const [days, setDays] = useState<(typeof lifetimes)[number][0]>("30");
  const [note, setNote] = useState("");
  const [made, setMade] = useState<readonly string[] | null>(null);
  const [value, total] = [Number(amount) || 0, Math.floor(Number(number)) || 0];
  const art = useBatchArt(value, total);
  if (made) return <MadeCodes codes={made} amount={value} note={note} onClose={onClose} />;
  const valid = value >= 0.01 && value <= 1_000_000 && total >= 1 && total <= MOST;
  return (
    <FormDialog
      title="生成兑换码"
      art={art}
      submit={valid ? `生成 ${count(total)} 个` : "先填写金额和数量"}
      keepOpen
      disabled={!valid}
      onClose={onClose}
      onSubmit={async () => {
        const expires = days ? new Date(Date.now() + Number(days) * 86_400_000).toISOString() : undefined;
        const batch = { amount, count: total, note: note.trim(), ...(expires ? { expires_at: expires } : {}) };
        setMade((await actions.createCodes(batch)).codes);
      }}
    >
      <AmountDial label="每个多少钱" value={amount} onChange={setAmount} />
      <TextField
        label="生成几个"
        type="number"
        min="1"
        max={MOST}
        step="1"
        nudge={10}
        required
        hint={valid ? `全部用掉，一共会增加 ${money(value * total)} 余额。` : `一次生成 1 到 ${count(MOST)} 个。`}
        value={number}
        onChange={(event) => setNumber(event.target.value)}
      />
      <Field label="有效期">
        {() => <Segmented label="有效期" value={days} options={lifetimes} onChange={setDays} />}
      </Field>
      <TextField
        label="备注，只有管理员能看到"
        placeholder="例如：一月活动"
        maxLength={500}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
    </FormDialog>
  );
}

function MadeCodes({
  codes,
  amount,
  note,
  onClose,
}: {
  codes: readonly string[];
  amount: number;
  note: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const art: Art = useCallback((area) => halftone(String(codes.length), area, 5, "blue"), [codes]);
  return (
    <Dialog
      title={`${count(codes.length)} 个兑换码生成好了`}
      art={art}
      onClose={() => {
        field.fly(document.querySelector("[data-codes]"));
        onClose();
      }}
    >
      <div className="flex flex-col gap-4 pb-6">
        <p>完整的兑换码只显示这一次，现在就复制或导出。</p>
        <textarea
          readOnly
          aria-label="兑换码"
          rows={Math.min(codes.length, 10)}
          className="bg-secondary w-full resize-none rounded-[18px] px-5 py-3.5 text-[15px] leading-7 tabular-nums outline-none focus-visible:shadow-[0_0_0_2px_var(--brand)]"
          value={codes.join("\n")}
        />
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(codes.join("\n"));
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            }}
          >
            <Glyph mark={copied ? "check" : "copy"} size={15} />
            {copied ? "已复制" : "复制全部"}
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              download(
                "兑换码.csv",
                csv([["兑换码", "面额（美元）", "备注"], ...codes.map((code) => [code, amount, note])]),
              )
            }
          >
            导出 CSV
          </Button>
        </div>
        <CloseButton tone="primary">我已经存好了</CloseButton>
      </div>
    </Dialog>
  );
}

const codeColumns: readonly Column<Code>[] = [
  { title: "尾号", cell: (code) => <b className="font-semibold tabular-nums">{code.hint}</b> },
  {
    title: "状态",
    cell: (code) => <Badge tone={code.status === "unused" ? "good" : undefined}>{statuses[code.status]}</Badge>,
  },
  { title: "使用者", cell: (code) => code.used_by_email ?? userLabel(code.used_by) ?? "" },
  { title: "使用时间", cell: (code) => (code.used_at ? when(code.used_at) : "") },
];

const filters = [
  { value: "all", text: "全部状态" },
  ...Object.entries(statuses).map(([value, text]) => ({ value, text })),
];

function BatchCodes({ batch, onClose }: { batch: CodeBatch; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("all");
  const client = useQueryClient();
  const toast = useToast();
  const disable = useMutation({
    mutationFn: (code: Code) => actions.disableCodes({ batch_id: batch.id, code_id: code.id }),
    onSuccess: () => client.invalidateQueries(),
  });
  const art: Art = useCallback((area) => halftone(money(batch.amount), area, 5, "blue"), [batch.amount]);
  return (
    <Dialog
      title={batch.note || "没有备注的兑换码"}
      lead={`每个 ${money(batch.amount)}，用了 ${count(batch.used)} 个，共 ${count(batch.codes)} 个`}
      art={art}
      artHeight={80}
      wide
      onClose={onClose}
    >
      <Select
        label="状态"
        className="mb-3 min-h-11"
        value={status}
        options={filters}
        onChange={(next) => {
          setStatus(next);
          setPage(1);
        }}
      />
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
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={`停用 ${code.hint}`}
                  disabled={disable.isPending}
                  onClick={() => disable.mutate(code)}
                >
                  停用
                </Button>
              ) : null,
          },
        ]}
      />
      {batch.unused > 0 ? (
        <Danger
          text={`还有 ${count(batch.unused)} 个没用过`}
          action="停用这一批"
          question="没用过的码会立即失效，不能恢复。"
          confirm="停用"
          onConfirm={async () => {
            await actions.disableCodes({ batch_id: batch.id });
            await client.invalidateQueries();
            toast("兑换码已停用");
          }}
        />
      ) : null}
    </Dialog>
  );
}
