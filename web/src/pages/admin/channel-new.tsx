/** Adding a channel: how to reach it, which of its models to sell, and in which group. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checks } from "@/components/ui/checks";
import { Select } from "@/components/ui/select";
import { Sheet, useSheet } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/cn.ts";
import { actions, type Channel, queries } from "@/lib/data";
import { count } from "@/lib/format";
import { modelLines } from "@/lib/models.ts";
import { Field, fieldLegend, Notice, TextField } from "@/ui/basics";
import { SheetForm } from "@/ui/dialog";
import { Icon, IconField } from "@/ui/icon";
import { ratioText, Tags } from "../group-parts";
import { RatioField } from "./group-fields.tsx";
import { tagsOf } from "./group-sheet.tsx";
import { ModelLines } from "./model-parts.tsx";
import { useIconArt } from "./icon-art.ts";
import { PriceExample } from "./price-example.tsx";
import { iconOf, OTHER, providerOptions, RELAY } from "./providers.ts";

const steps = ["连接", "模型", "分组"] as const;
const NEW = "new";

export function NewChannel({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [id, setId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [icon, setIcon] = useState(iconOf(RELAY));
  const art = useIconArt(icon, name);
  const top = useRef<HTMLOListElement>(null);
  // The steps differ in length, and each one is read from its top.
  useEffect(() => {
    top.current?.scrollIntoView({ block: "center" });
  }, [step]);
  const channel = useQuery(queries.channels()).data?.find((other) => other.id === id);
  return (
    <Sheet title="添加渠道" art={art} artHeight={104} onClose={onClose}>
      <ol ref={top} className="mb-5 grid grid-cols-3 gap-2">
        {steps.map((text, index) => (
          <li
            key={text}
            aria-current={index === step ? "step" : undefined}
            className={cn(
              "border-t-[3px] pt-2 text-[15px] transition-colors duration-500",
              index <= step ? "border-brand" : "border-accent text-muted-foreground",
              index === step && "font-semibold",
            )}
          >
            {index + 1} {text}
          </li>
        ))}
      </ol>
      {step === 0 ? (
        <Connect
          name={name}
          icon={icon}
          onName={setName}
          onIcon={setIcon}
          onMade={(made) => {
            setId(made);
            setStep(1);
          }}
        />
      ) : null}
      {step === 1 && channel ? <Pick channel={channel} onDone={() => setStep(2)} /> : null}
      {step === 2 && channel ? <Sell channel={channel} /> : null}
    </Sheet>
  );
}

function Connect({
  name,
  icon,
  onName,
  onIcon,
  onMade,
}: {
  name: string;
  icon: string;
  onName: (name: string) => void;
  onIcon: (icon: string) => void;
  onMade: (id: string) => void;
}) {
  const client = useQueryClient();
  const [provider, setProvider] = useState<string>(RELAY);
  const [code, setCode] = useState("");
  const [touched, setTouched] = useState(false);
  const [key, setKey] = useState("");
  const [address, setAddress] = useState("");
  const relay = provider === RELAY;
  return (
    <SheetForm
      submit="下一步"
      keepOpen
      onSubmit={async () => {
        const made = await actions.createChannel({
          name: name.trim(),
          icon: icon.trim(),
          key: key || undefined,
          address: address.trim() || undefined,
          provider: relay ? "openai" : provider === OTHER ? code.trim() : provider,
          rules: { weight: 100, rpm: null, tpm: null, timeout: null, cooldown: null },
        });
        await client.invalidateQueries({ queryKey: ["channels"] });
        onMade(made.id);
      }}
    >
      <Field label="接口">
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
          hint="LiteLLM 供应商代号，例如 perplexity。"
          required
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
      ) : null}
      <TextField
        label={relay ? "接口地址" : "接口地址（可选）"}
        hint={relay ? "通常以 /v1 结尾。" : undefined}
        type="url"
        required={relay}
        placeholder="https://"
        value={address}
        onChange={(event) => setAddress(event.target.value)}
      />
      <TextField
        label="密钥"
        hint="加密保存，不再显示。"
        placeholder="sk-…"
        type="password"
        autoComplete="off"
        required={!address.trim()}
        value={key}
        onChange={(event) => setKey(event.target.value)}
      />
      <TextField
        label="名称（仅管理员可见）"
        placeholder="例如：DeepSeek 中转"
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
    </SheetForm>
  );
}

function Pick({ channel, onDone }: { channel: Channel; onDone: () => void }) {
  const client = useQueryClient();
  const offered = useQuery({
    queryKey: ["offered", channel.id],
    queryFn: () => actions.offeredModels(channel.id),
    // Once is enough. A provider that does not answer would hold up every save in this sheet.
    enabled: ({ state }) => state.status === "pending",
    retry: false,
  });
  const [chosen, setChosen] = useState<readonly string[] | null>(null);
  const [typed, setTyped] = useState("");
  const byHand = modelLines(typed);
  const [follow, setFollow] = useState(true);
  const items = offered.data ?? [];
  // A model without a price would be free, so it waits until the administrator asks for it.
  const picked = chosen ?? items.filter((item) => item.priced).map((item) => item.target);
  const all = picked.length === items.length;
  return (
    <SheetForm
      submit={`添加 ${count(picked.length + byHand.length)} 个模型`}
      disabled={picked.length + byHand.length === 0}
      keepOpen
      onSubmit={async () => {
        await actions.addChannelModels(channel.id, [...picked.map((target) => ({ name: target, target })), ...byHand]);
        if (follow && items.length > 0) await actions.followProvider(channel.id, true);
        await client.invalidateQueries();
        onDone();
      }}
    >
      {offered.error ? <Notice tone="bad">{offered.error.message}</Notice> : null}
      {offered.isError ? <Correct channel={channel} onDone={() => offered.refetch()} /> : null}
      {offered.isPending ? <p className="text-muted-foreground">正在读取模型列表。</p> : null}
      {items.length > 0 ? (
        <>
          <div className="flex min-h-10 items-center justify-between gap-3">
            <span>读到 {count(items.length)} 个模型</span>
            <Button variant="ghost" size="sm" onClick={() => setChosen(all ? [] : items.map((item) => item.target))}>
              {all ? "取消全选" : "全选"}
            </Button>
          </div>
          <Checks
            label="模型"
            values={picked}
            options={items.map(({ target, priced }) => ({
              value: target,
              text: target,
              note: priced ? undefined : "没有官方价",
            }))}
            onChange={setChosen}
          />
          <label className="flex min-h-[62px] items-center justify-between gap-4 border-t py-2 leading-snug">
            <span>
              自动更新
              <span className="text-muted-foreground block text-sm">自动添加新模型，停用下架模型</span>
            </span>
            <Switch checked={follow} aria-label="自动更新" onCheckedChange={setFollow} />
          </label>
        </>
      ) : null}
      {offered.isError || offered.data?.length === 0 ? <ModelLines value={typed} onChange={setTyped} /> : null}
    </SheetForm>
  );
}

/** Mostly the address or the key was mistyped. */
function Correct({ channel, onDone }: { channel: Channel; onDone: () => Promise<unknown> }) {
  const client = useQueryClient();
  const [address, setAddress] = useState(channel.address ?? "");
  const [key, setKey] = useState("");
  const retry = useMutation({
    mutationFn: async () => {
      const { name, icon, rules } = channel;
      await actions.updateChannel(channel.id, {
        name,
        icon,
        rules,
        key: key || undefined,
        address: address.trim() || undefined,
      });
      await client.invalidateQueries({ queryKey: ["channels"] });
      await onDone();
    },
  });
  return (
    <>
      <TextField label="接口地址" type="url" value={address} onChange={(event) => setAddress(event.target.value)} />
      <TextField
        label="密钥"
        hint="留空则不修改。"
        type="password"
        autoComplete="off"
        value={key}
        onChange={(event) => setKey(event.target.value)}
      />
      {retry.error ? <Notice tone="bad">{retry.error.message}</Notice> : null}
      <Button variant="secondary" busy={retry.isPending} onClick={() => retry.mutate()}>
        重新读取
      </Button>
    </>
  );
}

/** Without a group nobody can use the channel, so the last step puts it into one. */
function Sell({ channel }: { channel: Channel }) {
  const client = useQueryClient();
  const toast = useToast();
  const { close } = useSheet();
  const groups = useQuery(queries.groups()).data?.items ?? [];
  const [into, setInto] = useState<string>(groups.length > 0 ? "" : NEW);
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("");
  const [ratio, setRatio] = useState("1");
  const group = groups.find((other) => other.id === into);
  const save = useMutation({
    mutationFn: async () => {
      if (group) await actions.updateGroup({ ...group, channels: [...group.channels, channel.id] });
      else
        await actions.createGroup({
          name: name.trim(),
          icon,
          note: "",
          ratio: Number(ratio) || 0,
          channels: [channel.id],
          together: [],
          enabled: true,
          selectable: true,
          automatic: true,
          members: [],
        });
      await client.invalidateQueries();
    },
    onSuccess: () => {
      toast(`${channel.name} 已接入，用户可以调用`);
      close();
    },
  });
  return (
    <SheetForm submit="完成" disabled={into === ""} keepOpen onSubmit={() => save.mutateAsync()}>
      <div className="flex items-center justify-between gap-4">
        <span>{count(channel.models.length)} 个模型</span>
        <Tags tags={tagsOf([channel], [channel.id])} named />
      </div>
      <fieldset>
        <legend className={fieldLegend}>放进哪个分组</legend>
        <Checks
          label="分组"
          values={[into]}
          options={[
            ...groups.map((other) => ({
              value: other.id,
              text: other.name,
              note: ratioText(other.ratio),
              icon: <Icon icon={other.icon} name={other.name} />,
            })),
            { value: NEW, text: "新建分组", note: "单独定价", icon: <Icon icon="+" name="新建" /> },
          ]}
          onChange={(values) => setInto(values.at(-1) ?? into)}
        />
      </fieldset>
      {into === NEW ? (
        <>
          <TextField
            label="分组名称（用户可见）"
            placeholder="例如：实惠"
            required
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <RatioField value={ratio} onChange={setRatio} />
        </>
      ) : null}
      {into ? <PriceExample channels={[channel.id]} ratio={group?.ratio ?? (Number(ratio) || 0)} /> : null}
      {into === NEW ? <IconField value={icon} name={name || "分组"} onChange={setIcon} /> : null}
    </SheetForm>
  );
}
