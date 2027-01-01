import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Glyph } from "@/dots/glyph.tsx";
import { cn } from "@/lib/cn.ts";
import { queries } from "@/lib/data";
import { useSeen } from "@/components/notification.tsx";

/** The newest announcement that this person has not read, above every page. */
export function NewsStrip() {
  const fresh = useQuery(queries.news()).data?.filter((item) => !item.seen) ?? [];
  const seen = useSeen();
  const [first] = fresh;
  if (!first) return null;
  const grave = first.level === "warning";
  return (
    <div className="gutter pt-1">
      <div
        role="status"
        className={cn(
          "flex min-h-[54px] animate-[rise_500ms_var(--ease-out)] flex-wrap items-center gap-x-4 gap-y-1 rounded-[27px] py-1.5 pr-2 pl-5",
          grave ? "bg-destructive-soft" : "bg-brand-soft",
        )}
      >
        <Glyph mark={grave ? "warn" : "bell"} size={19} className={grave ? "text-destructive" : "text-brand"} />
        <span className="min-w-0 flex-1 truncate">
          <b className="font-semibold">{first.title}</b>
          {fresh.length > 1 ? (
            <span className="text-muted-foreground ml-3">还有 {fresh.length - 1} 条新公告</span>
          ) : null}
        </span>
        <Button variant="ghost" size="sm" disabled={seen.isPending} onClick={() => seen.mutate()}>
          知道了
        </Button>
        <Button variant="dark" size="sm" asChild>
          <Link to="/news">查看</Link>
        </Button>
      </div>
    </div>
  );
}
