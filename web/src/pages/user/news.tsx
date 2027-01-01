/** What the administrator wants everybody to know. */
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useEffect } from "react";
import { Notification, useSeen } from "@/components/notification.tsx";
import { cn } from "@/lib/cn.ts";
import { type Announcement, queries } from "@/lib/data";
import { count, dayOf } from "@/lib/format";
import { Badge, Page } from "@/ui/basics";
import { Loading, LoadError } from "@/ui/table";

const Prose = lazy(() => import("@/components/prose.tsx"));

export function News() {
  const { data, error } = useQuery(queries.news());
  const { mutate } = useSeen();
  const unseen = data?.some((item) => !item.seen) ?? false;
  // Opening the page counts as reading it, but only after the marks of what is new have been up for a while.
  useEffect(() => {
    if (!unseen) return;
    const timer = setTimeout(() => mutate(), 2500);
    return () => clearTimeout(timer);
  }, [unseen, mutate]);
  return (
    <Page
      title={data?.length ? `${count(data.length)} 条公告。` : "公告。"}
      lead={data ? (data.length > 0 ? "新的会先出现在页面顶上。" : "现在没有公告。") : "正在读取。"}
    >
      {error ? <LoadError error={error} /> : null}
      {!data && !error ? <Loading /> : null}
      <ul>{data?.map((item, index) => <Entry key={item.id} item={item} index={index} />)}</ul>
    </Page>
  );
}

function Entry({ item, index }: { item: Announcement; index: number }) {
  return (
    <li
      style={{ "--i": Math.min(index, 12) }}
      className="rise grid grid-cols-[30px_minmax(0,1fr)] gap-x-5 border-t py-7"
    >
      <span className="pt-1">
        <Notification item={item} />
      </span>
      <article className="min-w-0">
        <h2 className={cn("text-xl font-semibold", item.level === "warning" && "text-destructive")}>{item.title}</h2>
        <p className="text-muted-foreground mt-0.5 mb-3 flex flex-wrap items-center gap-x-3 text-sm">
          {dayOf(item.starts_at)}
          {item.pinned ? <Badge>置顶</Badge> : null}
          {item.seen ? null : <span className="text-brand font-medium">新的</span>}
        </p>
        <Suspense fallback={null}>
          <Prose text={item.body} className="max-w-[80ch]" />
        </Suspense>
      </article>
    </li>
  );
}
