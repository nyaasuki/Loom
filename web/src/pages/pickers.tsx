import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { queries, type User } from "@/lib/data";
import { userLabel } from "@/lib/format";
import { Field, Input, Segmented, Select, TextField } from "@/ui/basics";

const nameOf = (user: User | undefined, id: string) => user?.user_email ?? user?.user_alias ?? userLabel(id);

export function UserPicker({
  value,
  label = "所属用户",
  hint,
  none,
  onChange,
}: {
  value: string;
  label?: string;
  hint?: string;
  /** Text of the empty choice. Without it a user must be chosen. */
  none?: string;
  onChange: (userId: string) => void;
}) {
  const [search, setSearch] = useState("");
  const needle = useDeferredValue(search.trim());
  const users = useQuery(queries.users({ page: 1, search: needle, show: "all" })).data?.items ?? [];
  const chosen = useQuery({ ...queries.users({ page: 1, search: value, show: "all" }), enabled: value !== "" }).data;
  const current = chosen?.items.find((user) => user.user_id === value);
  const listed = users.some((user) => user.user_id === value);
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        <>
          <Input
            type="search"
            aria-label="搜索用户"
            placeholder="搜索邮箱或名称"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <Select id={id} required={!none} value={value} onChange={(event) => onChange(event.target.value)}>
            <option value="">{none ?? "选择用户"}</option>
            {value && !listed ? <option value={value}>{nameOf(current, value)}</option> : null}
            {users.map((user) => (
              <option key={user.user_id} value={user.user_id}>
                {nameOf(user, user.user_id)}
              </option>
            ))}
          </Select>
        </>
      )}
    </Field>
  );
}

export type ModelAccess = { kind: "all" | "some" | "none"; models: readonly string[] };

const kinds = [
  ["all", "全部模型"],
  ["some", "指定模型"],
] as const;
const kindsWithNone = [...kinds, ["none", "禁止调用"]] as const;

/** Users can only name models they may call. Administrators can name any. */
export function useModelNames(all: boolean): readonly string[] {
  const offered = useQuery({ ...queries.offeredModels(), enabled: !all }).data;
  const every = useQuery({ ...queries.models(), enabled: all }).data;
  return [...new Set((all ? every : offered)?.map((model) => model.name))].sort();
}

export function ModelAccessField({
  value,
  all,
  allowNone = false,
  onChange,
}: {
  value: ModelAccess;
  all: boolean;
  allowNone?: boolean;
  onChange: (value: ModelAccess) => void;
}) {
  const names = [...new Set([...useModelNames(all), ...value.models])];
  return (
    <fieldset>
      <legend className="mb-1.5 font-medium">可用模型</legend>
      <Segmented
        label="可用模型"
        value={value.kind}
        options={allowNone ? kindsWithNone : kinds}
        onChange={(kind) => onChange({ ...value, kind })}
      />
      {value.kind === "some" ? (
        <div className="border-line mt-2 max-h-36 overflow-y-auto rounded-md border px-3 py-1">
          {names.map((name) => (
            <label key={name} className="flex items-center gap-2 py-1">
              <input
                type="checkbox"
                checked={value.models.includes(name)}
                onChange={(event) =>
                  onChange({
                    ...value,
                    models: event.target.checked
                      ? [...value.models, name]
                      : value.models.filter((model) => model !== name),
                  })
                }
              />
              {name}
            </label>
          ))}
        </div>
      ) : null}
    </fieldset>
  );
}

/** An empty list means every model, so "some" without a choice must not be saved. */
export const isIncomplete = (access: ModelAccess) => access.kind === "some" && access.models.length === 0;

export const asLimit = (text: string) => (text.trim() === "" ? null : Number(text));
export const limitText = (limit: number | null) => (limit === null ? "" : String(limit));

export function RateLimitFields({
  rpm,
  tpm,
  onRpm,
  onTpm,
}: {
  rpm: string;
  tpm: string;
  onRpm: (value: string) => void;
  onTpm: (value: string) => void;
}) {
  const shared = { type: "number", min: "1", step: "1", placeholder: "不限" } as const;
  return (
    <div className="grid grid-cols-2 gap-4">
      <TextField {...shared} label="每分钟请求数" value={rpm} onChange={(event) => onRpm(event.target.value)} />
      <TextField {...shared} label="每分钟 tokens" value={tpm} onChange={(event) => onTpm(event.target.value)} />
    </div>
  );
}
