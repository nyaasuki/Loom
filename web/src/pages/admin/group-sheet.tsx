/** Making a group, and everything that can be changed about one. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { Checks } from "@/components/ui/checks";
import { Segmented } from "@/components/ui/segmented";
import { type Art, Danger } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { halftone } from "@/dots/halftone.ts";
import { actions, type Channel, type Group, queries } from "@/lib/data";
import { count } from "@/lib/format";
import { fieldLegend, Notice, TextField } from "@/ui/basics";
import { FormDialog } from "@/ui/dialog";
import { Icon, IconField } from "@/ui/icon";
import { iconDots, useIconDots } from "@/ui/icon-dots.ts";
import { ratioText, Tags } from "../group-parts";
import { ChannelOrder, RatioField } from "./group-fields.tsx";
import { iconAt } from "./icon-art.ts";
import { PriceExample } from "./price-example.tsx";

/** The icon on the left and what it costs on the right. */
function useGroupArt(icon: string, name: string, ratio: number): Art {
  const items = useMemo(() => [{ icon, name: name || " " }], [icon, name]);
  const version = useIconDots(items);
  return useCallback(
    (area) => [
      ...iconAt(iconDots(items[0]!), area.x + area.w * 0.24, area.y + area.h / 2, area.h),
      ...halftone(
        ratioText(ratio).replace(" ", ""),
        { x: area.x + area.w * 0.48, y: area.y + area.h * 0.16, w: area.w * 0.5, h: area.h * 0.68 },
        4.4,
        "blue",
        1,
      ),
    ],
    // version changes once the icon has loaded.
    [items, version, ratio],
  );
}

type Access = "all" | "some" | "off";
const accesses = [
  ["all", "所有用户"],
  ["some", "指定用户"],
  ["off", "停用"],
] as const;

/** The tags of the models that these channels offer. */
export const tagsOf = (channels: readonly Channel[], ids: readonly string[]) => [
  ...new Set(
    channels
      .filter((channel) => ids.includes(channel.id))
      .flatMap((channel) => channel.models.map((model) => model.tag ?? "")),
  ),
];

export function GroupSheet({
  group,
  channels,
  onClose,
}: {
  group: Group | undefined;
  channels: readonly Channel[];
  onClose: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(group?.name ?? "");
  const [icon, setIcon] = useState(group?.icon ?? "");
  const [note, setNote] = useState(group?.note ?? "");
  const [ratio, setRatio] = useState(String(group?.ratio ?? 1));
  const [behind, setBehind] = useState<readonly string[]>(group?.channels ?? []);
  const [together, setTogether] = useState<readonly string[]>(group?.together ?? []);
  const [access, setAccess] = useState<Access>(
    !group || (group.enabled && group.selectable) ? "all" : group.enabled ? "some" : "off",
  );
  const [members, setMembers] = useState<readonly string[]>(group?.members ?? []);
  const [automatic, setAutomatic] = useState(group?.automatic ?? true);
  const people = useQuery({ ...queries.users({ page: 1, show: "all" }), enabled: access === "some" }).data?.items;
  const times = Number(ratio) || 0;
  const art = useGroupArt(icon, name, times);
  const tags = tagsOf(channels, behind);
  const others = (useQuery(queries.groups()).data?.items ?? []).filter((other) => other.id !== group?.id);
  const sharing = (id: string) => {
    const names = others.filter((other) => other.channels.includes(id)).map((other) => other.name);
    return names.length > 0 ? <span>也在 {names.join("、")}</span> : null;
  };
  return (
    <FormDialog
      title={group ? "设置分组" : "新建分组"}
      art={art}
      artHeight={104}
      submit={group ? "保存" : "新建分组"}
      done={group ? "分组已保存" : "分组已新建"}
      disabled={behind.length === 0}
      onClose={onClose}
      onSubmit={() => {
        const form = {
          name: name.trim(),
          icon: icon.trim(),
          note: note.trim(),
          ratio: times,
          channels: [...behind],
          together: together.filter((id) => behind.indexOf(id) > 0),
          enabled: access !== "off",
          selectable: access === "off" ? group?.selectable ?? true : access === "all",
          members: [...members],
          automatic,
        };
        return group ? actions.updateGroup({ id: group.id, ...form }) : actions.createGroup(form);
      }}
      after={
        group ? (
          <Danger
            text="删除分组"
            action="删除分组"
            question="密钥改用下一个分组，没有则无法调用。"
            onConfirm={async () => {
              await actions.deleteGroup(group.id);
              await client.invalidateQueries();
              toast("分组已删除");
            }}
          />
        ) : null
      }
    >
      <TextField
        label="名称（用户可见）"
        placeholder="例如：实惠"
        required
        maxLength={60}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <TextField
        label="说明（用户可见）"
        placeholder="例如：便宜，高峰期可能排队"
        maxLength={300}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <IconField value={icon} name={name || "分组"} onChange={setIcon} />
      <fieldset>
        <legend className={fieldLegend}>
          渠道（仅管理员可见）{behind.length > 0 ? `，已选 ${count(behind.length)} 个` : ""}
        </legend>
        {channels.length > 0 ? (
          <Checks
            label="渠道"
            values={behind}
            options={channels.map((channel) => ({
              value: channel.id,
              text: channel.name,
              note: !channel.enabled ? (
                "已停用"
              ) : (
                <span className="inline-flex flex-wrap items-center gap-x-3">
                  {sharing(channel.id)}
                  <Tags tags={tagsOf(channels, [channel.id])} />
                </span>
              ),
              icon: <Icon icon={channel.icon} name={channel.name} />,
            }))}
            onChange={setBehind}
          />
        ) : (
          <p className="text-muted-foreground">还没有渠道。</p>
        )}
      </fieldset>
      {behind.length > 1 ? (
        <ChannelOrder
          ids={behind}
          together={together}
          channels={channels}
          onOrder={setBehind}
          onTogether={setTogether}
        />
      ) : null}
      <RatioField value={ratio} onChange={setRatio} />
      {ratio !== "" && times === 0 ? <Notice tone="warn">倍率为 0，此分组免费。</Notice> : null}
      <PriceExample channels={behind} ratio={times} />
      {tags.length > 0 ? (
        <div className="flex min-h-11 items-center justify-between gap-4 border-t pt-3">
          <span>标签</span>
          <Tags tags={tags} named />
        </div>
      ) : null}
      <fieldset>
        <legend className={fieldLegend}>谁能用</legend>
        <Segmented<Access> label="谁能用" value={access} options={accesses} onChange={setAccess} />
        {access === "some" ? (
          <div className="mt-3">
            <Checks
              label="指定用户"
              values={members}
              options={(people ?? []).map((user) => ({
                value: user.user_id,
                text: user.user_alias ?? user.user_email ?? user.user_id,
              }))}
              onChange={setMembers}
            />
          </div>
        ) : null}
      </fieldset>
      <label className="flex min-h-[62px] items-center justify-between gap-4 border-t py-2 leading-snug">
        <span>
          加入推荐顺序
          <span className="text-muted-foreground block text-sm">关闭后，用户需手动添加才会用到</span>
        </span>
        <Switch checked={automatic} aria-label="加入推荐顺序" onCheckedChange={setAutomatic} />
      </label>
    </FormDialog>
  );
}
