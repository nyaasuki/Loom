/** Everything that can be changed about a channel. */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SureButton } from "@/components/sure-button";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Danger, Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { Glyph } from "@/dots/glyph.tsx";
import { cn } from "@/lib/cn.ts";
import { actions, type Channel } from "@/lib/data";
import { count } from "@/lib/format";
import { modelLines } from "@/lib/models.ts";
import { Field, TextField } from "@/ui/basics";
import { SheetForm } from "@/ui/dialog";
import { IconField } from "@/ui/icon";
import { asLimit, limitText } from "../pickers";
import { PlainPulse, probeText, useProbes } from "./model-parts";
import { Upstream } from "./channel-upstream";
import { useIconArt } from "./icon-art.ts";
import { NewChannel } from "./channel-new.tsx";
import { linkText } from "./providers.ts";

const tabs = [
  ["rules", "设置"],
  ["models", "模型"],
] as const;

export function ChannelSheet({
  channel,
  start = "rules",
  onClose,
}: {
  channel: Channel | undefined;
  start?: "rules" | "models";
  onClose: () => void;
}) {
  const [tab, setTab] = useState<(typeof tabs)[number][0]>(start);
  const [name, setName] = useState(channel?.name ?? "");
  const [icon, setIcon] = useState(channel?.icon ?? "");
  const art = useIconArt(icon, name);
  if (!channel) return <NewChannel onClose={onClose} />;
  return (
    <Sheet title={channel.name} lead={linkText(channel)} art={art} artHeight={104} onClose={onClose}>
      <Segmented label="设置内容" value={tab} options={tabs} onChange={setTab} className="mb-5" />
      {tab === "models" ? (
        <Models channel={channel} />
      ) : (
        <Rules channel={channel} name={name} icon={icon} onName={setName} onIcon={setIcon} />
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
}: {
  channel: Channel;
  name: string;
  icon: string;
  onName: (name: string) => void;
  onIcon: (icon: string) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [key, setKey] = useState("");
  const [address, setAddress] = useState(channel.address ?? "");
  const [priority, setPriority] = useState(String(channel.rules.priority));
  const [weight, setWeight] = useState(String(channel.rules.weight));
  const [caps, setCaps] = useState(() => ({
    rpm: limitText(channel.rules.rpm),
    tpm: limitText(channel.rules.tpm),
    timeout: limitText(channel.rules.timeout),
    cooldown: limitText(channel.rules.cooldown),
  }));
  return (
    <SheetForm
      submit="保存"
      done="渠道已保存"
      onSubmit={() =>
        actions.updateChannel(channel.id, {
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
        })
      }
      after={
        <Danger
          text="删除渠道"
          action="删除渠道"
          question={`${count(channel.models.length)} 个模型和供应商密钥将一并删除，不可恢复。`}
          onConfirm={async () => {
            await actions.deleteChannel(channel.id);
            await client.invalidateQueries();
            toast("渠道已删除");
          }}
        />
      }
    >
      <TextField
        label="名称（仅管理员可见）"
        placeholder="例如：官方直连"
        required
        maxLength={60}
        value={name}
        onChange={(event) => onName(event.target.value)}
      />
      <IconField value={icon} name={name || "渠道"} onChange={onIcon} />
      <TextField
        label="接口地址"
        type="url"
        placeholder="https://"
        value={address}
        onChange={(event) => setAddress(event.target.value)}
      />
      <TextField
        label="供应商密钥"
        placeholder={channel.key_hint ? "已保存，留空则不修改" : "sk-…"}
        type="password"
        autoComplete="off"
        value={key}
        onChange={(event) => setKey(event.target.value)}
      />
      <details className="group/more border-t pt-3">
        <summary className="text-muted-foreground flex min-h-11 cursor-pointer list-none items-center justify-between">
          限速与分流
          <Glyph mark="chevron" size={14} className="transition-transform group-open/more:rotate-180" />
        </summary>
        <div className="mt-2 grid grid-cols-2 gap-4">
          <TextField
            label="优先级"
            hint="数字小的优先"
            type="number"
            min="1"
            max="100"
            required
            value={priority}
            onChange={(event) => setPriority(event.target.value)}
          />
          <TextField
            label="权重"
            hint="同优先级按权重分配"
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
      </details>
    </SheetForm>
  );
}

const pausedText = (reason: string | null) =>
  reason === "gone" ? "上游已下架，已停用" : reason === "unpriced" ? "没有价格，已停用。定价后自动启用" : "已停用";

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
        <p className="text-muted-foreground border-t pt-4">还没有模型。</p>
      )}
      <Field label="手动添加（每行一个）" hint="名称不同时写成“名称 = 供应商模型”。同名模型可跨渠道切换。">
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
