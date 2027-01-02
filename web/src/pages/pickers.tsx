import { useQuery } from "@tanstack/react-query";
import { PersonSelect } from "@/components/person-select";
import { Checks } from "@/components/ui/checks";
import { queries } from "@/lib/data";
import { Field, fieldLegend, Segmented, TextField } from "@/ui/basics";

export function UserPicker({
  label = "属于哪位用户",
  hint,
  ...picker
}: {
  value: string;
  label?: string;
  hint?: string;
  none?: string;
  onChange: (userId: string) => void;
}) {
  return (
    <Field label={label} hint={hint}>
      {(id) => <PersonSelect id={id} {...picker} />}
    </Field>
  );
}

export type ModelAccess = { kind: "all" | "some" | "none"; models: readonly string[] };

const kinds = [
  ["all", "全部模型"],
  ["some", "只用选中的"],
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
      <legend className={fieldLegend}>可用模型</legend>
      <Segmented
        label="可用模型"
        value={value.kind}
        options={allowNone ? kindsWithNone : kinds}
        onChange={(kind) => onChange({ ...value, kind })}
      />
      {value.kind === "some" ? (
        <div className="mt-3">
          <Checks
            label="选中的模型"
            values={value.models}
            options={names.map((name) => ({ value: name, text: name }))}
            onChange={(models) => onChange({ ...value, models })}
          />
          {value.models.length === 0 ? <p className="text-muted-foreground mt-2 text-sm">至少选择一个模型。</p> : null}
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
