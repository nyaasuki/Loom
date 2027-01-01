import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { actions, type Group, queries, type Tag } from "@/lib/data";
import { move, words } from "@/lib/groups.ts";
import { Badge, Button, Notice, Page, Section, TextField } from "@/ui/basics";
import { FormDialog } from "@/ui/dialog";
import { Icon, IconField } from "@/ui/icon";
import { LoadError, Table } from "@/ui/table";
import { useToast } from "@/ui/toast";
import { ratioText, Tags } from "../group-parts";

type Open = { kind: "create" } | { kind: "edit" | "delete"; group: Group } | { kind: "tag" | "untag"; tag: Tag } | null;

export function Groups() {
  const client = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState<Open>(null);
  const { data, error } = useQuery(queries.groups());
  const channels = useQuery(queries.channels()).data;
  const close = () => setOpen(null);
  const groups = data?.items;
  const order = useMutation({
    mutationFn: (ids: readonly string[]) => actions.orderGroups(ids),
    onSuccess: () => client.invalidateQueries({ queryKey: ["groups"] }),
    onError: (problem) => toast(`操作失败：${problem.message}`),
  });
  const shift = (group: Group, by: number) => {
    const ids = groups?.map(({ id }) => id) ?? [];
    const from = ids.indexOf(group.id);
    order.mutate(move(ids, from, from + by));
  };
  const channelNames = (group: Group) =>
    group.channels.map((id) => channels?.find((channel) => channel.id === id)?.name ?? "未知渠道").join("、");
  return (
    <Page
      title="分组"
      lead="用户给密钥选择分组，按实际回答的分组收费：官方价 × 供应商加价 × 分组倍率。没有选分组的密钥，依次使用标了“自动”的分组。"
      actions={
        <Button tone="primary" onClick={() => setOpen({ kind: "create" })}>
          新建分组
        </Button>
      }
    >
      {error ? (
        <LoadError error={error} />
      ) : (
        <Table
          rows={groups}
          rowKey={(group) => group.id}
          empty="还没有分组。新建一个并选择渠道，用户才能使用渠道里的模型。"
          columns={[
            {
              title: "分组",
              cell: (group) => (
                <div>
                  <span className="inline-flex flex-wrap items-center gap-2 font-medium">
                    <Icon icon={group.icon} name={group.name} />
                    {group.name}
                    <Tags tags={group.tags} />
                  </span>
                  {group.note ? <div className="text-muted text-[13px]">{group.note}</div> : null}
                </div>
              ),
            },
            { title: "价格", numeric: true, cell: (group) => ratioText(group.ratio) },
            { title: "渠道", cell: (group) => channelNames(group) || <Badge tone="warn">没有渠道</Badge> },
            {
              title: "用户选择",
              cell: (group) => (
                <span className="inline-flex flex-wrap gap-1">
                  {group.enabled ? null : <Badge tone="bad">已停用</Badge>}
                  {group.selectable ? <Badge tone="good">允许</Badge> : <Badge>不允许</Badge>}
                  {group.automatic ? <Badge>自动</Badge> : null}
                </span>
              ),
            },
            {
              title: "操作",
              numeric: true,
              cell: (group) => (
                <>
                  <Button
                    tone="quiet"
                    aria-label={`上移 ${group.name}`}
                    disabled={order.isPending || group.id === groups?.[0]?.id}
                    onClick={() => shift(group, -1)}
                  >
                    上移
                  </Button>
                  <Button
                    tone="quiet"
                    aria-label={`下移 ${group.name}`}
                    disabled={order.isPending || group.id === groups?.at(-1)?.id}
                    onClick={() => shift(group, 1)}
                  >
                    下移
                  </Button>
                  <Button tone="quiet" onClick={() => setOpen({ kind: "edit", group })}>
                    编辑
                  </Button>
                  <Button tone="quiet" onClick={() => setOpen({ kind: "delete", group })}>
                    删除
                  </Button>
                </>
              ),
            },
          ]}
        />
      )}
      {data && data.tags.length > 0 ? (
        <Section title="标签">
          <p className="text-muted max-w-[62ch]">
            标签决定一类模型的调用顺序。模型名称里带有关键词，就按用户给这个标签排的顺序选择分组。
          </p>
          <Table
            rows={data.tags}
            rowKey={(tag) => tag.name}
            empty=""
            columns={[
              { title: "标签", cell: (tag) => <Badge>{tag.name}</Badge> },
              { title: "模型名称关键词", cell: (tag) => tag.keywords.join("、") },
              {
                title: "操作",
                numeric: true,
                cell: (tag) => (
                  <>
                    <Button tone="quiet" aria-label={`编辑 ${tag.name}`} onClick={() => setOpen({ kind: "tag", tag })}>
                      编辑
                    </Button>
                    <Button
                      tone="quiet"
                      aria-label={`删除 ${tag.name}`}
                      onClick={() => setOpen({ kind: "untag", tag })}
                    >
                      删除
                    </Button>
                  </>
                ),
              },
            ]}
          />
        </Section>
      ) : null}
      {open?.kind === "create" ? <EditGroup onClose={close} /> : null}
      {open?.kind === "edit" ? <EditGroup group={open.group} onClose={close} /> : null}
      {open?.kind === "delete" ? (
        <FormDialog
          title={`删除分组“${open.group.name}”`}
          submit="删除分组"
          done="分组已删除"
          danger
          onSubmit={() => actions.deleteGroup(open.group.id)}
          onClose={close}
        >
          <p>选了它的密钥会改用自己的下一个分组。如果没有下一个，这些密钥就无法调用模型。渠道不受影响。</p>
        </FormDialog>
      ) : null}
      {open?.kind === "tag" ? <EditTag tag={open.tag} onClose={close} /> : null}
      {open?.kind === "untag" ? (
        <FormDialog
          title={`删除标签“${open.tag.name}”`}
          submit="删除标签"
          done="标签已删除"
          danger
          onSubmit={() => actions.deleteTag(open.tag.name)}
          onClose={close}
        >
          <p>它会从所有分组上移除，用户给它排的顺序不再生效。</p>
        </FormDialog>
      ) : null}
    </Page>
  );
}

const switches = [
  ["enabled", "启用"],
  ["selectable", "允许用户选择（可以在“用户与余额”里给个别用户例外）"],
  ["automatic", "自动：密钥没有选分组时也使用它"],
] as const;

function EditGroup({ group, onClose }: { group?: Group; onClose: () => void }) {
  const [name, setName] = useState(group?.name ?? "");
  const [icon, setIcon] = useState(group?.icon ?? "");
  const [note, setNote] = useState(group?.note ?? "");
  const [ratio, setRatio] = useState(String(group?.ratio ?? 1));
  const [tags, setTags] = useState(group?.tags.join("，") ?? "");
  const [channels, setChannels] = useState<readonly string[]>(group?.channels ?? []);
  const [flags, setFlags] = useState({
    enabled: group?.enabled ?? true,
    selectable: group?.selectable ?? true,
    automatic: group?.automatic ?? false,
  });
  const available = useQuery(queries.channels()).data;
  const save = () => {
    const form = {
      name: name.trim(),
      icon: icon.trim(),
      note: note.trim(),
      ratio: Number(ratio),
      channels: [...channels],
      tags: words(tags),
      ...flags,
    };
    return group ? actions.updateGroup({ id: group.id, ...form }) : actions.createGroup(form);
  };
  return (
    <FormDialog
      title={group ? `编辑分组“${group.name}”` : "新建分组"}
      submit={group ? "保存" : "新建分组"}
      done={group ? "分组已保存" : "分组已新建"}
      onSubmit={save}
      onClose={onClose}
    >
      <TextField
        label="名称"
        hint="用户能看到名称和图标，由你决定要不要写供应商。"
        required
        maxLength={60}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <IconField value={icon} name={name || "分组"} onChange={setIcon} />
      <TextField
        label="说明（可选）"
        hint="用户选择分组时能看到。"
        maxLength={300}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <TextField
        label="价格倍率"
        hint={`官方价 $1 的请求，用户支付 $${Number((Number(ratio) || 0).toFixed(4))}（不算供应商加价）。`}
        type="number"
        min="0"
        max="1000"
        step="any"
        required
        value={ratio}
        onChange={(event) => setRatio(event.target.value)}
      />
      {ratio !== "" && Number(ratio) === 0 ? <Notice tone="warn">倍率是 0，用户使用这个分组完全免费。</Notice> : null}
      <TextField
        label="标签（可选）"
        hint="多个标签用逗号分开，例如：claude，gpt。"
        value={tags}
        onChange={(event) => setTags(event.target.value)}
      />
      <fieldset>
        <legend className="mb-1.5 font-medium">渠道</legend>
        {available?.length === 0 ? <p className="text-muted">还没有渠道，可以先保存，以后再选。</p> : null}
        <div className="max-h-40 overflow-y-auto">
          {available?.map((channel) => (
            <label key={channel.id} className="flex items-center gap-2 py-1">
              <input
                type="checkbox"
                checked={channels.includes(channel.id)}
                onChange={(event) =>
                  setChannels(
                    event.target.checked ? [...channels, channel.id] : channels.filter((id) => id !== channel.id),
                  )
                }
              />
              {channel.name}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        {switches.map(([flag, text]) => (
          <label key={flag} className="flex items-center gap-2 py-1">
            <input
              type="checkbox"
              checked={flags[flag]}
              onChange={(event) => setFlags({ ...flags, [flag]: event.target.checked })}
            />
            {text}
          </label>
        ))}
      </div>
    </FormDialog>
  );
}

function EditTag({ tag, onClose }: { tag: Tag; onClose: () => void }) {
  const [keywords, setKeywords] = useState(tag.keywords.join("，"));
  return (
    <FormDialog
      title={`标签“${tag.name}”的关键词`}
      submit="保存"
      done="标签已保存"
      disabled={words(keywords).length === 0}
      onSubmit={() => actions.saveTag({ name: tag.name, keywords: words(keywords) })}
      onClose={onClose}
    >
      <TextField
        label="模型名称关键词"
        hint="名称里带有任意一个关键词的模型都算，不区分大小写。多个用逗号分开。"
        required
        value={keywords}
        onChange={(event) => setKeywords(event.target.value)}
      />
    </FormDialog>
  );
}
