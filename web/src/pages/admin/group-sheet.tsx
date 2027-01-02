/** Making a group, and everything that can be changed about one. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type KeyboardEvent, useCallback, useMemo, useState } from "react";
import { Checks } from "@/components/ui/checks";
import { Input } from "@/components/ui/input";
import { type Art, Danger } from "@/components/ui/sheet";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { halftone } from "@/dots/halftone.ts";
import { actions, type Channel, type Group, queries, type Tag } from "@/lib/data";
import { count, money } from "@/lib/format";
import { fieldLegend, Notice, TextField } from "@/ui/basics";
import { FormDialog } from "@/ui/dialog";
import { Icon, IconField } from "@/ui/icon";
import { iconDots, useIconDots } from "@/ui/icon-dots.ts";
import { ratioText } from "../group-parts";
import { iconAt } from "./channel-sheet";
import { providerText } from "./providers.ts";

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

const switches = [
  ["enabled", "启用", "停用后，选了它的密钥会走下一个分组"],
  ["selectable", "允许用户选择", "可以在“用户”里给个别人例外"],
  ["automatic", "参与自动", "密钥没有选分组时，也会用到它"],
] as const;

export function GroupSheet({
  group,
  channels,
  tags: known,
  onClose,
}: {
  group: Group | undefined;
  channels: readonly Channel[];
  tags: readonly Tag[];
  onClose: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(group?.name ?? "");
  const [icon, setIcon] = useState(group?.icon ?? "");
  const [note, setNote] = useState(group?.note ?? "");
  const [ratio, setRatio] = useState(String(group?.ratio ?? 1));
  const [tags, setTags] = useState<readonly string[]>(group?.tags ?? []);
  const [fresh, setFresh] = useState("");
  const [added, setAdded] = useState<readonly string[]>([]);
  const [behind, setBehind] = useState<readonly string[]>(group?.channels ?? []);
  const [flags, setFlags] = useState({
    enabled: group?.enabled ?? true,
    selectable: group?.selectable ?? true,
    automatic: group?.automatic ?? false,
  });
  const margin = useQuery(queries.margins()).data?.values.global;
  const times = Number(ratio) || 0;
  const art = useGroupArt(icon, name, times);
  const options = [...new Set([...known.map((tag) => tag.name), ...tags, ...added])];
  const add = () => {
    const tag = fresh.trim();
    setFresh("");
    if (!tag) return;
    setAdded((before) => [...before, tag]);
    setTags((before) => (before.includes(tag) ? before : [...before, tag]));
  };
  const enter = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    add();
  };
  const marked = 1 + (margin?.percentage ?? 0);
  return (
    <FormDialog
      title={group ? "设置分组" : "新建分组"}
      art={art}
      artHeight={104}
      submit={group ? "保存" : "新建分组"}
      done={group ? "分组已保存" : "分组已新建"}
      onClose={onClose}
      onSubmit={() => {
        const form = {
          name: name.trim(),
          icon: icon.trim(),
          note: note.trim(),
          ratio: times,
          channels: [...behind],
          // A tag that was typed but not confirmed still counts.
          tags: [...new Set([...tags, ...(fresh.trim() ? [fresh.trim()] : [])])],
          ...flags,
        };
        return group ? actions.updateGroup({ id: group.id, ...form }) : actions.createGroup(form);
      }}
      after={
        group ? (
          <Danger
            text="不再使用这个分组"
            action="删除分组"
            question="选了它的密钥会改走下一个分组，没有下一个就无法调用。"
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
        label="名称，用户能看到"
        placeholder="例如：Claude 实惠"
        required
        maxLength={60}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <TextField
        label="说明，用户选分组时能看到"
        placeholder="例如：便宜，高峰期可能排队"
        maxLength={300}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <IconField value={icon} name={name || "分组"} onChange={setIcon} />
      <fieldset>
        <legend className={fieldLegend}>价格倍率</legend>
        <div className="flex items-center gap-4">
          <Slider
            label="价格倍率"
            value={times}
            min={0}
            max={3}
            step={0.05}
            onChange={(next) => setRatio(String(next))}
          />
          <Input
            aria-label="价格倍率，数字"
            boxClassName="w-32"
            type="number"
            min="0"
            max="1000"
            step="any"
            required
            value={ratio}
            onChange={(event) => setRatio(event.target.value)}
          />
        </div>
        <p className="text-muted-foreground mt-1 text-sm">
          官方价 $1 的请求，
          {marked === 1
            ? ""
            : `先${marked > 1 ? "加价" : "降价"} ${Number((Math.abs(marked - 1) * 100).toFixed(2))}%，`}
          用户付 {money(marked * times)}。
        </p>
      </fieldset>
      {ratio !== "" && times === 0 ? <Notice tone="warn">倍率是 0，用户使用这个分组完全免费。</Notice> : null}
      <fieldset>
        <legend className={fieldLegend}>标签</legend>
        {options.length > 0 ? (
          <Checks
            label="标签"
            values={tags}
            options={options.map((tag) => ({ value: tag, text: tag }))}
            onChange={setTags}
          />
        ) : null}
        <Input
          aria-label="新标签，按回车加上"
          placeholder="新标签，按回车加上"
          boxClassName="mt-2"
          maxLength={30}
          enterKeyHint="done"
          value={fresh}
          onChange={(event) => setFresh(event.target.value)}
          onKeyDown={enter}
          onBlur={add}
        />
      </fieldset>
      <fieldset>
        <legend className={fieldLegend}>
          包含哪些渠道，用户看不到{behind.length > 0 ? `。已选 ${count(behind.length)} 个` : ""}
        </legend>
        {channels.length > 0 ? (
          <Checks
            label="包含哪些渠道"
            values={behind}
            options={channels.map((channel) => ({
              value: channel.id,
              text: channel.name,
              note: channel.enabled ? providerText(channel.provider) : "已停用",
              icon: <Icon icon={channel.icon} name={channel.name} />,
            }))}
            onChange={setBehind}
          />
        ) : (
          <p className="text-muted-foreground">还没有渠道，可以先保存，以后再选。</p>
        )}
      </fieldset>
      <div>
        {switches.map(([flag, text, hint]) => (
          <label key={flag} className="flex min-h-[62px] items-center justify-between gap-4 border-t py-2 leading-snug">
            <span>
              {text}
              <span className="text-muted-foreground block text-sm">{hint}</span>
            </span>
            <Switch
              checked={flags[flag]}
              aria-label={text}
              onCheckedChange={(on) => setFlags({ ...flags, [flag]: on })}
            />
          </label>
        ))}
      </div>
    </FormDialog>
  );
}
