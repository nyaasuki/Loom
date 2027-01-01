/** Requests over time, and the way each one took. Both consoles use it. */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { PersonSelect } from "@/components/person-select";
import { failureText } from "@/components/live-list";
import { type Named, resultText, Way } from "@/components/way";
import { Chip } from "@/components/ui/checks";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Glyph } from "@/dots/glyph.tsx";
import { shapeOf } from "@/dots/patterns.ts";
import { Stage } from "@/dots/stage.tsx";
import { useEvery, useScene, useSize } from "@/dots/use-field.ts";
import { translate } from "@/lib/api.ts";
import { cn } from "@/lib/cn.ts";
import { queries, type Request, type RequestFilter, type Scope, type Stop, type TimePart } from "@/lib/data";
import { clock, count, money, userLabel, when } from "@/lib/format";
import { useLive } from "@/lib/live.ts";
import { currentSession } from "@/lib/session.ts";
import { type Pile, requestsPerDot, wall } from "@/pictures/wall.ts";
import { tracePicture } from "@/pictures/trace.ts";
import { Notice, Page } from "@/ui/basics";
import { iconDots, markDots, useIconDots } from "@/ui/icon-dots.ts";
import { Loading, LoadError, Pages } from "@/ui/table";
import { ratioText, useGroups } from "./group-parts";
import { useModelNames } from "./pickers";

const spans = [
  ["1", "24 小时"],
  ["7", "7 天"],
  ["30", "30 天"],
] as const;
type Span = (typeof spans)[number][0];
const PARTS: Record<Span, number> = { "1": 24, "7": 28, "30": 30 };
const DAY = 86_400_000;

const two = (value: number) => String(value).padStart(2, "0");

function pilesOf(parts: readonly TimePart[], moved: readonly TimePart[] | undefined, span: Span): Pile[] {
  return parts.map((part, index) => {
    const at = new Date(part.at);
    const day = `${at.getMonth() + 1}/${at.getDate()}`;
    const hour = `${two(at.getHours())}:${two(at.getMinutes())}`;
    const others = moved?.[index];
    const facts = [
      `${count(part.requests)} 次请求`,
      part.moved > 0 ? `${count(part.moved)} 次换过分组` : null,
      part.failed > 0 ? `${count(part.failed)} 次失败` : null,
      money(part.spend),
    ].filter(Boolean);
    return {
      total: part.requests,
      failed: part.failed,
      // A request can be moved and still fail. Its dot is red then.
      moved: others ? others.requests - others.failed : 0,
      label: span === "1" ? hour : day,
      tip: `${span === "1" ? hour : `${day} ${hour}`} 起　${facts.join("，")}`,
    };
  });
}

export function Logs({
  scope,
  userId = "",
  onUser,
}: {
  scope: Scope;
  /** Administrators can look at one user. */
  userId?: string;
  onUser?: (userId: string) => void;
}) {
  const session = currentSession();
  const [span, setSpan] = useState<Span>("1");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [moved, setMoved] = useState(false);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [until, setUntil] = useState(() => new Date());
  const [open, setOpen] = useState<string | null>(null);
  const filter = useMemo(
    (): RequestFilter => ({
      since: new Date(until.getTime() - Number(span) * DAY).toISOString(),
      until: until.toISOString(),
      ...(model ? { model } : {}),
      ...(key ? { key } : {}),
      ...(userId ? { user_id: userId } : {}),
      ...(moved ? { moved: true as const } : {}),
      ...(failed ? { result: "failed" as const } : {}),
    }),
    [until, span, model, key, userId, moved, failed],
  );
  const kept = { placeholderData: keepPreviousData };
  const list = useQuery({ ...queries.requests(scope, filter, page), ...kept });
  const time = useQuery({ ...queries.requestsOverTime(scope, filter, PARTS[span]), ...kept });
  const movedTime = useQuery({ ...queries.requestsOverTime(scope, { ...filter, moved: true }, PARTS[span]), ...kept });
  const { groups } = useGroups(scope === "all");
  const models = useModelNames(scope === "all");
  const owner = scope === "mine" ? session?.userId : userId || undefined;
  const team = scope === "mine" || scope === "all" ? null : scope.slice(5);
  const ownKeys = useQuery({ ...queries.keys({ page: 1, userId: owner }), enabled: !team && owner !== undefined });
  const teamKeys = useQuery({ ...queries.teamKeys(team ?? ""), enabled: team !== null });
  const keys = team ? teamKeys.data : ownKeys.data?.keys;

  // New requests move the end of the range along, but only while the first page is open.
  const arrived = useRef(false);
  useLive(scope, 1, () => (arrived.current = true));
  useEvery(5000, () => {
    if (!arrived.current || page > 1 || open) return;
    arrived.current = false;
    setUntil(new Date());
  });

  const piles = useMemo(
    () => (time.data ? pilesOf(time.data, movedTime.data, span) : null),
    [time.data, movedTime.data, span],
  );
  const draw = useMemo(
    () => (piles ? wall(piles, window.innerWidth < 700 ? (span === "1" ? 6 : 8) : span === "30" ? 5 : 4) : null),
    [piles, span],
  );
  const sum = (field: "requests" | "failed" | "moved" | "spend") =>
    time.data?.reduce((total, part) => total + part[field], 0) ?? 0;
  const per = piles ? requestsPerDot(piles) : 1;
  const filtered = Boolean(model || key || moved || failed || userId);
  const change =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setPage(1);
      setOpen(null);
      setUntil(new Date());
    };
  const range = `最近 ${span === "1" ? "24 小时" : `${span} 天`}`;
  const title = !time.data ? "日志" : `${range}有 ${count(sum("requests"))} 次请求。`;
  const lead = !time.data
    ? "，正在读取。"
    : sum("requests") === 0
      ? filtered
        ? "换一个筛选条件试试。"
        : "用密钥调用一次模型，几秒后就会出现在这里。"
      : [
          sum("moved") > 0 ? `${count(sum("moved"))} 次自动换了分组` : null,
          sum("failed") > 0 ? `${count(sum("failed"))} 次失败` : "没有失败",
          `花了 ${money(sum("spend"))}。`,
        ]
          .filter(Boolean)
          .join("，");
  const error = list.error ?? time.error;
  return (
    <Page
      title={title}
      lead={lead}
      actions={<Segmented label="时间范围" value={span} options={spans} onChange={change(setSpan)} />}
    >
      {error ? <LoadError error={error} /> : null}
      <Stage
        label={`${title}${lead}`}
        draw={draw}
        flight={{ ms: 800, spread: 300 }}
        className="h-[clamp(220px,34vh,320px)]"
      />
      <div className="flex flex-wrap items-center gap-2.5">
        <Select
          label="模型"
          className="min-h-11"
          value={model}
          options={[{ value: "", text: "全部模型" }, ...models.map((name) => ({ value: name, text: name }))]}
          onChange={change(setModel)}
        />
        {onUser ? (
          <PersonSelect
            label="用户"
            none="全部用户"
            className="min-h-11"
            value={userId}
            onChange={(next) => {
              change(setKey)("");
              onUser(next);
            }}
          />
        ) : null}
        {owner === undefined && !team ? null : (
          <Select
            label="密钥"
            className="min-h-11"
            value={key}
            options={[
              { value: "", text: "全部密钥" },
              ...(keys ?? []).map((item) => ({
                value: item.token,
                text: item.key_alias ?? item.key_name ?? "未命名",
              })),
            ]}
            onChange={change(setKey)}
          />
        )}
        <Chip pressed={moved} onPress={change(setMoved)}>
          换过分组
        </Chip>
        <Chip pressed={failed} tone="destructive" onPress={change(setFailed)}>
          只看失败
        </Chip>
        <span className="text-muted-foreground ml-auto text-[15px] max-md:w-full">
          一个点是{per > 1 ? ` ${count(per)} 次` : "一次"}请求，蓝点换过分组，红点失败了
        </span>
      </div>
      {list.data ? (
        <div className={cn("transition-opacity", list.isPlaceholderData && "opacity-60")}>
          <div
            aria-hidden="true"
            className={cn("text-muted-foreground grid gap-x-[18px] pb-2 text-sm max-lg:hidden", gridOf(scope))}
          >
            <span />
            <span>时间</span>
            {scope === "mine" ? null : <span>用户</span>}
            <span>模型</span>
            <span>密钥</span>
            <span>走向</span>
            <span className="text-right">Tokens</span>
            <span className="text-right">用时</span>
            <span className="text-right">花费</span>
          </div>
          <ul>
            {list.data.items.map((item, index) => (
              <Row
                key={item.id}
                item={item}
                index={index}
                scope={scope}
                groups={groups}
                open={open === item.id}
                onToggle={() => setOpen(open === item.id ? null : item.id)}
              />
            ))}
          </ul>
          {list.data.items.length === 0 ? (
            <p className="text-muted-foreground border-t py-10">
              {filtered ? "没有符合条件的请求。" : "这段时间没有请求。"}
            </p>
          ) : null}
          <Pages
            page={page}
            total={list.data.total}
            onPage={(next) => {
              setPage(next);
              setOpen(null);
            }}
          />
        </div>
      ) : error ? null : (
        <Loading />
      )}
    </Page>
  );
}

const gridOf = (scope: Scope) =>
  scope === "mine"
    ? "lg:grid-cols-[20px_120px_1.1fr_0.9fr_1.6fr_124px_76px_90px]"
    : "lg:grid-cols-[20px_120px_0.9fr_1fr_0.9fr_1.5fr_116px_70px_90px]";

const seconds = (value: number | null) =>
  value === null ? "未知" : value < 1 ? `${Math.round(value * 1000)} 毫秒` : `${value.toFixed(1)} 秒`;
const ownerOf = (item: Request) =>
  item.user_alias ?? item.user_email?.split("@")[0] ?? userLabel(item.user_id ?? null) ?? "未绑定";

function Row({
  item,
  index,
  scope,
  groups,
  open,
  onToggle,
}: {
  item: Request;
  index: number;
  scope: Scope;
  groups: readonly Named[] | undefined;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <li
      className={cn(
        "rise border-t transition-colors",
        open && "bg-secondary -mx-4 rounded-[20px] border-transparent px-4",
      )}
      style={{ "--i": Math.min(index, 12) / 2 }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${when(item.at)}，${item.model ?? "未知模型"}，${item.failed ? "失败" : "成功"}，查看详情`}
        className={cn(
          "grid min-h-[58px] w-full items-center gap-x-[18px] gap-y-0.5 py-2 text-left leading-snug max-lg:grid-cols-[20px_minmax(0,1fr)_auto]",
          gridOf(scope),
        )}
        onClick={onToggle}
      >
        <Glyph
          mark={item.failed ? "cross" : "check"}
          size={15}
          className={item.failed ? "text-destructive" : "text-brand"}
        />
        <span className="max-lg:text-muted-foreground max-lg:col-start-2 max-lg:row-start-2 max-lg:text-sm">
          {clock(item.at)}
          {scope === "mine" ? null : <span className="lg:hidden">，{ownerOf(item)}</span>}
        </span>
        {scope === "mine" ? null : <span className="truncate max-lg:hidden">{ownerOf(item)}</span>}
        <b className="truncate font-semibold max-lg:col-start-2 max-lg:row-start-1">{item.model ?? "未知模型"}</b>
        <span className="text-muted-foreground min-w-0 leading-snug max-lg:hidden">
          <span className="block truncate">{item.key_alias ?? "未命名"}</span>
          {item.team_name && !scope.startsWith("team:") ? (
            <span className="block truncate text-sm">{item.team_name} 付</span>
          ) : null}
        </span>
        <span className="min-w-0 max-lg:col-start-3 max-lg:row-start-2 max-lg:justify-self-end">
          <span className="max-lg:hidden">
            <Way item={item} groups={groups} />
          </span>
          <span className="lg:hidden">
            <Way item={item} groups={groups} named={false} />
          </span>
        </span>
        <span className="text-muted-foreground text-right text-[15px] max-lg:hidden">
          {count(item.prompt_tokens)} / {count(item.completion_tokens)}
        </span>
        <span className="text-muted-foreground text-right text-[15px] max-lg:hidden">{seconds(item.seconds)}</span>
        <span
          className={cn(
            "text-right font-semibold max-lg:col-start-3 max-lg:row-start-1",
            item.failed && "text-destructive",
          )}
        >
          {item.failed ? failureText(item) : money(item.spend)}
        </span>
      </button>
      {open ? <Detail item={item} scope={scope} groups={groups} /> : null}
    </li>
  );
}

type Leg = { stop: Stop; tries: Stop[] };
/** Steps in a row through the same group belong together. */
function legsOf(steps: readonly Stop[]): Leg[] {
  const legs: Leg[] = [];
  for (const step of steps) {
    const last = legs.at(-1);
    if (last && last.stop.group === step.group && last.stop.model === step.model) {
      last.tries.push(step);
      last.stop = step;
    } else legs.push({ stop: step, tries: [step] });
  }
  return legs;
}

function Detail({ item, scope, groups }: { item: Request; scope: Scope; groups: readonly Named[] | undefined }) {
  const facts: readonly (readonly [string, string | null])[] = [
    ["请求编号", item.id],
    ["时间", when(item.at)],
    ["用户", scope === "mine" ? null : item.user_email ?? item.user_alias ?? userLabel(item.user_id ?? null)],
    ["密钥", item.key_alias ?? null],
    ["付费团队", item.team_name ?? null],
    ["用时", seconds(item.seconds)],
    ["Tokens", `输入 ${count(item.prompt_tokens)}，输出 ${count(item.completion_tokens)}`],
    [
      "花费",
      item.charge?.name
        ? `${money(item.spend)}，按 ${item.charge.name} 的 ${ratioText(item.charge.ratio ?? 1)}计算`
        : money(item.spend),
    ],
  ];
  return (
    <div className="animate-[rise_500ms_var(--ease-out)] pb-6 lg:pl-[38px]">
      {item.steps.length > 0 ? <Trace item={item} scope={scope} groups={groups} /> : null}
      {item.failed ? (
        <div className="mb-4 max-w-[760px]">
          <Notice tone="bad">
            <p className="font-semibold">
              {failureText(item)}
              {item.error?.code ? `（${item.error.code}）` : ""}
            </p>
            <p className="max-h-48 overflow-y-auto break-words">{failureMessage(item, scope)}</p>
          </Notice>
        </div>
      ) : null}
      <dl className="grid max-w-[760px] grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-[15px]">
        {facts.map(([name, value]) =>
          value ? (
            <div key={name} className="contents">
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="break-all">{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
    </div>
  );
}

const failureMessage = (item: Request, scope: Scope) => {
  const message = item.error?.message ?? "";
  return (scope === "all" ? message : translate(message)) || "没有记录原因。";
};

function Trace({ item, scope, groups }: { item: Request; scope: Scope; groups: readonly Named[] | undefined }) {
  const legs = useMemo(() => legsOf(item.steps), [item]);
  const [ref, { w }] = useSize<HTMLDivElement>();
  const marks = useMemo(
    () =>
      legs.map(({ stop }) => ({
        icon: groups?.find((group) => group.id === stop.group)?.icon ?? "",
        name: stop.name ?? "不分组",
      })),
    [legs, groups],
  );
  const version = useIconDots(marks);
  const column = Math.min(210, w / (legs.length + 1));
  const size = Math.min(58, column * 0.56);
  const scene = useMemo(() => {
    if (w === 0) return null;
    const spot = (index: number) => ({ x: column * (index + 0.5), y: 6 + 29, size });
    return tracePicture([
      { ...spot(0), outline: markDots(shapeOf((item.key_alias ?? "未命名") + (item.key ?? ""))), bad: false },
      ...legs.map(({ stop }, index) => ({
        ...spot(index + 1),
        outline: iconDots(marks[index]!),
        bad: stop.result !== "answered",
      })),
    ]);
    // version changes when an icon has been turned into dots.
  }, [w, column, size, legs, marks, version, item]);
  useScene(ref, scene);
  const style = { width: column };
  return (
    <div ref={ref} className="my-2 mb-5">
      <ol aria-label="请求走过的路" className="flex text-center leading-snug">
        <li className="shrink-0 px-1 pt-[76px]" style={style}>
          <b className="block truncate font-semibold">{item.key_alias ?? "未命名"}</b>
          <span className="text-muted-foreground block text-sm">{clock(item.at)} 发出</span>
        </li>
        {legs.map(({ stop, tries }, index) => (
          <li key={index} className="shrink-0 px-1 pt-[76px]" style={style}>
            <b className="block truncate font-semibold">{stop.name ?? "不分组"}</b>
            <span
              className={cn("block text-sm", stop.result === "answered" ? "text-muted-foreground" : "text-destructive")}
            >
              {resultText(stop)}
              {stop.result === "failed" && stop.seconds !== null ? `，等了 ${seconds(stop.seconds)}` : ""}
            </span>
            {stop.model && stop.model !== item.model ? (
              <span className="text-muted-foreground block truncate text-sm">备用模型 {stop.model}</span>
            ) : null}
            {scope === "all"
              ? tries.map((step, at) =>
                  step.channel_name ? (
                    <span key={at} className="text-muted-foreground block truncate text-sm">
                      {step.channel_name}：{resultText(step)}
                    </span>
                  ) : null,
                )
              : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
