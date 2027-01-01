import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Glyph } from "@/dots/glyph.tsx";
import { actions, type Announcement } from "@/lib/data";

export const Notification = ({ item }: { item: Pick<Announcement, "level"> }) => (
  <Glyph
    mark={item.level === "warning" ? "warn" : "bell"}
    size={26}
    className={item.level === "warning" ? "text-destructive" : "text-brand"}
  />
);

export function useSeen() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: actions.seeNews,
    onSuccess: () => client.invalidateQueries({ queryKey: ["announcements", "mine"] }),
  });
}
