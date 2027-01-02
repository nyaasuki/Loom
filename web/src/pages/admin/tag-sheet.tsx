/** Making a tag, and what decides which models it covers. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Danger } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { actions, type FullTag, type Markup, queries, type TagForm } from "@/lib/data";
import { covers, words } from "@/lib/groups.ts";
import { TextField } from "@/ui/basics";
import { FormDialog } from "@/ui/dialog";
import { IconField } from "@/ui/icon";
import { useIconArt } from "./icon-art.ts";

const plain = ({ models: _, ...tag }: FullTag): TagForm => tag;

export function TagSheet({
  tag,
  tags,
  other,
  onClose,
}: {
  tag: FullTag | undefined;
  tags: readonly FullTag[];
  other: Markup;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(tag?.name ?? "");
  const [icon, setIcon] = useState(tag?.icon ?? "");
  const [text, setText] = useState(tag?.keywords.join("，") ?? "");
  const art = useIconArt(icon, name);
  const models = useQuery(queries.models()).data ?? [];
  const typed = words(text);
  const hits = [...new Set(models.map((model) => model.name))].filter((model) => covers(typed, model));
  return (
    <FormDialog
      title={tag ? "设置标签" : "新建标签"}
      art={art}
      artHeight={104}
      submit={tag ? "保存" : "新建标签"}
      done={tag ? "标签已保存" : "标签已新建"}
      disabled={typed.length === 0}
      onClose={onClose}
      onSubmit={() => {
        const form = { name: name.trim(), icon, keywords: typed, markup: tag?.markup ?? null, was: tag?.name };
        // A new tag goes first. It is usually narrower than the ones that are there.
        return actions.saveTags(
          tag ? tags.map((item) => (item === tag ? form : plain(item))) : [form, ...tags.map(plain)],
          other,
        );
      }}
      after={
        tag ? (
          <Danger
            text="删除标签"
            action="删除标签"
            question="其中的模型改用下一个符合的标签。"
            onConfirm={async () => {
              await actions.saveTags(tags.filter((item) => item !== tag).map(plain), other);
              await client.invalidateQueries();
              toast("标签已删除");
            }}
          />
        ) : null
      }
    >
      <TextField
        label="名称（用户可见）"
        placeholder="例如：DeepSeek"
        required
        maxLength={30}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <TextField
        label="模型名称包含"
        hint="多个用逗号分隔，符合任意一个即可。"
        placeholder="例如：deepseek"
        required
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <p className="text-muted-foreground">{hits.length > 0 ? `匹配：${hits.join("，")}` : "没有匹配的模型。"}</p>
      <IconField value={icon} name={name || "标签"} onChange={setIcon} />
    </FormDialog>
  );
}
