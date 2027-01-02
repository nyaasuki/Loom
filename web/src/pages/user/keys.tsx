import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Glyph } from "@/dots/glyph.tsx";
import { Meter } from "@/dots/meter.tsx";
import { type Key, type OfferedGroup, queries, type Tag } from "@/lib/data";
import { count, when } from "@/lib/format";
import { useLive } from "@/lib/live.ts";
import { currentSession } from "@/lib/session.ts";
import { Page } from "@/ui/basics";
import { Loading, LoadError, Pages } from "@/ui/table";
import { useGroups, useTagOf } from "../group-parts";
import {
  capOf,
  CreateKey,
  EditKey,
  expiryOf,
  KeyName,
  KeyStatus,
  lightWay,
  markOf,
  nameOfKey,
  spentOf,
  Ways,
} from "../key-parts";
import { useGo } from "../line";

export function UserKeys() {
  const session = currentSession();
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Key | null>(null);
  const openLine = useGo("mine");
  const { groups, tags } = useGroups(false);
  const tagOf = useTagOf(false);
  const { data, error } = useQuery({
    ...queries.keys({ page, userId: session?.userId }),
    placeholderData: keepPreviousData,
  });
  useLive("mine", 1, (item) => {
    if (!item.key) return;
    lightWay(
      item.key,
      tagOf(item.model),
      item.steps.flatMap((step) => (step.group ? [{ id: step.group, bad: step.result !== "answered" }] : [])),
    );
    void client.invalidateQueries({ queryKey: ["keys"] });
  });
  const total = data?.total_count ?? 0;
  return (
    <Page
      title={!data ? "密钥。" : total > 0 ? `${count(total)} 个密钥。` : "还没有密钥。"}
      lead={!data ? "正在读取。" : total > 0 && !session?.isAdmin ? "共用账户余额。" : undefined}
      actions={<Button onClick={() => setCreating(true)}>新建密钥</Button>}
    >
      {error ? <LoadError error={error} /> : null}
      {!data && !error ? <Loading /> : null}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(360px,100%),1fr))] gap-[18px]">
        {data?.keys.map((item, index) => (
          <KeyCard
            key={item.token}
            item={item}
            index={index}
            groups={groups}
            tags={tags}
            onEdit={() => setEditing(item)}
          />
        ))}
      </ul>
      <Pages page={page} total={total} onPage={setPage} />
      {creating ? <CreateKey onLine={openLine} onClose={() => setCreating(false)} /> : null}
      {editing ? <EditKey own target={editing} onClose={() => setEditing(null)} /> : null}
    </Page>
  );
}

function KeyCard({
  item,
  index,
  groups,
  tags,
  onEdit,
}: {
  item: Key;
  index: number;
  groups: readonly OfferedGroup[] | undefined;
  tags: readonly Tag[] | undefined;
  onEdit: () => void;
}) {
  const own = markOf(item);
  const [mark, setMark] = useState(own);
  const last = useRef(own);
  useEffect(() => {
    // A new name from elsewhere, such as the settings, changes the mark too.
    if (last.current !== own) setMark((before) => (before === last.current ? own : before));
    last.current = own;
  }, [own]);
  const models = item.models ?? [];
  return (
    <li
      data-on="panel"
      aria-label={nameOfKey(item)}
      className="rise bg-secondary flex min-w-0 flex-col rounded-[26px] p-[22px]"
      style={{ "--i": index }}
    >
      <div className="flex min-h-[62px] items-center gap-[18px]">
        <Glyph mark={mark} size={46} className={mark === "warn" ? "text-destructive" : undefined} />
        <div className="min-w-0 flex-1">
          <KeyName item={item} onMark={setMark} />
        </div>
        <KeyStatus item={item} />
      </div>
      <div className="mt-4 flex items-baseline justify-between gap-3">
        <b className="text-[22px] font-semibold">{spentOf(item)}</b>
        <span className="text-muted-foreground text-[15px]">{capOf(item)}</span>
      </div>
      {item.max_budget === null ? null : (
        <Meter
          share={item.max_budget > 0 ? Math.max(0, 1 - item.spend / item.max_budget) : 0}
          tint={item.spend >= item.max_budget ? "coral" : "ink"}
          dots={30}
          largest={11}
          label={`花了 ${spentOf(item)}，${capOf(item)}`}
        />
      )}
      <div className="-mx-2.5 mt-2 mb-3 grid gap-0.5">
        <Ways item={item} groups={groups} tags={tags} scope="mine" />
      </div>
      <dl className="text-muted-foreground mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-[15px]">
        <dt>模型</dt>
        <dd className="text-foreground truncate" title={models.join("，")}>
          {models.length > 0 ? models.join("，") : "全部模型"}
        </dd>
        <dt>有效期</dt>
        <dd className="text-foreground">{expiryOf(item)}</dd>
        <dt>最近使用</dt>
        <dd className="text-foreground">{item.last_active ? when(item.last_active) : "还没有用过"}</dd>
      </dl>
      <div className="mt-auto flex gap-2">
        <Button size="sm" variant="dark" asChild>
          <Link to="/keys/$token" params={{ token: item.token }} aria-label={`${nameOfKey(item)}的线路`}>
            线路
          </Link>
        </Button>
        <Button size="sm" variant="secondary" aria-label={`设置${nameOfKey(item)}`} onClick={onEdit}>
          设置
        </Button>
      </div>
    </li>
  );
}
