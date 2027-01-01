import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { lazy, type ReactNode, Suspense, useMemo, useRef, useState } from "react";
import { LiveList } from "@/components/live-list";
import { Rolling } from "@/components/rolling";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { field } from "@/dots/field.ts";
import { Glyph } from "@/dots/glyph.tsx";
import { Stage } from "@/dots/stage.tsx";
import { useEvery } from "@/dots/use-field.ts";
import { type Overview, queries, type Request, type Traffic, type User } from "@/lib/data";
import { count, money, userLabel } from "@/lib/format";
import { useLive } from "@/lib/live.ts";
import { figure } from "@/pictures/figure.ts";
import { type Caller, Flow, NAMED, type Target, traffic } from "@/pictures/traffic.ts";
import { Page, Panel } from "@/ui/basics";
import { LoadError } from "@/ui/table";
import { type Telling, useModels, useSpendTelling } from "../spend-parts";

const TopUp = lazy(() => import("./top-up").then((module) => ({ default: module.TopUp })));

const views = [
  ["balance", "余额"],
  ["7", "7 天"],
  ["30", "30 天"],
  ["models", "模型"],
  ["traffic", "流量"],
] as const;
type View = (typeof views)[number][0];

const personName = (person: { user_id: string | null; user_email: string | null; user_alias: string | null }) =>
  person.user_alias ?? person.user_email?.split("@")[0] ?? userLabel(person.user_id) ?? "没有绑定用户";

function tellBalance(data: Overview): Telling {
  const value = money(data.available);
  return {
    title: (
      <>
        用户还有 <Rolling>{value}</Rolling> 可用。
      </>
    ),
    lead: `${count(data.users)} 位用户一共花了 ${money(data.spend)}，${
      data.low_balance_users > 0 ? `${count(data.low_balance_users)} 位该充值了` : "没有人低于提醒线"
    }。`,
    label: `用户可用余额合计 ${value}`,
    draw: figure(value),
  };
}

const OTHER = "";

function tellTraffic(data: Traffic, models: readonly string[], flow: Flow): Telling {
  if (data.items.length === 0)
    return {
      title: "今天还没有请求。",
      lead: "有人调用模型时，请求会从左边流过 Loom，到右边的模型。",
      label: "今天没有请求",
      draw: figure("0", "soft"),
    };
  const callers = data.items.map((person): Caller => {
    const out = person.available !== null && person.available <= 0;
    const left = person.available === null ? "不限额度" : out ? "余额用完了" : `还剩 ${money(person.available)}`;
    const name = personName(person);
    return { id: person.user_id ?? "", name, out, tip: `${name}　今天花了 ${money(person.spend)}，${left}` };
  });
  const strong = (text: string) => <b className="text-foreground font-semibold">{text}</b>;
  const targets: Target[] = models.slice(0, 5).map((model) => ({ id: model, label: strong(model) }));
  if (models.length > 5) targets.push({ id: OTHER, label: "其他模型" });
  const many = callers.length > NAMED;
  return {
    title: many ? `今天有 ${count(data.users)} 个人在用。` : "请求正在流过 Loom。",
    lead: many
      ? "每个点是一个人，越靠近 Loom 用得越多，红点的余额已经用完。"
      : `今天 ${count(data.requests)} 次请求，花了 ${money(data.spend)}。每个光点是一次调用，失败的会停在中间。`,
    label: `今天 ${count(data.users)} 位用户到模型的实时请求`,
    draw: traffic(callers, targets, flow),
  };
}

type Tag = { key: number; x: number; y: number; text: string; bad: boolean };

export function AdminOverview() {
  const client = useQueryClient();
  const [view, setView] = useState<View>("balance");
  const [paying, setPaying] = useState<User | null>(null);
  const [tags, setTags] = useState<readonly Tag[]>([]);
  const flow = useRef<Flow>(null);
  flow.current ??= new Flow();
  const [since] = useState(() => new Date(new Date().setHours(0, 0, 0, 0)).toISOString());
  const overview = useQuery(queries.overview());
  const today = useQuery({ ...queries.traffic(since), enabled: view === "traffic" });
  const week = useModels("all", 7, view === "traffic").models;
  const spend = useSpendTelling("all", view === "7" ? 7 : 30, view === "models", view === "models" || Number(view) > 0);

  // The picture is only drawn again when someone new calls, not for every cent that is spent.
  const people = today.data?.items.map((item) => `${item.user_id}${(item.available ?? 1) <= 0}`).join();
  const models = useMemo(() => week?.flatMap((model) => (model.name ? [model.name] : [])) ?? [], [week]);
  const modelNames = models.join();
  const flowTelling = useMemo(
    () => (today.data && week ? tellTraffic(today.data, models, flow.current!) : null),
    [people, modelNames, week === undefined],
  );
  const balanceTelling = useMemo(() => (overview.data ? tellBalance(overview.data) : null), [overview.data]);
  const waiting: Telling = { title: "概览", lead: "。正在读取。", label: "正在读取", draw: null };
  const telling = (view === "balance" ? balanceTelling : view === "traffic" ? flowTelling : spend.telling) ?? waiting;

  const stale = useRef(false);
  const tagged = useRef(0);
  const arrive = (item: Request) => {
    stale.current = true;
    if (view === "balance") {
      const stage = document.querySelector("[data-slot=stage]");
      if (stage && !item.failed) field.ringOn(stage);
      return;
    }
    if (view !== "traffic" || !flow.current) return;
    const from = item.user_id ?? "";
    const now = performance.now();
    flow.current.send(from, models.slice(0, 5).includes(item.model ?? "") ? item.model! : OTHER, item.failed, now);
    const spot = flow.current.spot(from);
    if (!spot || now - tagged.current < 800) return;
    tagged.current = now;
    const tag = { key: now, x: spot[0], y: spot[1], text: personName(item), bad: item.failed };
    setTags((before) => [...before, tag]);
    setTimeout(() => setTags((before) => before.filter((other) => other !== tag)), 1480);
  };
  const items = useLive("all", 7, arrive);
  useEvery(6000, () => {
    if (!stale.current) return;
    stale.current = false;
    for (const key of ["overview", "traffic", "activity"]) void client.invalidateQueries({ queryKey: [key] });
  });
  const error = overview.error ?? today.error ?? spend.error;
  return (
    <Page
      title={telling.title}
      lead={telling.lead}
      actions={<Segmented label="点阵显示的内容" value={view} options={views} onChange={setView} />}
    >
      {error ? <LoadError error={error} /> : null}
      <Stage
        label={telling.label}
        draw={telling.draw}
        flight={{ ms: 1000, spread: 450 }}
        className={view === "balance" ? "max-md:h-[220px]" : undefined}
      >
        {view === "traffic"
          ? tags.map((tag) => (
              <span
                key={tag.key}
                className={`pointer-events-none absolute z-[3] -translate-x-1/2 animate-[tag_1500ms_var(--ease-out)_forwards] rounded-full px-3 py-0.5 text-sm whitespace-nowrap ${
                  tag.bad ? "bg-destructive text-destructive-foreground" : "bg-primary text-primary-foreground"
                }`}
                style={{ left: tag.x, top: tag.y < 42 ? tag.y + 12 : tag.y - 36 }}
              >
                {tag.text}
              </span>
            ))
          : null}
      </Stage>
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel
          title={
            <>
              实时请求 <Beat />
            </>
          }
        >
          <LiveList
            items={items}
            empty="最近一天没有请求。有人调用模型后，几秒内就会出现在这里。"
            title={(item) => (
              <>
                <b className="font-semibold">{personName(item)}</b>
                <span className="ml-3">{item.model ?? "未知模型"}</span>
              </>
            )}
          />
        </Panel>
        <Panel title="需要处理">{overview.data ? <ToDo data={overview.data} onPay={setPaying} /> : null}</Panel>
      </div>
      {paying ? (
        <Suspense>
          <TopUp users={[paying]} onClose={() => setPaying(null)} />
        </Suspense>
      ) : null}
    </Page>
  );
}

/** A dot that beats while requests are being followed. */
function Beat() {
  const [wide, setWide] = useState(false);
  useEvery(1100, () => setWide((before) => !before));
  return (
    <span className="text-brand">
      <Glyph mark={wide ? "pulseWide" : "pulse"} size={16} />
    </span>
  );
}

function ToDo({ data, onPay }: { data: Overview; onPay: (user: User) => void }) {
  const low = useQuery({
    ...queries.users({ page: 1, show: "low" }),
    enabled: data.low_balance_users > 0,
  }).data?.items;
  const { gaps } = data;
  const rows: { key: string; title: string; note: string; action: ReactNode }[] = [];
  const open = (to: string, text: string) => (
    <Button variant="secondary" size="sm" className="bg-card" asChild>
      <Link to={to}>{text}</Link>
    </Button>
  );
  if (data.low_balance_users > 0)
    for (const user of low?.slice(0, 3) ?? []) {
      const name = personName(user);
      const out = (user.available ?? 0) <= 0;
      rows.push({
        key: user.user_id,
        title: out ? `${name} 的余额用完了` : `${name} 只剩 ${money(user.available)}`,
        note: out
          ? "新的请求会被拒绝"
          : `低于提醒线 ${money(user.low_balance_threshold ?? data.low_balance_threshold)}`,
        action: (
          <Button
            variant="secondary"
            size="sm"
            className="bg-card"
            aria-label={`给 ${name} 充值`}
            onClick={() => onPay(user)}
          >
            充值
          </Button>
        ),
      });
    }
  if (data.low_balance_users > 3)
    rows.push({
      key: "low",
      title: `还有 ${count(data.low_balance_users - 3)} 位用户余额不足`,
      note: "可以一次给多人充值",
      action: open("/admin/users", "查看"),
    });
  if (gaps.ownerless_keys > 0)
    rows.push({
      key: "keys",
      title: `${count(gaps.ownerless_keys)} 个密钥没有绑定用户`,
      note: "花费不从任何人的余额扣除",
      action: open("/admin/keys", "绑定"),
    });
  if (gaps.unpriced_models.length > 0 && !gaps.unpriced_models_refused)
    rows.push({
      key: "models",
      title: `${gaps.unpriced_models.slice(0, 2).join("、")}${gaps.unpriced_models.length > 2 ? ` 等 ${gaps.unpriced_models.length} 个模型` : ""} 没有价格`,
      note: "调用时不扣余额，可以设置价格或拒绝调用",
      action: open("/admin/models", "设置"),
    });
  if (gaps.team_keys_skip_balance)
    rows.push({
      key: "teams",
      title: "团队密钥不受用户余额限制",
      note: "在代理配置的 general_settings 里把 apply_user_budget_to_team_keys 设为 true",
      action: null,
    });
  if (rows.length === 0)
    return (
      <p className="text-muted-foreground flex items-center gap-3 border-t py-5">
        <Glyph mark="check" size={16} className="text-brand" />
        没有要处理的事。
      </p>
    );
  return (
    <ul>
      {rows.map(({ key, title, note, action }) => (
        <li key={key} className="grid min-h-[62px] grid-cols-[auto_1fr_auto] items-center gap-3 border-t py-2">
          <span className="text-destructive">
            <Glyph mark="warn" size={16} />
          </span>
          <span className="min-w-0 leading-snug">
            <b className="font-semibold">{title}</b>
            <span className="text-muted-foreground block text-sm">{note}</span>
          </span>
          {action}
        </li>
      ))}
    </ul>
  );
}
