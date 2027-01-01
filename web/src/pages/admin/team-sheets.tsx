/** Making a team, and everything administrators can change about one. */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AmountDial } from "@/components/ui/amount";
import { Segmented } from "@/components/ui/segmented";
import { Danger, Sheet } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { field } from "@/dots/field.ts";
import { useAttempt } from "@/lib/attempt.ts";
import { actions, type Team } from "@/lib/data";
import { count, money } from "@/lib/format";
import { TextField } from "@/ui/basics";
import { FormDialog, SheetForm } from "@/ui/dialog";
import { asLimit, isIncomplete, limitText, type ModelAccess, ModelAccessField, RateLimitFields } from "../pickers";
import { useAmountArt } from "./top-up";
import { BalanceDangers, useNameArt } from "./user-sheets";

const TeamName = ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
  <TextField
    label="名称"
    placeholder="例如：客服组"
    maxLength={100}
    autoComplete="off"
    required
    value={value}
    onChange={(event) => onChange(event.target.value)}
  />
);

const NoteField = ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
  <TextField
    label="备注，成员能看到"
    maxLength={500}
    value={value}
    onChange={(event) => onChange(event.target.value)}
  />
);

/** What a team may call and how fast, for a new team and an old one. */
function useTeamForm(team?: Team) {
  const models = team?.models ?? [];
  const [name, setName] = useState(team?.name ?? "");
  const [access, setAccess] = useState<ModelAccess>({ kind: models.length > 0 ? "some" : "all", models });
  const [rpm, setRpm] = useState(limitText(team?.rpm_limit ?? null));
  const [tpm, setTpm] = useState(limitText(team?.tpm_limit ?? null));
  return {
    name,
    incomplete: isIncomplete(access) || !name.trim(),
    values: {
      name: name.trim(),
      models: access.kind === "some" ? access.models : [],
      rpm_limit: asLimit(rpm),
      tpm_limit: asLimit(tpm),
    },
    fields: (
      <>
        <TeamName value={name} onChange={setName} />
        <ModelAccessField value={access} all onChange={setAccess} />
        <RateLimitFields rpm={rpm} tpm={tpm} onRpm={setRpm} onTpm={setTpm} />
      </>
    ),
  };
}

export function CreateTeam({ onMade, onClose }: { onMade: (id: string) => void; onClose: () => void }) {
  const form = useTeamForm();
  const art = useNameArt(form.name);
  return (
    <FormDialog
      title="新建团队"
      art={art}
      submit="新建团队"
      done="团队已建好，接着加成员"
      disabled={form.incomplete}
      onClose={onClose}
      onSubmit={async () => onMade((await actions.createTeam(form.values)).id)}
    >
      {form.fields}
      <p className="text-muted-foreground text-sm">新团队的余额是 $0，充值后密钥才能用。</p>
    </FormDialog>
  );
}

const tabs = [
  ["team", "资料"],
  ["balance", "余额"],
] as const;

export function ManageTeam({ team, onDeleted, onClose }: { team: Team; onDeleted?: () => void; onClose: () => void }) {
  const [tab, setTab] = useState<(typeof tabs)[number][0]>("team");
  const art = useNameArt(team.name);
  return (
    <Sheet
      title={`管理 ${team.name}`}
      lead={team.available === null ? "不限额度" : `可用 ${money(team.available)}`}
      art={art}
      artHeight={92}
      onClose={onClose}
    >
      <Segmented label="管理内容" value={tab} options={tabs} onChange={setTab} className="mb-5" />
      {tab === "team" ? <Settings team={team} onDeleted={onDeleted} /> : <Balance team={team} />}
    </Sheet>
  );
}

function Settings({ team, onDeleted }: { team: Team; onDeleted?: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const form = useTeamForm(team);
  const [open, setOpen] = useState(!team.blocked);
  return (
    <SheetForm
      submit="保存"
      done="团队已保存"
      disabled={form.incomplete}
      onSubmit={() => actions.updateTeam(team.id, { ...form.values, blocked: !open })}
      after={
        <Danger
          text="不再需要这个团队"
          action="删除团队"
          question={`${count(team.key_count)} 个密钥会立即失效${team.available ? `，剩余 ${money(team.available)} 作废` : ""}。`}
          onConfirm={async () => {
            await actions.deleteTeam(team.id);
            onDeleted?.();
            await client.invalidateQueries({ queryKey: ["teams"] });
            toast("团队已删除");
          }}
        />
      }
    >
      {form.fields}
      <label className="flex min-h-11 items-center justify-between gap-4">
        <span>
          启用团队
          <span className="text-muted-foreground block text-sm">关掉后，团队的密钥都不能用。</span>
        </span>
        <Switch checked={open} onCheckedChange={setOpen} />
      </label>
    </SheetForm>
  );
}

function Balance({ team }: { team: Team }) {
  const client = useQueryClient();
  const toast = useToast();
  const limited = team.available !== null;
  const [taken, setTaken] = useState("");
  const [note, setNote] = useState("");
  const attempt = useAttempt(team.id, taken, note);
  const amount = Number(taken) || 0;
  return (
    <SheetForm
      submit={amount > 0 ? `扣减 ${money(amount)}` : "先填写扣减金额"}
      done="已扣减"
      disabled={!(amount > 0)}
      onSubmit={() => actions.changeTeamBalance(team.id, { kind: "deduct", amount: taken, note: note.trim() }, attempt)}
      after={
        <BalanceDangers
          limited={limited}
          onChange={async (kind, done) => {
            await actions.changeTeamBalance(team.id, { kind, amount: "0", note: note.trim() }, `${attempt}:${kind}`);
            await client.invalidateQueries();
            toast(done);
          }}
        />
      }
    >
      {limited ? (
        <TextField
          label="扣减余额"
          before="$"
          type="number"
          min="0.00000001"
          step="any"
          placeholder="要收回多少"
          hint={amount > 0 ? `扣减后余额 ${money((team.available ?? 0) - amount)}` : undefined}
          value={taken}
          onChange={(event) => setTaken(event.target.value)}
        />
      ) : null}
      <NoteField value={note} onChange={setNote} />
    </SheetForm>
  );
}

export function TeamTopUp({ team, onClose }: { team: Team; onClose: () => void }) {
  const [amount, setAmount] = useState("100");
  const [note, setNote] = useState("");
  const attempt = useAttempt(amount, note);
  const art = useAmountArt(amount);
  const value = Number(amount) || 0;
  const valid = value > 0 && value <= 1_000_000;
  return (
    <FormDialog
      title={`给 ${team.name} 充值`}
      lead={team.available === null ? "现在不限额度，充值后改为按余额限制。" : `现在可用 ${money(team.available)}`}
      art={art}
      submit={valid ? `充值 ${money(value)}，余额变成 ${money((team.available ?? 0) + value)}` : "先填写充值金额"}
      done="已充值"
      disabled={!valid}
      onClose={onClose}
      onSubmit={async () => {
        await actions.changeTeamBalance(team.id, { kind: "topup", amount, note: note.trim() }, `${attempt}:${team.id}`);
        field.fly(
          document.querySelector(`[data-balance="${CSS.escape(team.id)}"]`) ??
            document.querySelector("[data-slot=stage]"),
        );
      }}
    >
      <AmountDial value={amount} onChange={setAmount} />
      <NoteField value={note} onChange={setNote} />
    </FormDialog>
  );
}
