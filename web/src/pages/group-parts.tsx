/** Group views shared by both consoles. */
import { useQuery } from "@tanstack/react-query";
import { type OfferedGroup, queries } from "@/lib/data";
import { tagName } from "@/lib/groups.ts";
import { currentSession } from "@/lib/session.ts";
import { Icon } from "@/ui/icon";

/** Only administrators see groups that are switched off. */
export type KnownGroup = OfferedGroup & { enabled?: boolean };

/** Users get the groups they may choose, administrators get all of them. */
export function useGroups(all: boolean) {
  const offered = useQuery({ ...queries.offeredGroups(), enabled: !all });
  const every = useQuery({ ...queries.groups(), enabled: all });
  const { data, error } = all ? every : offered;
  return { groups: data?.items as readonly KnownGroup[] | undefined, tags: data?.tags, error };
}

export const ratioText = (ratio: number) => `${ratio} 倍`;

/** Finds a model's tag by its name. */
export function useTagOf(all: boolean): (model: string | null) => string | null | undefined {
  const offered = useQuery({ ...queries.offeredModels(), enabled: !all }).data;
  const every = useQuery({ ...queries.models(), enabled: all }).data;
  const found = all ? every : offered;
  return (model) => found?.find((other) => other.name === model)?.tag;
}

/** Administrators see every tag, users those of the models they can call. */
function useTagIcon() {
  const all = currentSession()?.isAdmin ?? false;
  const offered = useQuery({ ...queries.offeredGroups(), enabled: !all }).data?.tags;
  const every = useQuery({ ...queries.tags(), enabled: all }).data?.items;
  const tags = all ? every : offered;
  return (name: string) => tags?.find((tag) => tag.name === name)?.icon ?? "";
}

export function TagMark({ name, icon }: { name: string; icon?: string }) {
  const iconOf = useTagIcon();
  return <Icon icon={icon ?? iconOf(name)} name={name} size="sm" className="size-5! rounded-none! bg-transparent!" />;
}

/** Tags as small icons, or with their names where there is room. */
export function Tags({ tags, named = false }: { tags: readonly string[]; named?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
      {tags.map((name) => (
        <span key={name} title={tagName(name)} className="inline-flex items-center gap-1.5">
          {name ? <TagMark name={name} /> : null}
          {named || !name ? tagName(name) : <span className="sr-only">{name}</span>}
        </span>
      ))}
    </span>
  );
}
