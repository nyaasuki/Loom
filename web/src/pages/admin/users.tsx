import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Glyph } from "@/dots/glyph.tsx";
import { Meter } from "@/dots/meter.tsx";
import { shapeOf } from "@/dots/patterns.ts";
import { cn } from "@/lib/cn.ts";
import { queries, type User } from "@/lib/data";
import { count, money } from "@/lib/format";
import { Badge, Page } from "@/ui/basics";
import { Loading, LoadError, Pages } from "@/ui/table";
import { nameOf, TopUp } from "./top-up";
import { CreateUser, ManageUser, NO_MODELS, roles, Threshold } from "./user-sheets";

const shows = [
  ["all", "全部"],
  ["low", "余额不足"],
  ["unlimited", "不限额度"],
] as const;

type Open = { kind: "manage"; user: User } | { kind: "top-up"; users: readonly User[] } | { kind: "create" | "line" };

export function Users() {
  const [search, setSearch] = useState("");
  const [show, setShow] = useState<(typeof shows)[number][0]>("all");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Open | null>(null);
  const [chosen, setChosen] = useState<ReadonlyMap<string, User>>(new Map());
  const needle = useDeferredValue(search.trim());
  const overview = useQuery(queries.overview()).data;
  const { data, error, isPlaceholderData } = useQuery({
    ...queries.users({ page, search: needle, show }),
    placeholderData: keepPreviousData,
  });
  const line = overview?.low_balance_threshold ?? 0;
  const close = () => setOpen(null);
  const choose = (user: User) =>
    setChosen((before) => {
      const next = new Map(before);
      if (!next.delete(user.user_id)) next.set(user.user_id, user);
      return next;
    });
  return (
    <Page
      title={overview ? `${count(overview.users)} 位用户，一共还有 ${money(overview.available)}。` : "用户与余额。"}
      lead={
        overview
          ? overview.low_balance_users > 0
            ? `${count(overview.low_balance_users)} 位的余额不足。`
            : "大家的余额都够用。"
          : "正在读取。"
      }
      actions={
        <>
          <Button variant="secondary" onClick={() => setOpen({ kind: "line" })}>
            提醒线 {money(line)}
          </Button>
          <Button onClick={() => setOpen({ kind: "create" })}>新建用户</Button>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <Input
          type="search"
          aria-label="搜索用户"
          placeholder="搜索邮箱、名称或用户 ID"
          boxClassName="w-80 max-md:w-full"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
        <Segmented
          label="筛选"
          value={show}
          options={shows}
          onChange={(next) => {
            setShow(next);
            setPage(1);
          }}
        />
        {chosen.size > 0 ? (
          <span className="flex animate-[rise_300ms_var(--ease-out)] gap-2 md:ml-auto">
            <Button variant="dark" onClick={() => setOpen({ kind: "top-up", users: [...chosen.values()] })}>
              给选中的 {count(chosen.size)} 人充值
            </Button>
            <Button variant="ghost" onClick={() => setChosen(new Map())}>
              取消选择
            </Button>
          </span>
        ) : null}
      </div>
      {error ? <LoadError error={error} /> : null}
      {!data && !error ? <Loading /> : null}
      {data ? (
        <div className={cn("transition-opacity", isPlaceholderData && "opacity-60")}>
          <ul>
            {data.items.map((user, index) => (
              <UserRow
                key={user.user_id}
                user={user}
                index={index}
                line={user.low_balance_threshold ?? line}
                chosen={chosen.has(user.user_id)}
                onChoose={() => choose(user)}
                onTopUp={() => setOpen({ kind: "top-up", users: [user] })}
                onManage={() => setOpen({ kind: "manage", user })}
              />
            ))}
          </ul>
          {data.items.length === 0 ? (
            <p className="text-muted-foreground border-t py-10">
              {needle || show !== "all" ? "没有符合条件的用户。" : "还没有用户。新建一个，再给他充值。"}
            </p>
          ) : null}
          <Pages page={page} total={data.total} onPage={setPage} />
        </div>
      ) : null}
      {open?.kind === "manage" ? <ManageUser user={open.user} onClose={close} /> : null}
      {open?.kind === "top-up" ? (
        <TopUp users={open.users} onDone={() => setChosen(new Map())} onClose={close} />
      ) : null}
      {open?.kind === "create" ? <CreateUser onClose={close} /> : null}
      {open?.kind === "line" ? <Threshold current={line} onClose={close} /> : null}
    </Page>
  );
}

function UserRow({
  user,
  index,
  line,
  chosen,
  onChoose,
  onTopUp,
  onManage,
}: {
  user: User;
  index: number;
  line: number;
  chosen: boolean;
  onChoose: () => void;
  onTopUp: () => void;
  onManage: () => void;
}) {
  const name = nameOf(user);
  const low = user.available !== null && user.available < line;
  // Before the first top-up there is nothing to compare with, so whatever is there counts as all of it.
  const full = Math.max(user.full ?? 0, user.available ?? 0);
  const share = user.available === null ? null : full > 0 ? Math.max(0, user.available) / full : 0;
  return (
    <li
      aria-label={name}
      style={{ "--i": Math.min(index, 12) }}
      className="rise grid min-h-[86px] grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-t py-3 lg:grid-cols-[44px_minmax(0,1fr)_minmax(0,1.5fr)_120px_auto]"
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={chosen}
        aria-label={`选择 ${name}`}
        className={cn(
          "ease-spring hover:bg-secondary grid size-11 place-items-center rounded-2xl transition-[background-color,scale] duration-300 active:scale-90",
          chosen && "bg-brand-soft",
        )}
        onClick={onChoose}
      >
        <Glyph mark={chosen ? "check" : shapeOf(`${name}loom`)} size={28} className={chosen ? "text-brand" : ""} />
      </button>
      <div className="min-w-0 leading-snug">
        <b className="block truncate font-semibold">{name}</b>
        <span className="text-muted-foreground block truncate text-sm">
          {[user.user_alias ? user.user_email : null, roles[user.user_role ?? ""] ?? user.user_role]
            .filter(Boolean)
            .join("，")}
        </span>
        {user.models.includes(NO_MODELS) ? <Badge tone="bad">禁止调用</Badge> : null}
      </div>
      <div className="min-w-0 max-lg:col-span-3 max-lg:row-start-2" data-balance={user.user_id}>
        <Meter
          share={share}
          tint={low ? "coral" : "ink"}
          label={user.available === null ? "不限额度" : `可用 ${money(user.available)}，上次充值后是 ${money(full)}`}
        />
      </div>
      <div className="leading-snug max-lg:text-right">
        <b className={cn("block text-[19px] font-semibold", low && "text-destructive")}>
          {user.available === null ? "不限额度" : money(user.available)}
        </b>
        <span className="text-muted-foreground block text-sm">已用 {money(user.spend)}</span>
      </div>
      <div className="flex gap-2 max-lg:col-span-3 max-lg:row-start-3">
        <Button size="sm" variant={low ? "default" : "secondary"} aria-label={`给 ${name} 充值`} onClick={onTopUp}>
          充值
        </Button>
        <Button size="sm" variant="secondary" aria-label={`管理 ${name}`} onClick={onManage}>
          管理
        </Button>
      </div>
    </li>
  );
}
