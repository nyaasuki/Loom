import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { actions, type Channel, queries } from "@/lib/data";
import { count } from "@/lib/format";
import { smallIcon } from "@/lib/icon.ts";
import { Badge, Button, Field, Input, Notice, Page, TextField } from "@/ui/basics";
import { Dialog, FormDialog } from "@/ui/dialog";
import { LoadError, Table } from "@/ui/table";
import { useToast } from "@/ui/toast";
import { asLimit, limitText } from "../pickers";
import { TestButton } from "./model-parts";

type Open = { kind: "create" } | { kind: "edit" | "models" | "delete"; id: string } | null;

export function Channels() {
  const [open, setOpen] = useState<Open>(null);
  const { data, error } = useQuery(queries.channels());
  const groups = useQuery(queries.groups()).data?.items;
  const close = () => setOpen(null);
  const chosen = open && "id" in open ? data?.find((channel) => channel.id === open.id) : undefined;
  const groupsOf = (channel: Channel) => groups?.filter((group) => group.channels.includes(channel.id)) ?? [];
  return (
    <Page
      title="渠道"
      lead="渠道是模型接口的来源。几个渠道提供同一个模型时，先用优先级数字小的，失败后自动换下一个。用户看不到渠道，只能看到分组。"
      actions={
        <Button tone="primary" onClick={() => setOpen({ kind: "create" })}>
          添加渠道
        </Button>
      }
    >
      {error ? (
        <LoadError error={error} />
      ) : (
        <Table
          rows={data}
          rowKey={(channel) => channel.id}
          empty="还没有渠道。添加一个供应商账号，再给它添加模型。"
          columns={[
            {
              title: "渠道",
              cell: (channel) => (
                <div className="flex items-center gap-3">
                  <ChannelIcon icon={channel.icon} name={channel.name} />
                  <div>
                    <div className="font-medium">{channel.name}</div>
                    <div className="text-muted text-[13px]">{channel.provider}</div>
                  </div>
                </div>
              ),
            },
            {
              title: "状态",
              cell: ({ enabled }) => (enabled ? <Badge tone="good">启用</Badge> : <Badge tone="bad">已停用</Badge>),
            },
            {
              title: "分组",
              cell: (channel) =>
                groupsOf(channel)
                  .map((group) => group.name)
                  .join("、") || (groups ? <Badge tone="warn">不在任何分组，用户用不到</Badge> : null),
            },
            { title: "优先级", numeric: true, cell: ({ rules }) => rules.priority },
            { title: "权重", numeric: true, cell: ({ rules }) => rules.weight },
            {
              title: "模型",
              numeric: true,
              cell: (channel) => (
                <Button tone="quiet" onClick={() => setOpen({ kind: "models", id: channel.id })}>
                  {count(channel.models.length)} 个模型
                </Button>
              ),
            },
            {
              title: "操作",
              numeric: true,
              cell: (channel) => (
                <>
                  <Button tone="quiet" onClick={() => setOpen({ kind: "edit", id: channel.id })}>
                    编辑
                  </Button>
                  <EnableButton channel={channel} />
                  <Button tone="quiet" onClick={() => setOpen({ kind: "delete", id: channel.id })}>
                    删除
                  </Button>
                </>
              ),
            },
          ]}
        />
      )}
      {open?.kind === "create" ? <EditChannel onClose={close} /> : null}
      {open?.kind === "edit" && chosen ? <EditChannel channel={chosen} onClose={close} /> : null}
      {open?.kind === "models" && chosen ? <ChannelModels channel={chosen} onClose={close} /> : null}
      {open?.kind === "delete" && chosen ? (
        <FormDialog
          title={`删除渠道“${chosen.name}”`}
          submit="删除渠道"
          done="渠道已删除"
          danger
          onSubmit={() => actions.deleteChannel(chosen.id)}
          onClose={close}
        >
          <p>
            它的 {count(chosen.models.length)} 个模型和保存的供应商密钥会一起删除，不能恢复。分组会保留，但不再使用它。
          </p>
        </FormDialog>
      ) : null}
    </Page>
  );
}

function ChannelIcon({ icon, name }: { icon: string; name: string }) {
  return (
    <span className="bg-panel grid size-8 shrink-0 place-items-center overflow-hidden rounded-md font-medium">
      {icon.startsWith("data:") ? <img src={icon} alt="" className="size-full object-contain" /> : icon || name[0]}
    </span>
  );
}

function EnableButton({ channel }: { channel: Channel }) {
  const client = useQueryClient();
  const toast = useToast();
  const toggle = useMutation({
    mutationFn: () => actions.setChannelEnabled(channel.id, !channel.enabled),
    onSuccess: async () => {
      await client.invalidateQueries();
      toast(channel.enabled ? "渠道已停用" : "渠道已启用");
    },
    onError: (error) => toast(`操作失败：${error.message}`),
  });
  return (
    <Button tone="quiet" busy={toggle.isPending} onClick={() => toggle.mutate()}>
      {channel.enabled ? "停用" : "启用"}
    </Button>
  );
}

const limits = [
  ["rpm", "每分钟请求数", "1"],
  ["tpm", "每分钟 tokens", "1"],
  ["timeout", "超时（秒）", "1"],
  ["cooldown", "失败后暂停（秒）", "0"],
] as const;

const common = ["openai", "anthropic", "gemini", "azure", "bedrock", "deepseek", "openrouter", "xai", "mistral"];

function EditChannel({ channel, onClose }: { channel?: Channel; onClose: () => void }) {
  const [name, setName] = useState(channel?.name ?? "");
  const [icon, setIcon] = useState(channel?.icon ?? "");
  const [iconProblem, setIconProblem] = useState<string | null>(null);
  const [provider, setProvider] = useState(channel?.provider ?? "openai");
  const [key, setKey] = useState("");
  const [address, setAddress] = useState(channel?.address ?? "");
  const [priority, setPriority] = useState(String(channel?.rules.priority ?? 1));
  const [weight, setWeight] = useState(String(channel?.rules.weight ?? 1));
  const [caps, setCaps] = useState(() => ({
    rpm: limitText(channel?.rules.rpm ?? null),
    tpm: limitText(channel?.rules.tpm ?? null),
    timeout: limitText(channel?.rules.timeout ?? null),
    cooldown: limitText(channel?.rules.cooldown ?? null),
  }));
  const picture = icon.startsWith("data:");
  const save = () => {
    const form = {
      name: name.trim(),
      icon: icon.trim(),
      ...(key ? { key } : {}),
      ...(address.trim() ? { address: address.trim() } : {}),
      rules: {
        priority: Number(priority),
        weight: Number(weight),
        rpm: asLimit(caps.rpm),
        tpm: asLimit(caps.tpm),
        timeout: asLimit(caps.timeout),
        cooldown: asLimit(caps.cooldown),
      },
    };
    return channel
      ? actions.updateChannel(channel.id, form)
      : actions.createChannel({ ...form, provider: provider.trim() });
  };
  return (
    <FormDialog
      title={channel ? `编辑渠道“${channel.name}”` : "添加渠道"}
      submit={channel ? "保存" : "添加渠道"}
      done={channel ? "渠道已保存" : "渠道已添加"}
      onSubmit={save}
      onClose={onClose}
    >
      <TextField label="名称" required maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
      <Field label="图标" hint="填一两个字或表情，也可以上传图片。">
        {(id) => (
          <div className="flex items-center gap-2">
            <ChannelIcon icon={icon} name={name || "渠"} />
            {picture ? (
              <Button onClick={() => setIcon("")}>移除图片</Button>
            ) : (
              <>
                <Input
                  id={id}
                  className="max-w-24"
                  maxLength={4}
                  value={icon}
                  onChange={(event) => setIcon(event.target.value)}
                />
                <input
                  type="file"
                  aria-label="上传图标"
                  accept="image/png,image/jpeg,image/webp"
                  className="min-w-0 flex-1 text-[13px]"
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    try {
                      setIcon(await smallIcon(file));
                      setIconProblem(null);
                    } catch (error) {
                      setIconProblem(error instanceof Error ? error.message : String(error));
                    }
                  }}
                />
              </>
            )}
          </div>
        )}
      </Field>
      {iconProblem ? <Notice tone="bad">{iconProblem}</Notice> : null}
      {channel ? null : (
        <>
          <TextField
            label="供应商"
            hint="填 LiteLLM 的供应商代号，添加后不能修改。兼容 OpenAI 的中转服务填 openai。"
            required
            list="loom-providers"
            value={provider}
            onChange={(event) => setProvider(event.target.value)}
          />
          <datalist id="loom-providers">
            {common.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
        </>
      )}
      <TextField
        label="供应商密钥"
        hint={channel?.key_hint ? "留空则继续使用已保存的密钥。" : "加密保存在代理数据库里，之后不再显示。"}
        type="password"
        autoComplete="off"
        required={!channel && !address.trim()}
        value={key}
        onChange={(event) => setKey(event.target.value)}
      />
      <TextField
        label="接口地址（可选）"
        hint="只有自建或中转服务需要填写。"
        type="url"
        value={address}
        onChange={(event) => setAddress(event.target.value)}
      />
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label="优先级"
          hint="1 最先用。"
          type="number"
          min="1"
          max="100"
          required
          value={priority}
          onChange={(event) => setPriority(event.target.value)}
        />
        <TextField
          label="权重"
          hint="优先级相同时按比例分流。"
          type="number"
          min="1"
          max="1000"
          required
          value={weight}
          onChange={(event) => setWeight(event.target.value)}
        />
        {limits.map(([rule, label, min]) => (
          <TextField
            key={rule}
            label={label}
            type="number"
            min={min}
            placeholder={rule === "rpm" || rule === "tpm" ? "不限" : "默认"}
            value={caps[rule]}
            onChange={(event) => setCaps({ ...caps, [rule]: event.target.value })}
          />
        ))}
      </div>
    </FormDialog>
  );
}

/** One model per line: the name users call, and after "=" the provider's name when it differs. */
const modelLines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name = "", ...target] = line.split("=").map((part) => part.trim());
      return { name, target: target.join("=") || name };
    });

function ChannelModels({ channel, onClose }: { channel: Channel; onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState("");
  const add = useMutation({
    mutationFn: () => actions.addChannelModels(channel.id, modelLines(text)),
    onSuccess: () => {
      setText("");
      toast("模型已添加");
    },
    onSettled: () => client.invalidateQueries(),
  });
  const remove = useMutation({
    mutationFn: (id: string) => actions.deleteModel(id),
    onSuccess: () => toast("模型已移除"),
    onSettled: () => client.invalidateQueries(),
  });
  const error = add.error ?? remove.error;
  return (
    <Dialog title={`“${channel.name}”的模型`} wide onClose={onClose}>
      <div className="flex flex-col gap-5">
        <div className="max-h-72 overflow-y-auto">
          <Table
            rows={channel.models}
            rowKey={(model) => model.id}
            empty="还没有模型。"
            columns={[
              { title: "名称", cell: (model) => model.name },
              { title: "供应商模型", cell: (model) => model.target },
              {
                title: "操作",
                numeric: true,
                cell: (model) => (
                  <>
                    <TestButton model={model} />
                    {model.editable ? (
                      <Button tone="quiet" disabled={remove.isPending} onClick={() => remove.mutate(model.id)}>
                        移除
                      </Button>
                    ) : null}
                  </>
                ),
              },
            ]}
          />
        </div>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            add.mutate();
          }}
        >
          <Field
            label="添加模型"
            hint="一行一个。用户调用的名称和供应商的不同时，写成“名称 = 供应商模型”。不同渠道用相同的名称，才能互相切换。"
          >
            {(id) => (
              <textarea
                id={id}
                rows={4}
                required
                placeholder={"gpt-4o\nclaude-sonnet = claude-sonnet-4-5"}
                className="border-line bg-raised w-full rounded-md border px-3 py-2"
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            )}
          </Field>
          {error ? <Notice tone="bad">{error.message}</Notice> : null}
          <div className="flex justify-end gap-2">
            <Button onClick={onClose}>关闭</Button>
            <Button type="submit" tone="primary" busy={add.isPending}>
              添加模型
            </Button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}
