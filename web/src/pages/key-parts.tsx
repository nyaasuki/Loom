/** Key creation and removal shared by both consoles. */
import { useState } from "react";
import { actions, type GroupChoice, type Key } from "@/lib/data";
import { money, when } from "@/lib/format";
import { Badge, Button, Field, Select, TextField } from "@/ui/basics";
import { CopyField, Dialog, FormDialog } from "@/ui/dialog";
import type { Column } from "@/ui/table";
import { currentSession } from "@/lib/session.ts";
import { GroupChoiceField, isEmptyChoice } from "./group-parts";
import { KeyRoute } from "./route-parts";
import {
  asLimit,
  isIncomplete,
  limitText,
  type ModelAccess,
  ModelAccessField,
  RateLimitFields,
  UserPicker,
} from "./pickers";

const lifetimes = [
  ["", "永不过期"],
  ["30d", "30 天"],
  ["90d", "90 天"],
  ["365d", "1 年"],
] as const;

export function CreateKey({ forUser, onClose }: { forUser?: { initial: string }; onClose: () => void }) {
  const [userId, setUserId] = useState(forUser?.initial ?? "");
  const [name, setName] = useState("");
  const [cap, setCap] = useState("");
  const [lifetime, setLifetime] = useState("");
  const [access, setAccess] = useState<ModelAccess>({ kind: "all", models: [] });
  const [groups, setGroups] = useState<GroupChoice | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const session = currentSession();

  if (created) {
    return (
      <Dialog title="密钥已创建" onClose={onClose}>
        <div className="flex flex-col gap-4">
          <p>密钥只显示这一次，请现在复制并保存。</p>
          <CopyField label="密钥" value={created} />
          <CopyField label="接口地址（兼容 OpenAI）" value={`${window.location.origin}/v1`} />
          <Button tone="primary" className="self-end" onClick={onClose}>
            我已保存
          </Button>
        </div>
      </Dialog>
    );
  }
  return (
    <FormDialog
      title="创建密钥"
      submit="创建密钥"
      keepOpen
      disabled={isIncomplete(access) || isEmptyChoice(groups)}
      onClose={onClose}
      onSubmit={async () => {
        const { key } = await actions.createKey({
          key_alias: name.trim(),
          models: access.kind === "some" ? [...access.models] : [],
          groups,
          ...(cap ? { max_budget: Number(cap) } : {}),
          ...(lifetime ? { duration: lifetime } : {}),
          // LiteLLM leaves an administrator's new key without an owner unless it is named.
          ...(forUser ? { user_id: userId } : session?.isAdmin ? { user_id: session.userId } : {}),
        });
        setCreated(key);
      }}
    >
      {forUser ? <UserPicker value={userId} hint="花费从这个用户的余额扣除。" onChange={setUserId} /> : null}
      <TextField
        label="名称"
        placeholder="例如：我的笔记应用"
        required
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label="花费上限（美元）"
          hint="留空则只受余额限制。"
          type="number"
          min="0.01"
          step="any"
          value={cap}
          onChange={(event) => setCap(event.target.value)}
        />
        <Field label="有效期">
          {(id) => (
            <Select id={id} value={lifetime} onChange={(event) => setLifetime(event.target.value)}>
              {lifetimes.map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <GroupChoiceField value={groups} all={forUser !== undefined} onChange={setGroups} />
      <ModelAccessField value={access} all={forUser !== undefined} onChange={setAccess} />
    </FormDialog>
  );
}

/** The owner and rate limits are left out when users edit their own keys. */
export function EditKey({ target, own = false, onClose }: { target: Key; own?: boolean; onClose: () => void }) {
  const models = target.models ?? [];
  const [userId, setUserId] = useState(target.user_id ?? "");
  const [name, setName] = useState(target.key_alias ?? "");
  const [cap, setCap] = useState(limitText(target.max_budget));
  const [rpm, setRpm] = useState(limitText(target.rpm_limit));
  const [tpm, setTpm] = useState(limitText(target.tpm_limit));
  const [lifetime, setLifetime] = useState("keep");
  const [access, setAccess] = useState<ModelAccess>({ kind: models.length > 0 ? "some" : "all", models });
  const before = target.metadata?.loom_groups ?? null;
  const [groups, setGroups] = useState<GroupChoice | null>(before);
  return (
    <FormDialog
      title={`编辑密钥“${target.key_alias ?? target.key_name ?? "未命名"}”`}
      submit="保存"
      done="密钥已保存"
      disabled={isIncomplete(access) || (isEmptyChoice(groups) && !isEmptyChoice(before))}
      onClose={onClose}
      onSubmit={async () => {
        const change = {
          key_alias: name.trim(),
          models: access.kind === "some" ? [...access.models] : [],
          max_budget: asLimit(cap),
          ...(lifetime === "keep" ? {} : { duration: lifetime || "-1" }),
        };
        if (own) return actions.updateOwnKey(target.token, { ...change, groups });
        if (groups !== before) await actions.setKeyGroups(target.token, groups);
        return actions.updateKey({
          key: target.token,
          ...change,
          rpm_limit: asLimit(rpm),
          tpm_limit: asLimit(tpm),
          ...(userId && userId !== target.user_id ? { user_id: userId } : {}),
        });
      }}
    >
      {own ? null : (
        <UserPicker
          value={userId}
          none={target.user_id ? undefined : "不绑定"}
          hint="花费从这个用户的余额扣除。没有绑定用户的密钥不受余额限制。"
          onChange={setUserId}
        />
      )}
      <TextField label="名称" required value={name} onChange={(event) => setName(event.target.value)} />
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label="花费上限（美元）"
          hint="留空则只受余额限制。"
          type="number"
          min="0"
          step="any"
          value={cap}
          onChange={(event) => setCap(event.target.value)}
        />
        <Field label="有效期" hint={target.expires ? `现在是 ${when(target.expires)}` : "现在永不过期"}>
          {(id) => (
            <Select id={id} value={lifetime} onChange={(event) => setLifetime(event.target.value)}>
              <option value="keep">不修改</option>
              {lifetimes.map(([value, text]) => (
                <option key={value} value={value}>
                  {value ? `从现在起 ${text}` : text}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      {own ? null : <RateLimitFields rpm={rpm} tpm={tpm} onRpm={setRpm} onTpm={setTpm} />}
      <GroupChoiceField value={groups} all={!own} onChange={setGroups} />
      <ModelAccessField value={access} all={!own} onChange={setAccess} />
    </FormDialog>
  );
}

export function DeleteKey({ target, onClose }: { target: Key; onClose: () => void }) {
  return (
    <FormDialog
      title={`删除密钥“${target.key_alias ?? target.key_name ?? "未命名"}”`}
      submit="删除密钥"
      done="密钥已删除"
      danger
      onSubmit={() => actions.deleteKey(target.token)}
      onClose={onClose}
    >
      <p>使用这个密钥的应用会立即无法访问，删除后不能恢复。</p>
    </FormDialog>
  );
}

export function KeyStatus({ item }: { item: Key }) {
  if (item.blocked) return <Badge tone="bad">已停用</Badge>;
  if (item.expires && Date.parse(item.expires) < Date.now()) return <Badge tone="warn">已过期</Badge>;
  return <Badge tone="good">可用</Badge>;
}

export const keyName: Column<Key> = {
  title: "名称",
  cell: (item) => (
    <div>
      <div>{item.key_alias ?? "未命名"}</div>
      <div className="text-muted text-[13px]">{item.key_name}</div>
    </div>
  ),
};

/** all is for administrators, who see every group. */
export const keyDetails = (all: boolean): readonly Column<Key>[] => [
  { title: "状态", cell: (item) => <KeyStatus item={item} /> },
  {
    title: "调用分组",
    cell: (item) => <KeyRoute item={item} all={all} />,
  },
  {
    title: "可用模型",
    cell: (item) => {
      const models = item.models ?? [];
      return models.length > 0 ? <span title={models.join("\n")}>{models.length} 个模型</span> : "全部";
    },
  },
  {
    title: "已用与上限",
    numeric: true,
    cell: (item) => (item.max_budget === null ? money(item.spend) : `${money(item.spend)} / ${money(item.max_budget)}`),
  },
  { title: "最近使用", cell: (item) => <span className="whitespace-nowrap">{when(item.last_active)}</span> },
  { title: "过期时间", cell: (item) => (item.expires ? when(item.expires) : "永不过期") },
];
