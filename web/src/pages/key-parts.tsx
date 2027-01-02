/** Keys as both consoles show them: made, changed, renamed and deleted. */
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, linkOptions } from "@tanstack/react-router";
import { type FormEvent, type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Joint } from "@/components/way";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { type Art, Danger } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { field } from "@/dots/field.ts";
import { Glyph } from "@/dots/glyph.tsx";
import { shapeOf } from "@/dots/patterns.ts";
import { bigMark } from "@/dots/shapes.ts";
import { cn } from "@/lib/cn.ts";
import { actions, type Key, type Request, type Scope, type Tag, teamOf } from "@/lib/data";
import { clock, money, when } from "@/lib/format";
import { automaticChoice, lanesOf, tagFor } from "@/lib/groups.ts";
import { currentSession } from "@/lib/session.ts";
import { Badge, Field, TextField } from "@/ui/basics";
import { CopyField, Dialog, FormDialog } from "@/ui/dialog";
import { Icon } from "@/ui/icon";
import { type KnownGroup } from "./group-parts";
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
  { value: "", text: "不过期" },
  { value: "7d", text: "7 天" },
  { value: "30d", text: "30 天" },
  { value: "90d", text: "90 天" },
  { value: "365d", text: "1 年" },
];
const KEEP = "keep";

export const nameOfKey = (item: Key) => item.key_alias ?? item.key_name ?? "未命名";
/** The same mark for a key wherever it is shown. */
export const markOf = (item: Key, name = nameOfKey(item)) => shapeOf(name + item.token);

/** Keys are kept under "keys", and a team's under "teams". */
export const refreshKeys = (client: QueryClient) =>
  client.invalidateQueries({ predicate: ({ queryKey: [first] }) => first === "keys" || first === "teams" });

/** Where a key's line is. Administrators see teams in their own console. */
export function lineLink(scope: Scope, token: string) {
  if (scope === "mine") return linkOptions({ to: "/keys/$token", params: { token } });
  if (scope === "all") return linkOptions({ to: "/admin/keys/$token", params: { token } });
  const params = { id: scope.slice(5), token };
  return currentSession()?.isAdmin
    ? linkOptions({ to: "/admin/teams/$id/keys/$token", params })
    : linkOptions({ to: "/teams/$id/keys/$token", params });
}

const useMark = (mark: string): Art => useCallback((area) => bigMark(mark, area, "ink"), [mark]);

export function CreateKey({
  forUser,
  team,
  onLine,
  onClose,
}: {
  forUser?: { initial: string };
  /** Set when the key spends this team's balance. */
  team?: string;
  /** Opens the new key's line. */
  onLine: (token: string) => void;
  onClose: () => void;
}) {
  const [userId, setUserId] = useState(forUser?.initial ?? "");
  const [name, setName] = useState("");
  const [cap, setCap] = useState("");
  const [lifetime, setLifetime] = useState("");
  const [access, setAccess] = useState<ModelAccess>({ kind: "all", models: [] });
  const [created, setCreated] = useState<{ key: string; token: string } | null>(null);
  const session = currentSession();
  const art = useMark(shapeOf(name + (created?.token ?? "")));

  if (created) {
    return (
      <Dialog title="密钥已创建" art={art} onClose={onClose}>
        <div className="flex flex-col gap-4 pb-6">
          <p>完整的密钥只显示这一次，请立即保存。</p>
          <CopyField label={name} value={created.key} />
          <CopyField label="接口地址（兼容 OpenAI）" value={`${window.location.origin}/v1`} />
          <Button
            size="lg"
            className="mt-3"
            onClick={() => {
              onClose();
              onLine(created.token);
            }}
          >
            设置线路
          </Button>
        </div>
      </Dialog>
    );
  }
  return (
    <FormDialog
      title="新建密钥"
      art={art}
      submit="新建密钥"
      keepOpen
      disabled={isIncomplete(access)}
      onClose={onClose}
      onSubmit={async () => {
        const wanted = {
          key_alias: name.trim(),
          models: access.kind === "some" ? [...access.models] : [],
          ...(cap ? { max_budget: Number(cap) } : {}),
          ...(lifetime ? { duration: lifetime } : {}),
        };
        const made = team
          ? await actions.createTeamKey(team, wanted)
          : await actions.createKey({
              ...wanted,
              groups: null,
              // LiteLLM leaves an administrator's new key without an owner unless it is named.
              ...(forUser ? { user_id: userId } : session?.isAdmin ? { user_id: session.userId } : {}),
            });
        setCreated({ key: made.key, token: made.token });
      }}
    >
      {forUser ? <UserPicker value={userId} hint="花费从该用户的余额扣除。" onChange={setUserId} /> : null}
      <NameField value={name} onChange={setName} />
      <CapField value={cap} team={team !== undefined} onChange={setCap} />
      <Field label="有效期">
        {(id) => <Select id={id} value={lifetime} options={lifetimes} onChange={setLifetime} />}
      </Field>
      <ModelAccessField value={access} all={forUser !== undefined} onChange={setAccess} />
      <p className="text-muted-foreground text-sm">建好以后，在线路页排主用和备用分组。</p>
    </FormDialog>
  );
}

const NameField = ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
  <TextField
    label="名称"
    placeholder="例如：我的笔记应用"
    maxLength={200}
    autoComplete="off"
    required
    value={value}
    onChange={(event) => onChange(event.target.value)}
  />
);

const CapField = ({ value, team, onChange }: { value: string; team: boolean; onChange: (value: string) => void }) => (
  <TextField
    label="花费上限"
    before="$"
    placeholder={team ? "留空则只受团队余额限制" : "留空则只受余额限制"}
    type="number"
    min="0.01"
    step="any"
    value={value}
    onChange={(event) => onChange(event.target.value)}
  />
);

/** The owner and rate limits are left out when people change their own keys or a team's. */
export function EditKey({ target, own: mine = false, onClose }: { target: Key; own?: boolean; onClose: () => void }) {
  const team = teamOf(target) !== null;
  const own = mine || team;
  const models = target.models ?? [];
  const toast = useToast();
  const client = useQueryClient();
  const [userId, setUserId] = useState(target.user_id ?? "");
  const [name, setName] = useState(target.key_alias ?? "");
  const [cap, setCap] = useState(limitText(target.max_budget));
  const [rpm, setRpm] = useState(limitText(target.rpm_limit));
  const [tpm, setTpm] = useState(limitText(target.tpm_limit));
  const [lifetime, setLifetime] = useState(KEEP);
  const [access, setAccess] = useState<ModelAccess>({ kind: models.length > 0 ? "some" : "all", models });
  const art = useMark(markOf(target, name));
  return (
    <FormDialog
      title="设置密钥"
      lead={target.key_name}
      art={art}
      submit="保存"
      done="密钥已保存"
      disabled={isIncomplete(access)}
      onClose={onClose}
      onSubmit={async () => {
        const change = {
          key_alias: name.trim(),
          models: access.kind === "some" ? [...access.models] : [],
          max_budget: asLimit(cap),
          ...(lifetime === KEEP ? {} : { duration: lifetime || "-1" }),
        };
        if (own) return actions.changeKey(target, change);
        return actions.updateKey({
          key: target.token,
          ...change,
          rpm_limit: asLimit(rpm),
          tpm_limit: asLimit(tpm),
          ...(userId && userId !== target.user_id ? { user_id: userId } : {}),
        });
      }}
      after={
        <Danger
          text="删除密钥"
          action="删除"
          question="立即失效，不可恢复。"
          onConfirm={async () => {
            await actions.deleteKey(target);
            await refreshKeys(client);
            toast("密钥已删除");
          }}
        />
      }
    >
      {own ? null : (
        <UserPicker
          value={userId}
          none={target.user_id ? undefined : "不绑定"}
          hint="花费从该用户的余额扣除。未绑定时不受余额限制。"
          onChange={setUserId}
        />
      )}
      <NameField value={name} onChange={setName} />
      <CapField value={cap} team={team} onChange={setCap} />
      <Field label="有效期">
        {(id) => (
          <Select
            id={id}
            value={lifetime}
            options={[
              { value: KEEP, text: target.expires ? `保持到 ${when(target.expires)}` : "保持不过期" },
              ...lifetimes
                .filter((option) => option.value || target.expires)
                .map(({ value, text }) => ({ value, text: value ? `从现在起 ${text}` : text })),
            ]}
            onChange={setLifetime}
          />
        )}
      </Field>
      {own ? null : <RateLimitFields rpm={rpm} tpm={tpm} onRpm={setRpm} onTpm={setTpm} />}
      <ModelAccessField value={access} all={!own} onChange={setAccess} />
    </FormDialog>
  );
}

export function KeyStatus({ item }: { item: Key }) {
  if (item.blocked) return <Badge tone="bad">已停用</Badge>;
  if (item.expires && Date.parse(item.expires) < Date.now()) return <Badge tone="warn">已过期</Badge>;
  return null;
}

/** As many groups as fit on a phone. */
const SHOWN = 4;

const choiceOf = (item: Key, groups: readonly KnownGroup[]) => item.metadata?.loom_groups ?? automaticChoice(groups);

/** The key's groups as a row of icons, one row for each order it has. Tags with the same order share a row. */
export function Ways({ item, groups, scope }: { item: Key; groups: readonly KnownGroup[] | undefined; scope: Scope }) {
  if (!groups) return null;
  const rows: { tags: string[]; ids: readonly string[] }[] = [];
  for (const { tag, ids } of lanesOf(choiceOf(item, groups), groups)) {
    const same = tag === null ? undefined : rows.find((row) => row.ids.join() === ids.join());
    if (same && tag) same.tags.push(tag);
    else rows.push({ tags: tag === null ? [] : [tag], ids });
  }
  const general = item.metadata?.loom_groups ? "默认" : rows.length > 1 ? "其他" : "自动";
  return rows.map(({ tags, ids }) => (
    <Link
      key={tags[0] ?? ""}
      {...lineLink(scope, item.token)}
      data-way={item.token}
      data-tags={JSON.stringify(tags)}
      className="hover:bg-accent flex min-h-[42px] min-w-0 items-center gap-3 rounded-[14px] px-2.5 transition-colors"
    >
      <span className="text-muted-foreground w-28 shrink-0 truncate text-[15px]" title={tags.join("、") || undefined}>
        {tags.length > 1 ? `${tags[0]} 等 ${tags.length} 类` : tags[0] ?? general}
      </span>
      <span className="inline-flex min-w-0 items-center overflow-hidden">
        {ids.slice(0, SHOWN).map((id, index) => {
          const group = groups.find((other) => other.id === id);
          return (
            <span
              key={id}
              className="inline-flex items-center"
              title={group ? `${group.name}${group.enabled === false ? "，已停用" : ""}` : "已不可用的分组"}
              data-group={id}
            >
              {index > 0 ? <Joint /> : null}
              <Icon
                icon={group?.icon ?? ""}
                name={group?.name ?? "?"}
                size="sm"
                className={cn("bg-card", (!group || group.enabled === false) && "opacity-40")}
              />
            </span>
          );
        })}
        {ids.length > SHOWN ? (
          <span className="text-muted-foreground ml-2 text-sm whitespace-nowrap">等 {ids.length} 个</span>
        ) : null}
        {ids.length === 0 ? <span className="text-destructive text-sm">没有分组</span> : null}
      </span>
      {ids.length === 1 ? (
        <span className="truncate">{groups.find((group) => group.id === ids[0])?.name ?? "已不可用的分组"}</span>
      ) : null}
    </Link>
  ));
}

/** Lights up the icons on a key's card in the order a request passed them. */
export function lightWay(
  request: Request,
  keys: readonly Key[] | undefined,
  groups: readonly KnownGroup[] | undefined,
  tags: readonly Tag[] | undefined,
) {
  const key = keys?.find((item) => item.token === request.key);
  if (!key || !groups || !tags || field.calm) return;
  const choice = choiceOf(key, groups);
  const tag = tagFor(request.model ?? "", choice, lanesOf(choice, groups), tags);
  const way = [...document.querySelectorAll<HTMLElement>(`[data-way="${CSS.escape(key.token)}"]`)].find((row) => {
    const own = JSON.parse(row.dataset.tags ?? "[]") as string[];
    return tag === null ? own.length === 0 : own.includes(tag);
  });
  if (!way) return;
  const stops = request.steps.flatMap((step) =>
    step.group ? [{ id: step.group, bad: step.result !== "answered" }] : [],
  );
  stops.forEach(({ id, bad }, index) => {
    const icon = way.querySelector(`[data-group="${CSS.escape(id)}"] [aria-hidden]:last-child`);
    icon?.animate(
      [
        {},
        {
          background: bad ? "var(--destructive)" : "var(--brand)",
          color: bad ? "var(--destructive-foreground)" : "var(--brand-foreground)",
          scale: bad ? "0.86" : "1.16",
          offset: 0.25,
        },
        {},
      ],
      { duration: 1100, delay: index * 420, easing: "ease-out" },
    );
  });
}

/** The name is a button. Pressing it turns it into a field, and the mark follows every letter. */
export function KeyName({ item, onMark }: { item: Key; onMark: (mark: string) => void }) {
  const client = useQueryClient();
  const saved = nameOfKey(item);
  const [name, setName] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const own = markOf(item);
  const editing = name !== null;
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);
  const rename = useMutation({
    mutationFn: (next: string) => actions.changeKey(item, { key_alias: next }),
    onSuccess: async (_, next) => {
      client.setQueriesData<{ keys: Key[]; total_count: number | null }>({ queryKey: ["keys"] }, (before) =>
        before && "keys" in before
          ? {
              ...before,
              keys: before.keys.map((key) => (key.token === item.token ? { ...key, key_alias: next } : key)),
            }
          : before,
      );
      onMark("check");
      setTimeout(() => onMark(markOf(item, next)), 1100);
      await refreshKeys(client);
    },
    onError: (error) => {
      setProblem(error.message);
      onMark("warn");
      setTimeout(() => onMark(own), 1600);
    },
  });
  const stop = () => {
    setName(null);
    onMark(own);
    requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
  };
  const save = (event?: FormEvent) => {
    event?.preventDefault();
    const next = name?.trim();
    if (!next) return;
    setName(null);
    if (next === saved) onMark(own);
    else rename.mutate(next);
  };
  if (!editing)
    return (
      <span className="min-w-0">
        <button
          ref={button}
          type="button"
          aria-label={`${saved}，修改名称`}
          className="group/name relative block max-w-full min-h-8 text-left"
          onClick={() => {
            setProblem(null);
            setName(saved);
          }}
        >
          <b className="block truncate text-lg font-semibold">{saved}</b>
          <span className="dotted absolute inset-x-0 -bottom-0.5 h-[5px] transition-[clip-path] duration-500 ease-out [clip-path:inset(0_100%_0_0)] group-hover/name:[clip-path:inset(0)]" />
        </button>
        {problem ? (
          <span role="alert" className="text-destructive block text-sm">
            {problem}
          </span>
        ) : (
          <span className="text-muted-foreground block truncate text-sm">{item.key_name}</span>
        )}
      </span>
    );
  return (
    <form
      className="flex min-w-0 items-center gap-2"
      onSubmit={save}
      onBlur={(event) => event.currentTarget.contains(event.relatedTarget) || save()}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key === "Escape") stop();
      }}
    >
      <Input
        ref={input}
        autoFocus
        aria-label="密钥名称"
        aria-invalid={!name.trim()}
        maxLength={200}
        autoComplete="off"
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          onMark(event.target.value.trim() ? markOf(item, event.target.value.trim()) : "warn");
        }}
      />
      <Button type="submit" size="icon" aria-label="保存名称" disabled={!name.trim()}>
        <Glyph mark="check" size={18} />
      </Button>
    </form>
  );
}

export const spentOf = (item: Key) => money(item.spend);
export const capOf = (item: Key) => (item.max_budget === null ? "没有单独的上限" : `上限 ${money(item.max_budget)}`);
export const expiryOf = (item: Key) => (item.expires ? `到 ${when(item.expires)}` : "不过期");

/** A key in a long list of everyone's keys. */
export function KeyRow({
  item,
  index,
  owner,
  groups,
  scope,
  onEdit,
  children,
}: {
  item: Key;
  index: number;
  /** Who pays for it or made it. */
  owner: ReactNode;
  groups: readonly KnownGroup[] | undefined;
  scope: Scope;
  onEdit: () => void;
  children?: ReactNode;
}) {
  const name = nameOfKey(item);
  return (
    <li
      aria-label={name}
      style={{ "--i": Math.min(index, 12) }}
      className="rise grid min-h-[84px] grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-x-5 gap-y-1 border-t py-3 lg:grid-cols-[32px_minmax(0,1.1fr)_minmax(0,1.5fr)_150px_auto]"
    >
      <Glyph mark={markOf(item)} size={30} />
      <div className="min-w-0 leading-snug">
        <b className="block truncate font-semibold">{name}</b>
        <span className="text-muted-foreground block truncate text-sm">
          {owner}，{item.key_name}
        </span>
        <KeyStatus item={item} />
      </div>
      <div className="min-w-0 max-lg:col-span-3 max-lg:row-start-2 max-lg:-ml-2.5">
        <Ways item={item} groups={groups} scope={scope} />
      </div>
      <div className="leading-snug max-lg:text-right">
        {spentOf(item)}
        <span className="text-muted-foreground block text-sm">
          {item.last_active ? `${clock(item.last_active)} 用过` : capOf(item)}
        </span>
      </div>
      <div className="flex items-center gap-2 max-lg:col-span-3 max-lg:row-start-3">
        {children}
        <Button size="sm" variant="secondary" asChild>
          <Link {...lineLink(scope, item.token)} aria-label={`${name}的线路`}>
            线路
          </Link>
        </Button>
        <Button size="sm" variant="secondary" aria-label={`设置${name}`} onClick={onEdit}>
          设置
        </Button>
      </div>
    </li>
  );
}
