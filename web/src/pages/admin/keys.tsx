import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { actions, type Key, queries, teamOf } from "@/lib/data";
import { count, userLabel } from "@/lib/format";
import { useLive } from "@/lib/live.ts";
import { Page } from "@/ui/basics";
import { Loading, LoadError, Pages } from "@/ui/table";
import { useGroups, useTagOf } from "../group-parts";
import { CreateKey, EditKey, KeyRow, lightWay, nameOfKey, refreshKeys } from "../key-parts";
import { useGo } from "../line";
import { UserFilter } from "./user-filter";

const route = getRouteApi("/shell/admin/keys");

export function AdminKeys() {
  const { user } = route.useSearch();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Key | null>(null);
  const needle = useDeferredValue(search.trim());
  const openLine = useGo("all");
  const { groups, tags } = useGroups(true);
  const tagOf = useTagOf(true);
  const { data, error } = useQuery({
    ...queries.keys({ page, userId: user, search: needle }),
    placeholderData: keepPreviousData,
  });
  const loose = useQuery(queries.overview()).data?.gaps.ownerless_keys ?? 0;
  useLive("all", 1, (item) => {
    if (item.key)
      lightWay(
        item.key,
        tagOf(item.model),
        item.steps.flatMap((step) => (step.group ? [{ id: step.group, bad: step.result !== "answered" }] : [])),
      );
  });
  return (
    <Page
      title="密钥。"
      lead={loose > 0 ? `${count(loose)} 个未绑定用户，花费不扣任何余额。` : "均已绑定用户。"}
      actions={
        <>
          <Input
            type="search"
            aria-label="搜索密钥"
            placeholder="搜索密钥名称"
            boxClassName="w-64 max-md:w-full"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
          <Button onClick={() => setCreating(true)}>新建密钥</Button>
        </>
      }
    >
      <UserFilter user={user ?? ""} to="/admin/keys" />
      {error ? <LoadError error={error} /> : null}
      {!data && !error ? <Loading /> : null}
      {data && data.keys.length === 0 ? (
        <p className="text-muted-foreground border-t py-10">{needle ? "没有匹配的密钥。" : "还没有密钥。"}</p>
      ) : null}
      <ul>
        {data?.keys.map((item, index) => (
          <KeyRow
            key={item.token}
            item={item}
            index={index}
            owner={<Owner item={item} />}
            groups={groups}
            tags={tags}
            scope={teamOf(item) ? `team:${teamOf(item)}` : "all"}
            onEdit={() => setEditing(item)}
          >
            <BlockSwitch item={item} />
          </KeyRow>
        ))}
      </ul>
      <Pages page={page} total={data?.total_count ?? 0} onPage={setPage} />
      {creating ? (
        <CreateKey forUser={{ initial: user ?? "" }} onLine={openLine} onClose={() => setCreating(false)} />
      ) : null}
      {editing ? <EditKey target={editing} onClose={() => setEditing(null)} /> : null}
    </Page>
  );
}

function Owner({ item }: { item: Key }) {
  const team = teamOf(item);
  if (team)
    return (
      <Link to="/admin/teams/$id" params={{ id: team }} className="hover:text-foreground underline underline-offset-4">
        团队密钥
      </Link>
    );
  return (
    item.user?.user_alias ??
    item.user?.user_email ??
    userLabel(item.user_id) ?? <span className="text-destructive">没有绑定用户</span>
  );
}

function BlockSwitch({ item }: { item: Key }) {
  const client = useQueryClient();
  const toast = useToast();
  const blocked = item.blocked === true;
  const toggle = useMutation({
    mutationFn: () => actions.setKeyBlocked(item.token, !blocked),
    onSuccess: async () => {
      await refreshKeys(client);
      toast(blocked ? "密钥已启用" : "密钥已停用");
    },
    onError: (error) => toast(`操作失败：${error.message}`),
  });
  return (
    <Switch
      aria-label={`启用${nameOfKey(item)}`}
      checked={toggle.isPending ? blocked : !blocked}
      disabled={toggle.isPending}
      onCheckedChange={() => toggle.mutate()}
    />
  );
}
