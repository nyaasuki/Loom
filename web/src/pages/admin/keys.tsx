import { useMutation, useQueryClient } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useDeferredValue, useState } from "react";
import { actions, type Key, queries } from "@/lib/data";
import { userLabel } from "@/lib/format";
import { Badge, Button, Input, Page } from "@/ui/basics";
import { PagedTable } from "@/ui/table";
import { useToast } from "@/ui/toast";
import { CreateKey, DeleteKey, EditKey, keyDetails, keyName } from "../key-parts";
import { UserFilter } from "./user-filter";

const route = getRouteApi("/shell/admin/keys");

export function AdminKeys() {
  const { user } = route.useSearch();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Key | null>(null);
  const [deleting, setDeleting] = useState<Key | null>(null);
  const needle = useDeferredValue(search.trim());
  return (
    <Page
      title="密钥"
      lead="绑定用户的密钥从该用户的余额扣费。没有绑定用户的密钥不受余额限制。"
      actions={
        <Button tone="primary" onClick={() => setCreating(true)}>
          创建密钥
        </Button>
      }
    >
      {user ? <UserFilter user={user} to="/admin/keys" /> : null}
      <Input
        type="search"
        aria-label="搜索密钥"
        placeholder="搜索密钥名称"
        className="max-w-xs"
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setPage(1);
        }}
      />
      <PagedTable
        query={queries.keys({ page, userId: user, search: needle })}
        page={page}
        onPage={setPage}
        rows={(data) => data.keys}
        total={(data) => data.total_count ?? 0}
        rowKey={(item) => item.token}
        empty={needle ? "没有匹配的密钥。" : "还没有密钥。"}
        columns={[
          keyName,
          {
            title: "用户",
            cell: (item) =>
              item.user?.user_email ??
              item.user?.user_alias ??
              userLabel(item.user_id) ?? <Badge tone="warn">未绑定</Badge>,
          },
          ...keyDetails(true),
          {
            title: "操作",
            numeric: true,
            cell: (item) => (
              <>
                <Button tone="quiet" onClick={() => setEditing(item)}>
                  编辑
                </Button>
                <BlockButton item={item} />
                <Button tone="quiet" onClick={() => setDeleting(item)}>
                  删除
                </Button>
              </>
            ),
          },
        ]}
      />
      {creating ? <CreateKey forUser={{ initial: user ?? "" }} onClose={() => setCreating(false)} /> : null}
      {editing ? <EditKey target={editing} onClose={() => setEditing(null)} /> : null}
      {deleting ? <DeleteKey target={deleting} onClose={() => setDeleting(null)} /> : null}
    </Page>
  );
}

function BlockButton({ item }: { item: Key }) {
  const client = useQueryClient();
  const toast = useToast();
  const blocked = item.blocked === true;
  const toggle = useMutation({
    mutationFn: () => actions.setKeyBlocked(item.token, !blocked),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["keys"] });
      toast(blocked ? "密钥已启用" : "密钥已停用");
    },
    onError: (error) => toast(`操作失败：${error.message}`),
  });
  return (
    <Button tone="quiet" busy={toggle.isPending} onClick={() => toggle.mutate()}>
      {blocked ? "启用" : "停用"}
    </Button>
  );
}
