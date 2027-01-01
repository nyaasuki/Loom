/** Making a user, and everything that can be changed about one. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useCallback, useState } from "react";
import { AmountDial } from "@/components/ui/amount";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { type Art, Danger, Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { halftone } from "@/dots/halftone.ts";
import { bigMark } from "@/dots/shapes.ts";
import { useAttempt } from "@/lib/attempt.ts";
import { actions, type Group, queries, type User } from "@/lib/data";
import { BUILT_IN_ADMIN, count, money } from "@/lib/format";
import { generatePassword, isStrongPassword } from "@/lib/password.ts";
import { Field, Notice, TextField } from "@/ui/basics";
import { CloseButton, CopyField, Dialog, FormDialog, SheetForm } from "@/ui/dialog";
import { Icon } from "@/ui/icon";
import { PasswordRules } from "../password-form";
import { asLimit, isIncomplete, limitText, type ModelAccess, ModelAccessField, RateLimitFields } from "../pickers";
import { nameOf, shortName } from "./top-up";

export const roles: Record<string, string> = {
  proxy_admin: "管理员",
  proxy_admin_viewer: "只读管理员",
  internal_user: "普通用户",
  internal_user_viewer: "只读用户",
};
const roleOptions = Object.entries(roles).map(([value, text]) => ({ value, text }));
const ADMIN = "proxy_admin";

/** LiteLLM's own names for these two choices. An empty list would leave the saved one unchanged. */
export const NO_MODELS = "no-default-models";
const ALL_MODELS = "all-proxy-models";

export const useNameArt = (name: string): Art =>
  useCallback((area) => (name ? halftone(name, area, 4.8, "blue") : bigMark("me", area)), [name]);

const tabs = [
  ["person", "资料"],
  ["balance", "余额"],
  ["groups", "分组"],
  ["limits", "限制"],
] as const;
type Tab = (typeof tabs)[number][0];

export function ManageUser({ user, onClose }: { user: User; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("person");
  const [password, setPassword] = useState<string | null>(null);
  const name = nameOf(user);
  const art = useNameArt(shortName(user));
  if (password !== null)
    return <PasswordHandover account={user.user_email ?? name} password={password} onClose={onClose} />;
  return (
    <Sheet
      title={`管理 ${shortName(user)}`}
      lead={`${user.user_email ?? user.user_id}，${user.available === null ? "不限额度" : `可用 ${money(user.available)}`}`}
      art={art}
      artHeight={92}
      onClose={onClose}
    >
      <Segmented label="管理内容" value={tab} options={tabs} onChange={setTab} className="mb-5" />
      {tab === "person" ? <Person user={user} onPassword={setPassword} /> : null}
      {tab === "balance" ? <Balance user={user} /> : null}
      {tab === "groups" ? <Groups user={user} /> : null}
      {tab === "limits" ? <Limits user={user} /> : null}
    </Sheet>
  );
}

function Person({ user, onPassword }: { user: User; onPassword: (password: string) => void }) {
  const builtIn = user.user_id === BUILT_IN_ADMIN;
  const client = useQueryClient();
  const toast = useToast();
  const [alias, setAlias] = useState(user.user_alias ?? "");
  const [role, setRole] = useState(user.user_role ?? "internal_user");
  const attempt = useAttempt(user.user_id, role);
  const promoted = role === ADMIN && user.user_role !== ADMIN;
  const demoted = role !== ADMIN && user.user_role === ADMIN;
  return (
    <SheetForm
      submit="保存"
      done="用户已保存"
      disabled={alias.trim() === (user.user_alias ?? "") && role === user.user_role}
      onSubmit={async () => {
        await actions.updateUser({
          user_id: user.user_id,
          user_alias: alias.trim(),
          ...(role === user.user_role ? {} : { user_role: role }),
        });
        if (promoted && user.available !== null)
          await actions.changeBalance(
            { user_id: user.user_id, kind: "unlimit", amount: "0", note: "改为管理员" },
            attempt,
          );
      }}
      after={
        builtIn ? null : (
          <>
            <Danger
              text="忘记密码，或怀疑密码泄露"
              action="重设密码"
              question="旧密码会立即失效。"
              confirm="重设"
              stay
              onConfirm={async () => {
                const password = generatePassword();
                await actions.updateUser({ user_id: user.user_id, password });
                onPassword(password);
              }}
            />
            <Danger
              text="不再使用这个账户"
              action="删除用户"
              question={`${count(user.key_count)} 个密钥会立即失效${user.available ? `，剩余 ${money(user.available)} 作废` : ""}。`}
              onConfirm={async () => {
                await actions.deleteUser(user.user_id);
                await client.invalidateQueries();
                toast("用户已删除");
              }}
            />
          </>
        )
      }
    >
      <TextField
        label="名称"
        placeholder="用户在右上角看到的名字"
        maxLength={60}
        value={alias}
        onChange={(event) => setAlias(event.target.value)}
      />
      <Field label="角色" hint={role === user.user_role ? undefined : "用户重新登录后，控制台才会按新角色显示。"}>
        {(id) => <Select id={id} disabled={builtIn} value={role} options={roleOptions} onChange={setRole} />}
      </Field>
      {promoted && user.available !== null ? (
        <Notice tone="warn">管理员默认不限额度，保存后这个用户的余额不再生效。</Notice>
      ) : null}
      {demoted && user.available === null ? (
        <Notice tone="warn">改为其他角色后仍然不限额度。需要限制时，再到“余额”里设置。</Notice>
      ) : null}
      <p className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" asChild>
          <Link to="/admin/keys" search={{ user: user.user_id }}>
            {count(user.key_count)} 个密钥
          </Link>
        </Button>
        <Button size="sm" variant="secondary" asChild>
          <Link to="/admin/logs" search={{ user: user.user_id }}>
            请求日志
          </Link>
        </Button>
        <Button size="sm" variant="secondary" asChild>
          <Link to="/admin/ledger" search={{ user: user.user_id }}>
            余额流水
          </Link>
        </Button>
      </p>
    </SheetForm>
  );
}

function Balance({ user }: { user: User }) {
  const client = useQueryClient();
  const toast = useToast();
  const everyone = useQuery(queries.overview()).data?.low_balance_threshold;
  const limited = user.available !== null;
  const [line, setLine] = useState(limitText(user.low_balance_threshold));
  const [taken, setTaken] = useState("");
  const [note, setNote] = useState("");
  const attempt = useAttempt(user.user_id, taken, note);
  const amount = Number(taken) || 0;
  const moved = line.trim() !== limitText(user.low_balance_threshold);
  const change = async (kind: string, done: string) => {
    await actions.changeBalance({ user_id: user.user_id, kind, amount: "0", note: note.trim() }, `${attempt}:${kind}`);
    await client.invalidateQueries();
    toast(done);
  };
  return (
    <SheetForm
      submit={amount > 0 ? `扣减 ${money(amount)}${moved ? "，并保存提醒线" : ""}` : "保存提醒线"}
      done={amount > 0 ? "已扣减" : "提醒线已保存"}
      disabled={!moved && !(amount > 0)}
      onSubmit={async () => {
        if (amount > 0)
          await actions.changeBalance(
            { user_id: user.user_id, kind: "deduct", amount: taken, note: note.trim() },
            attempt,
          );
        if (moved) await actions.saveUserThreshold(user.user_id, asLimit(line));
      }}
      after={<BalanceDangers limited={limited} onChange={change} />}
    >
      <TextField
        label="余额低于多少算不足"
        before="$"
        type="number"
        min="0"
        step="any"
        placeholder={everyone === undefined ? undefined : `${everyone}，跟随全站`}
        hint="不填就跟随全站的提醒线。"
        value={line}
        onChange={(event) => setLine(event.target.value)}
      />
      {limited ? (
        <TextField
          label="扣减余额"
          before="$"
          type="number"
          min="0.00000001"
          step="any"
          placeholder="不扣减就留空"
          hint={amount > 0 ? `扣减后余额 ${money((user.available ?? 0) - amount)}` : undefined}
          value={taken}
          onChange={(event) => setTaken(event.target.value)}
        />
      ) : null}
      <TextField
        label="备注，用户能看到"
        maxLength={500}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
    </SheetForm>
  );
}

/** The changes of a balance that need no amount, for a user or a team. */
export function BalanceDangers({
  limited,
  onChange,
}: {
  limited: boolean;
  onChange: (kind: string, done: string) => Promise<unknown>;
}) {
  return limited ? (
    <>
      <Danger
        text="余额不再限制使用"
        action="改为不限额度"
        question="可以无限使用，现有余额作废。"
        confirm="确认"
        onConfirm={() => onChange("unlimit", "已改为不限额度")}
      />
      <Danger
        text="收回全部剩余余额"
        action="清零"
        question="充值之前，请求都会被拒绝。"
        confirm="清零"
        onConfirm={() => onChange("clear", "余额已清零")}
      />
    </>
  ) : (
    <Danger
      text="现在不限额度"
      action="改为按余额限制"
      question="余额从 $0 开始，充值前请求会被拒绝。"
      confirm="确认"
      onConfirm={() => onChange("limit", "已改为按余额限制")}
    />
  );
}

const choicesFor = (group: Group) => [
  { value: "", text: `跟随，${group.selectable ? "允许" : "不允许"}` },
  { value: "yes", text: "单独允许" },
  { value: "no", text: "单独禁止" },
];

function Groups({ user }: { user: User }) {
  const [allowed, setAllowed] = useState<Readonly<Record<string, boolean>>>(user.groups);
  const { data, error } = useQuery(queries.groups());
  const choose = (id: string, choice: string) => {
    const { [id]: _, ...others } = allowed;
    setAllowed(choice ? { ...others, [id]: choice === "yes" } : others);
  };
  return (
    <SheetForm
      submit="保存"
      done="分组权限已保存"
      disabled={!data || data.items.length === 0}
      onSubmit={() => actions.setUserGroups(user.user_id, allowed)}
    >
      <p className="text-muted-foreground">
        {user.user_role === ADMIN
          ? "管理员可以用所有启用的分组，这里的设置不影响管理员。"
          : "禁止后，这个用户已经选了该分组的密钥也会立即跳过它。"}
      </p>
      {error ? <Notice tone="bad">{error.message}</Notice> : null}
      {data?.items.length === 0 ? <p>还没有分组，先到“分组”页面新建。</p> : null}
      <ul>
        {data?.items.map((group) => (
          <li key={group.id} className="flex min-h-[68px] items-center gap-3 border-t py-2">
            <Icon icon={group.icon} name={group.name} />
            <b className="min-w-0 flex-1 truncate font-semibold">{group.name}</b>
            <Select
              label={`${group.name} 的权限`}
              className="min-h-11 shrink-0"
              value={group.id in allowed ? (allowed[group.id] ? "yes" : "no") : ""}
              options={choicesFor(group)}
              onChange={(choice) => choose(group.id, choice)}
            />
          </li>
        ))}
      </ul>
    </SheetForm>
  );
}

function accessOf(user: User): ModelAccess {
  if (user.models.includes(NO_MODELS)) return { kind: "none", models: [] };
  if (user.models.length === 0 || user.models.includes(ALL_MODELS)) return { kind: "all", models: [] };
  return { kind: "some", models: user.models };
}

function Limits({ user }: { user: User }) {
  const [rpm, setRpm] = useState(limitText(user.rpm_limit));
  const [tpm, setTpm] = useState(limitText(user.tpm_limit));
  const [access, setAccess] = useState(() => accessOf(user));
  const models = { all: [ALL_MODELS], none: [NO_MODELS], some: [...access.models] }[access.kind];
  return (
    <SheetForm
      submit="保存"
      done="限制已保存"
      disabled={isIncomplete(access)}
      onSubmit={() =>
        actions.updateUser({ user_id: user.user_id, rpm_limit: asLimit(rpm), tpm_limit: asLimit(tpm), models })
      }
    >
      <RateLimitFields rpm={rpm} tpm={tpm} onRpm={setRpm} onTpm={setTpm} />
      <ModelAccessField value={access} all allowNone onChange={setAccess} />
      {access.kind === "none" ? (
        <Notice tone="warn">这个用户仍能登录控制台，但所有密钥都会立即无法调用模型。</Notice>
      ) : null}
    </SheetForm>
  );
}

function PasswordHandover({ account, password, onClose }: { account: string; password: string; onClose: () => void }) {
  const art: Art = useCallback((area) => bigMark("check", area), []);
  return (
    <Dialog title="把登录信息发给用户" art={art} onClose={onClose}>
      <div className="flex flex-col gap-4 pb-6">
        <p>密码只显示这一次。用户第一次登录时，要改成自己的密码。</p>
        <CopyField label="登录地址" value={`${window.location.origin}/loom/`} />
        <CopyField label="账号" value={account} />
        <CopyField label="初始密码" value={password} />
        <CloseButton tone="primary">完成</CloseButton>
      </div>
    </Dialog>
  );
}

export function CreateUser({ onClose }: { onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [alias, setAlias] = useState("");
  const [role, setRole] = useState("internal_user");
  const [amount, setAmount] = useState("");
  const [password, setPassword] = useState(generatePassword);
  const [userId, setUserId] = useState<string | null>(null);
  const [topUp] = useState(() => crypto.randomUUID());
  const [saved, setSaved] = useState(false);
  const isAdmin = role === ADMIN;
  const art = useNameArt(alias.trim() || (email.split("@")[0] ?? ""));
  if (saved) return <PasswordHandover account={email.trim()} password={password} onClose={onClose} />;

  // The user id is kept, so a retry after a failed step continues instead of creating a second user.
  const create = async () => {
    const id =
      userId ??
      (
        await actions.createUser({
          user_email: email.trim(),
          user_role: role,
          max_budget: isAdmin ? null : 0,
          ...(alias.trim() ? { user_alias: alias.trim() } : {}),
        })
      ).user_id;
    setUserId(id);
    await actions.updateUser({ user_id: id, password });
    if (!isAdmin && Number(amount) > 0)
      await actions.changeBalance({ user_id: id, kind: "topup", amount, note: "初始余额" }, topUp);
    setSaved(true);
  };
  return (
    <FormDialog
      title="新建用户"
      art={art}
      submit="新建用户"
      keepOpen
      disabled={!isStrongPassword(password)}
      onSubmit={create}
      onClose={onClose}
    >
      <TextField
        label="邮箱"
        type="email"
        required
        autoComplete="off"
        disabled={userId !== null}
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <TextField
        label="名称"
        placeholder="可以不填"
        autoComplete="off"
        maxLength={60}
        disabled={userId !== null}
        value={alias}
        onChange={(event) => setAlias(event.target.value)}
      />
      <Field label="角色">
        {(id) => (
          <Select
            id={id}
            disabled={userId !== null}
            value={role}
            options={roleOptions.filter(({ value }) => value === ADMIN || value === "internal_user").reverse()}
            onChange={setRole}
          />
        )}
      </Field>
      {isAdmin ? (
        <p className="text-muted-foreground">管理员默认不限额度，花费照常记录。</p>
      ) : (
        <div>
          <AmountDial label="初始余额" value={amount} onChange={setAmount} />
          <p className="text-muted-foreground mt-2 text-sm">不选就是 $0，充值之前不能调用模型。</p>
        </div>
      )}
      <TextField
        label="初始密码"
        required
        autoComplete="off"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <PasswordRules password={password} />
    </FormDialog>
  );
}

export function Threshold({ current, onClose }: { current: number; onClose: () => void }) {
  const [value, setValue] = useState(String(current));
  const art: Art = useCallback(
    (area) => halftone(`$${Number(value) || 0}`, area, 6, Number(value) > 0 ? "coral" : "soft"),
    [value],
  );
  return (
    <FormDialog
      title="全站提醒线"
      art={art}
      submit="保存"
      done="提醒线已保存"
      onSubmit={() => actions.saveThreshold(Number(value))}
      onClose={onClose}
    >
      <TextField
        label="余额低于多少算不足"
        before="$"
        hint="低于它的用户会看到红色的余额，也会出现在“余额不足”里。单独设过提醒线的用户不受影响。"
        type="number"
        min="0"
        step="any"
        required
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
    </FormDialog>
  );
}
