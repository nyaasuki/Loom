/** Making a channel, and everything that can be changed about one. */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { SureButton } from "@/components/sure-button";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { type Art, Danger, Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import type { Outline } from "@/dots/halftone.ts";
import type { Dot } from "@/dots/pool.ts";
import { cn } from "@/lib/cn.ts";
import { actions, type Channel } from "@/lib/data";
import { count } from "@/lib/format";
import { modelLines } from "@/lib/models.ts";
import { Field, TextField } from "@/ui/basics";
import { SheetForm } from "@/ui/dialog";
import { IconField } from "@/ui/icon";
import { iconDots, useIconDots } from "@/ui/icon-dots.ts";
import { asLimit, limitText } from "../pickers";
import { PlainPulse, probeText, useProbes } from "./model-parts";
import { Upstream } from "./channel-upstream";
import { iconOf, OTHER, providerOptions, providerText, RELAY } from "./providers.ts";

/** An icon as large as the top of the sheet allows. */
export function useIconArt(icon: string, name: string): Art {
  const items = useMemo(() => [{ icon, name: name || " " }], [icon, name]);
  const version = useIconDots(items);
  return useCallback(
    (area) => iconAt(iconDots(items[0]!), area.x + area.w / 2, area.y + area.h / 2, area.h),
    // version changes once the icon has loaded.
    [items, version],
  );
}

export const iconAt = (outline: Outline, x: number, y: number, size: number): Dot[] =>
  outline.map(([dx, dy, r]) => ({ x: x + dx * size, y: y + dy * size, r: r * size, c: "ink", s: dx + 0.5 }));

const tabs = [
  ["rules", "设置"],
  ["models", "模型"],
] as const;

export function ChannelSheet({
  channel,
  start = "rules",
  onMade,
  onClose,
}: {
  channel: Channel | undefined;
  start?: "rules" | "models";
  onMade: (id: string) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<(typeof tabs)[number][0]>(start);
  const [name, setName] = useState(channel?.name ?? "");
  const [icon, setIcon] = useState(channel?.icon ?? iconOf("openai"));
  const art = useIconArt(icon, name);
  return (
    <Sheet
      title={channel ? channel.name : "添加渠道"}
      lead={channel ? providerText(channel.provider) : "先填供应商账号，下一步再加模型。"}
      art={art}
      artHeight={104}
      onClose={onClose}
    >
      {channel ? <Segmented label="设置内容" value={tab} options={tabs} onChange={setTab} className="mb-5" /> : null}
      {channel && tab === "models" ? (
        <Models channel={channel} />
      ) : (
        <Rules channel={channel} name={name} icon={icon} onName={setName} onIcon={setIcon} onMade={onMade} />
      )}
    </Sheet>
  );
}

const limits = [
  ["rpm", "每分钟请求数", "1"],
  ["tpm", "每分钟 tokens", "1"],
  ["timeout", "超时，秒", "1"],
  ["cooldown", "失败后暂停，秒", "0"],
] as const;

function Rules({
  channel,
  name,
  icon,
  onName,
  onIcon,
  onMade,
}: {
  channel: Channel | undefined;
  name: string;
  icon: string;
  onName: (name: string) => void;
  onIcon: (icon: string) => void;
  onMade: (id: string) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [provider, setProvider] = useState("openai");
  const [code, setCode] = useState("");
  const [touched, setTouched] = useState(channel !== undefined);
  const [key, setKey] = useState("");
  const [address, setAddress] = useState(channel?.address ?? "");
  const [priority, setPriority] = useState(String(channel?.rules.priority ?? 1));
  const [weight, setWeight] = useState(String(channel?.rules.weight ?? 100));
  const [caps, setCaps] = useState(() => ({
    rpm: limitText(channel?.rules.rpm ?? null),
    tpm: limitText(channel?.rules.tpm ?? null),
    timeout: limitText(channel?.rules.timeout ?? null),
    cooldown: limitText(channel?.rules.cooldown ?? null),
  }));
  const relay = !channel && provider === RELAY;
  const save = async () => {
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
    if (channel) return actions.updateChannel(channel.id, form);
    const made = await actions.createChannel({
      ...form,
      provider: provider === RELAY ? "openai" : provider === OTHER ? code.trim() : provider,
    });
    await client.invalidateQueries();
    onMade(made.id);
  };
  return (
    <SheetForm
      submit={channel ? "保存" : "添加渠道"}
      done={channel ? "渠道已保存" : "渠道已添加，再给它加上模型"}
      keepOpen={!channel}
      onSubmit={save}
      after={
        channel ? (
          <Danger
            text="不再使用这个渠道"
            action="删除渠道"
            question={`${count(channel.models.length)} 个模型和供应商密钥会一起删除，不能恢复。`}
            onConfirm={async () => {
              await actions.deleteChannel(channel.id);
              await client.invalidateQueries();
              toast("渠道已删除");
            }}
          />
        ) : null
      }
    >
      {channel ? null : (
        <>
          <Field label="供应商" hint="添加以后不能换。">
            {(id) => (
              <Select
                id={id}
                value={provider}
                options={providerOptions}
                onChange={(next) => {
                  setProvider(next);
                  if (!touched) onIcon(iconOf(next));
                }}
              />
            )}
          </Field>
          {provider === OTHER ? (
            <TextField
              label="供应商代号"
              hint="填 LiteLLM 文档里的代号，例如 perplexity。"
              required
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          ) : null}
        </>
      )}
      <TextField
        label="名称，只有管理员能看到"
        placeholder="例如：官方直连"
        required
        maxLength={60}
        value={name}
        onChange={(event) => onName(event.target.value)}
      />
      <IconField
        value={icon}
        name={name || "渠道"}
        onChange={(next) => {
          setTouched(true);
          onIcon(next);
        }}
      />
      <TextField
        label={relay ? "接口地址" : "接口地址（可选）"}
        hint={relay ? "通常以 /v1 结尾。" : "只有自建或中转服务需要填写。"}
        type="url"
        required={relay}
        placeholder="https://"
        value={address}
        onChange={(event) => setAddress(event.target.value)}
      />
      <TextField
        label="供应商密钥"
        hint={channel?.key_hint ? undefined : "加密保存，以后不再显示。"}
        placeholder={channel?.key_hint ? "已保存，填写就会替换" : "sk-…"}
        type="password"
        autoComplete="off"
        required={!channel && !address.trim()}
        value={key}
        onChange={(event) => setKey(event.target.value)}
      />
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label="优先级"
          hint="1 最先用"
          type="number"
          min="1"
          max="100"
          required
          value={priority}
          onChange={(event) => setPriority(event.target.value)}
        />
        <TextField
          label="权重"
          hint="同一级按比例分"
          type="number"
          min="1"
          max="1000"
          nudge={10}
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
    </SheetForm>
  );
}

const pausedText = (reason: string | null) =>
  reason === "gone"
    ? "上游已下架，已停用"
    : reason === "unpriced"
      ? "没有价格，已停用。在“模型”页定价后会自动启用"
      : "已停用";

function Models({ channel }: { channel: Channel }) {
  const client = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState("");
  const { probes, test, healthOf } = useProbes();
  const [picked, setPicked] = useState<readonly string[]>([]);
  const wanted = [...picked.map((target) => ({ name: target, target })), ...modelLines(text)];
  const testing = channel.models.some((model) => probes.get(model.id)?.busy);
  return (
    <SheetForm
      submit={wanted.length > 0 ? `添加 ${count(wanted.length)} 个模型` : "添加模型"}
      disabled={wanted.length === 0}
      keepOpen
      onSubmit={async () => {
        await actions.addChannelModels(channel.id, wanted);
        setText("");
        setPicked([]);
        toast(`已添加 ${count(wanted.length)} 个模型`);
      }}
    >
      <Upstream channel={channel} picked={picked} onPick={setPicked} />
      {channel.models.length > 0 ? (
        <div>
          <div className="flex min-h-11 items-center justify-between gap-3">
            <span className="text-muted-foreground text-[15px]">已有 {count(channel.models.length)} 个</span>
            <Button
              variant="secondary"
              size="sm"
              busy={testing}
              onClick={async () => {
                const { passed, failed } = await test(channel.models.map((model) => model.id));
                toast(failed ? `${count(failed)} 个连接失败，${count(passed)} 个正常` : `${count(passed)} 个都正常`);
              }}
            >
              全部测试
            </Button>
          </div>
          <ul>
            {channel.models.map((model) => {
              const probe = probes.get(model.id);
              const { text: result, bad } = probeText(probe, healthOf(model.id));
              return (
                <li key={model.id} aria-label={model.name} className="border-t py-3 leading-snug">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1">
                      <b className="block truncate font-semibold">{model.name}</b>
                      <span className="text-muted-foreground block truncate text-sm">{model.target}</span>
                      {model.blocked ? (
                        <span className="text-destructive block text-sm">{pausedText(model.paused)}</span>
                      ) : null}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={probe?.busy}
                      aria-label={`测试 ${model.name}`}
                      onClick={() => void test([model.id])}
                    >
                      测试
                    </Button>
                    {model.editable ? (
                      <SureButton
                        label={`移除 ${model.name}`}
                        sure="确认移除"
                        onSure={async () => {
                          await actions.deleteModel(model.id);
                          await client.invalidateQueries();
                          toast(`${model.name} 已移除`);
                        }}
                      />
                    ) : null}
                  </div>
                  <div className="mt-1.5 grid grid-cols-[1fr_auto] items-center gap-4">
                    <PlainPulse probe={probe} health={healthOf(model.id)} />
                    <span
                      role="status"
                      className={cn("text-muted-foreground text-right text-sm", bad && "text-destructive")}
                    >
                      {result}
                    </span>
                  </div>
                  {probe?.error ? (
                    <p className="text-destructive mt-1 max-h-32 overflow-y-auto text-sm break-words">{probe.error}</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <p className="text-muted-foreground border-t pt-4">这个渠道还没有模型。</p>
      )}
      <Field
        label="手动添加，一行一个"
        hint="用户调用的名称和供应商的不同时，写成“名称 = 供应商模型”。不同渠道用相同的名称，才能互相切换。"
      >
        {(id) => (
          <Textarea
            id={id}
            rows={4}
            spellCheck={false}
            placeholder={"gpt-4o\nclaude-sonnet = claude-sonnet-4-5"}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        )}
      </Field>
    </SheetForm>
  );
}
