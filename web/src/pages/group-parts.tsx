/** Group views shared by both consoles. */
import { useQuery } from "@tanstack/react-query";
import { type GroupChoice, type OfferedGroup, queries } from "@/lib/data";
import { sharedTags, tagOrder, without } from "@/lib/groups.ts";
import { Badge, Notice, Segmented, Select } from "@/ui/basics";
import { type OrderedItem, OrderedList } from "@/ui/ordered-list";

/** Users get the groups they may choose, administrators get all of them. */
export function useGroups(all: boolean) {
  const offered = useQuery({ ...queries.offeredGroups(), enabled: !all });
  const every = useQuery({ ...queries.groups(), enabled: all });
  const { data, error } = all ? every : offered;
  return { groups: data?.items as readonly OfferedGroup[] | undefined, tags: data?.tags, error };
}

export const ratioText = (ratio: number) => `${ratio} 倍`;

export function Tags({ tags }: { tags: readonly string[] }) {
  if (tags.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {tags.map((tag) => (
        <Badge key={tag}>{tag}</Badge>
      ))}
    </span>
  );
}

const modes = [
  ["auto", "自动"],
  ["own", "自己选择"],
] as const;

/** Null means the key follows the groups that the administrator marked as automatic. */
export function GroupChoiceField({
  value,
  all,
  onChange,
}: {
  value: GroupChoice | null;
  all: boolean;
  onChange: (value: GroupChoice | null) => void;
}) {
  const { groups, tags, error } = useGroups(all);
  if (error) return <Notice tone="bad">分组加载失败：{error.message}</Notice>;
  if (!groups || (groups.length === 0 && !value)) return null;
  const automatic = groups.filter((group) => group.automatic).map((group) => group.name);
  const item = (id: string): OrderedItem => {
    const group = groups.find((other) => other.id === id);
    if (!group) return { id, name: "已不可用的分组", detail: <Badge tone="warn">调用时会跳过</Badge> };
    return {
      id,
      name: group.name,
      icon: group.icon,
      detail: (
        <span className="text-muted inline-flex flex-wrap items-center gap-2 text-[13px]">
          价格 {ratioText(group.ratio)}
          <Tags tags={group.tags} />
        </span>
      ),
    };
  };
  const plain = (id: string): OrderedItem => ({ id, name: item(id).name, icon: item(id).icon });
  const others = groups.filter((group) => !value?.groups.includes(group.id));
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 font-medium">调用分组</legend>
      <Segmented
        label="调用分组"
        value={value ? "own" : "auto"}
        options={modes}
        onChange={(mode) => onChange(mode === "auto" ? null : value ?? { groups: [], tags: {} })}
      />
      {value ? (
        <>
          <p className="text-muted text-[13px]">
            先用第一个分组，失败后依次换成后面的，按实际回答的分组收费。选了分组后，不能再调用不分组的模型。
          </p>
          {value.groups.length > 0 ? (
            <OrderedList
              label="调用顺序"
              items={value.groups.map(item)}
              onOrder={(ids) => onChange({ ...value, groups: ids })}
              onRemove={(id) => onChange(without(value, id))}
            />
          ) : null}
          {others.length > 0 ? (
            <Select
              aria-label="添加分组"
              value=""
              onChange={(event) => onChange({ ...value, groups: [...value.groups, event.target.value] })}
            >
              <option value="">{value.groups.length > 0 ? "添加备用分组" : "选择分组"}</option>
              {others.map((group) => (
                <option key={group.id} value={group.id}>
                  {[group.name, `价格 ${ratioText(group.ratio)}`, ...group.tags].join("，")}
                </option>
              ))}
            </Select>
          ) : null}
          {others.some((group) => group.note) ? (
            <ul className="text-muted text-[13px]">
              {others.map((group) =>
                group.note ? (
                  <li key={group.id}>
                    {group.name}：{group.note}
                  </li>
                ) : null,
              )}
            </ul>
          ) : null}
          {sharedTags(value, groups).map((tag) => {
            const keywords = tags?.find((other) => other.name === tag)?.keywords ?? [tag];
            return (
              <div key={tag} className="mt-1 flex flex-col gap-1.5">
                <p>
                  <span className="font-medium">“{tag}”模型的顺序</span>
                  <span className="text-muted text-[13px]">，用于名称里带有 {keywords.join("、")} 的模型</span>
                </p>
                <OrderedList
                  label={`${tag} 的调用顺序`}
                  items={tagOrder(value, tag, groups).map(plain)}
                  onOrder={(ids) => onChange({ ...value, tags: { ...value.tags, [tag]: ids } })}
                />
              </div>
            );
          })}
        </>
      ) : (
        <p className="text-muted text-[13px]">
          {automatic.length > 0 ? `由管理员安排，现在依次使用：${automatic.join("、")}。` : "由管理员安排。"}
        </p>
      )}
    </fieldset>
  );
}

export const isEmptyChoice = (choice: GroupChoice | null) => choice?.groups.length === 0;
