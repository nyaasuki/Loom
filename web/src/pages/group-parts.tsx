/** Group views shared by both consoles. */
import { useQuery } from "@tanstack/react-query";
import { type OfferedGroup, queries } from "@/lib/data";
import { Badge } from "@/ui/basics";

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
