/** One key's line: the groups its requests try, one after another, and the place to change that. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { type KeyboardEvent, type PointerEvent, useMemo, useRef, useState } from "react";
import { LiveList, failureText } from "@/components/live-list";
import { Way } from "@/components/way";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { field } from "@/dots/field.ts";
import { Glyph } from "@/dots/glyph.tsx";
import { shapeOf } from "@/dots/patterns.ts";
import { useCalm, useScene, useSize } from "@/dots/use-field.ts";
import { cn } from "@/lib/cn.ts";
import {
  actions,
  type GroupChoice,
  type GroupWork,
  type Key,
  type OfferedGroup,
  queries,
  type Request,
  type Scope,
  type Tag,
} from "@/lib/data";
import { failureKind } from "@/lib/failures.ts";
import { count } from "@/lib/format";
import { lanesOf, move, type Standing, standings, tagName, withLane } from "@/lib/groups.ts";
import { useLive } from "@/lib/live.ts";
import { currentSession } from "@/lib/session.ts";
import { iconGroup, lineHeight, linePicture, type Node, planLine, Travel } from "@/pictures/line.ts";
import { Notice, Page, Panel } from "@/ui/basics";
import { Icon } from "@/ui/icon";
import { iconDots, markDots, useIconDots } from "@/ui/icon-dots.ts";
import { Loading, LoadError } from "@/ui/table";
import { ratioText, TagMark, Tags, useGroups, useTagOf } from "./group-parts";
import { EditKey, lineLink, refreshKeys } from "./key-parts";

const roleOf = (index: number) => (index === 0 ? "主用" : index === 1 ? "备用" : `备用 ${index}`);
/** Only groups that can answer count as a backup. */
const rolesOf = (order: readonly Standing[]) =>
  order.map((standing, at) =>
    standing === "idle"
      ? "暂不可用"
      : standing === "same"
        ? "不能作备用"
        : roleOf(order.slice(0, at).filter((other) => other === "works").length),
  );

export function KeyLine({ token, scope }: { token: string; scope: Scope }) {
  const team = teamIn(scope);
  const own = useQuery({ ...queries.key(token), enabled: !team });
  const teams = useQuery({ ...queries.teamKeys(team ?? ""), enabled: team !== null });
  const error = own.error ?? teams.error;
  const key = team ? teams.data && (teams.data.find((item) => item.token === token) ?? null) : own.data;
  const { groups, tags, error: groupError } = useGroups(scope === "all");
  const problem = error ?? groupError;
  if (problem) return <LoadError error={problem} />;
  if (key === null)
    return (
      <Page title="密钥不存在。" lead="可能已被删除。">
        <Back scope={scope} />
      </Page>
    );
  if (!key || !groups || !tags) return <Loading />;
  return <Line key={token} item={key} groups={groups} tags={tags} scope={scope} />;
}

const teamIn = (scope: Scope) => (scope === "mine" || scope === "all" ? null : scope.slice(5));

function Back({ scope }: { scope: Scope }) {
  const team = teamIn(scope);
  return (
    <Button variant="secondary" size="sm" asChild>
      {team ? (
        <Link to={currentSession()?.isAdmin ? "/admin/teams/$id" : "/teams/$id"} params={{ id: team }}>
          团队密钥
        </Link>
      ) : (
        <Link to={scope === "all" ? "/admin/keys" : "/keys"}>全部密钥</Link>
      )}
    </Button>
  );
}

function Line({
  item,
  groups,
  tags,
  scope,
}: {
  item: Key;
  groups: readonly OfferedGroup[];
  tags: readonly Tag[];
  scope: Scope;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const session = currentSession();
  const saved = item.metadata?.loom_groups ?? null;
  const [choice, setChoice] = useState<GroupChoice | null>(saved);
  const asked = useSearch({ strict: false }).tag;
  const [tab, setTab] = useState(asked);
  const [editing, setEditing] = useState(false);
  const [back, setBack] = useState<readonly Request[] | null>(null);
  const travel = useRef<Travel>(null);
  travel.current ??= new Travel();
  const save = useMutation({
    // One after another, so that quick changes cannot overtake each other and leave an older line saved.
    scope: { id: `line-${item.token}` },
    mutationFn: async (next: GroupChoice | null) => {
      if (scope === "all") await actions.setKeyGroups(item.token, next);
      else await actions.changeKey(item, { groups: next });
    },
    onError: (error) => {
      setChoice(saved);
      toast(`没有保存：${error.message}`);
    },
    onSettled: () => refreshKeys(client),
  });
  const change = (next: GroupChoice | null) => {
    travel.current?.clear();
    setChoice(next);
    save.mutate(next);
  };

  const lanes = lanesOf(choice, groups, tags);
  const lane = lanes.find((other) => other.tag === tab) ?? lanes[0] ?? { tag: "", ids: [], own: false };
  const { tag } = lane;
  const tagOf = useTagOf(scope === "all");
  const mine = (request: Request) => request.key === item.token && (tagOf(request.model) ?? "") === tag;
  // Teams have no counts of their own: administrators read everyone's, others only see their own requests.
  const team = teamIn(scope);
  const work = useQuery(queries.groupWork(team ? (session?.isAdmin ? "all" : "mine") : scope, item.token)).data;
  const counted = !team || session?.isAdmin || item.user_id === session?.userId;
  const owner = (scope === "mine" ? session?.userId : item.user_id) ?? undefined;
  const ownKeys = useQuery({ ...queries.keys({ page: 1, userId: owner }), enabled: !team }).data?.keys;
  const teamKeys = useQuery({ ...queries.teamKeys(team ?? ""), enabled: team !== null }).data;
  const keys = team ? teamKeys : ownKeys;

  const latest = useLive(scope, 50, (request) => {
    if (!mine(request)) return;
    const stops = request.steps.flatMap((step) =>
      step.group && lane.ids.includes(step.group) && step.result !== "skipped"
        ? [{ id: step.group, bad: step.result === "failed" }]
        : [],
    );
    travel.current?.send(stops, !request.failed, () => setBack((before) => [request, ...(before ?? [])].slice(0, 6)));
  });
  // Requests that are still flying are not in the list yet.
  const first = useRef<ReadonlySet<string> | null>(null);
  if (latest && !first.current) first.current = new Set(latest.map((request) => request.id));
  const shown = latest
    ? [...(back ?? []), ...latest.filter((request) => first.current?.has(request.id))].filter(mine).slice(0, 6)
    : null;

  const chain = lane.ids.map((id) => groups.find((group) => group.id === id) ?? gone(id));
  const isDown = (id: string) => work?.find((other) => other.group === id)?.down ?? false;
  const reorder = (ids: readonly string[]) => change(withLane(choice, lanes, tag, ids));
  const add = (id: string) => reorder([...lane.ids, id]);
  const remove = (id: string) => {
    if (lane.ids.length === 1) toast("至少保留一个分组");
    else reorder(lane.ids.filter((other) => other !== id));
  };
  const rest = groups.filter((group) => group.tags.includes(tag) && !lane.ids.includes(group.id));
  const telling = tell(chain, tag, standings(lane.ids, tag, groups), isDown);
  return (
    <Page
      title={telling.title}
      lead={telling.lead}
      actions={
        <>
          <Back scope={scope} />
          {keys && keys.length > 1 ? <OtherKeys keys={keys} token={item.token} scope={scope} /> : null}
          <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
            设置密钥
          </Button>
        </>
      }
    >
      {item.blocked ? <Notice tone="bad">密钥已停用，请求会被拒绝。</Notice> : null}
      <div className="text-muted-foreground -mb-2 flex flex-wrap items-center gap-x-4 gap-y-3">
        {lanes.length > 0 ? (
          <Segmented
            label="标签"
            value={tag}
            options={lanes.map(
              ({ tag: name }) =>
                [
                  name,
                  <span key={name} className="inline-flex items-center gap-2">
                    {name ? <TagMark name={name} /> : null}
                    {tagName(name)}
                  </span>,
                ] as const,
            )}
            onChange={(next) => {
              travel.current?.clear();
              setBack(null);
              first.current = latest ? new Set(latest.map((request) => request.id)) : null;
              setTab(next);
            }}
          />
        ) : null}
        <Segmented
          label="怎么选分组"
          tone="dark"
          value={lane.own ? "own" : "auto"}
          options={[
            ["auto", "自动"],
            ["own", "自己排"],
          ]}
          onChange={(mode) => change(withLane(choice, lanes, tag, mode === "auto" ? null : lane.ids))}
        />
        <span>{lane.own ? "拖动图标排序，按实际回答的分组扣费。" : "使用推荐顺序，拖动图标可自己排。"}</span>
      </div>
      <Track
        item={item}
        chain={chain}
        groups={groups}
        work={work}
        counted={counted}
        tag={tag}
        answers={(model) => (tagOf(model) ?? "") === tag}
        travel={travel.current}
        label={`${telling.title}${telling.lead}`}
        onOrder={reorder}
        onRemove={remove}
      />
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="最近的请求">
          <LiveList
            items={shown}
            empty={`最近没有 ${tagName(tag)} 请求。`}
            lead={(request) => <Way item={request} groups={groups} named={false} />}
            title={(request) => <Happened item={request} />}
          />
        </Panel>
        <Panel title="可添加的分组">
          <Tray groups={rest} onAdd={add} />
        </Panel>
      </div>
      {editing ? <EditKey own={scope === "mine"} target={item} onClose={() => setEditing(false)} /> : null}
    </Page>
  );
}

const gone = (id: string): OfferedGroup => ({
  id,
  name: "已不可用的分组",
  icon: "",
  note: "",
  ratio: 1,
  tags: [],
  automatic: false,
  sources: {},
});

function tell(line: readonly OfferedGroup[], tag: string, order: readonly Standing[], isDown: (id: string) => boolean) {
  const what = `${tagName(tag)} 请求`;
  const chain = line.filter((_, at) => order[at] === "works");
  const [first, ...others] = chain;
  if (!first) return { title: `${what}没有可用分组。`, lead: line.length > 0 ? "已选分组暂不可用。" : "请添加分组。" };
  const same = line.filter((_, at) => order[at] === "same").map((group) => group.name);
  const note = same.length > 0 ? `${same.join("、")} 会与前面的分组同时失败，不能作备用。` : "";
  const up = chain.filter((group) => !isDown(group.id));
  if (up.length === 0)
    return {
      title: chain.length > 1 ? "所有分组均连接异常。" : `${first.name} 连接异常。`,
      lead: `${what}会失败，建议添加备用分组。`,
    };
  if (up[0] !== first) return { title: `${first.name} 连接异常。`, lead: `${what}已自动切换到 ${up[0]!.name}。` };
  const rest = others.map((group) => group.name).join("、");
  return {
    title: `${what}优先使用 ${first.name}。`,
    lead: (rest ? `备用 ${rest}。` : note ? "" : "未设置备用分组。") + note,
  };
}

function OtherKeys({ keys, token, scope }: { keys: readonly Key[]; token: string; scope: Scope }) {
  const navigate = useGo(scope);
  const options = keys.map((key) => ({ value: key.token, text: key.key_alias ?? key.key_name ?? "未命名" }));
  return <Select label="密钥" value={token} options={options} onChange={navigate} className="min-h-11" />;
}

export function useGo(scope: Scope) {
  const navigate = useNavigate();
  return (token: string) => void navigate(lineLink(scope, token));
}

function Happened({ item }: { item: Request }) {
  const last = item.steps.at(-1);
  const failed = item.steps.filter((step) => step.result === "failed");
  const skipped = item.steps.find((step) => step.result === "skipped");
  const why = item.failed
    ? failureText(item)
    : failed.length > 0
      ? `${failed[0]?.name ?? "不分组"} ${failureKind(failed[0]?.kind ?? null)}，已自动切换`
      : skipped
        ? `${skipped.name ?? "不分组"} 未恢复，已跳过`
        : "一次成功";
  return (
    <>
      <b className="font-semibold">
        {last ? `${last.name ?? "不分组"}${item.failed ? " 也没有回答" : " 回答了"}` : "没有发出"}
      </b>
      <span className="text-muted-foreground ml-2.5 text-sm">{why}</span>
    </>
  );
}

function Tray({ groups, onAdd }: { groups: readonly OfferedGroup[]; onAdd: (id: string) => void }) {
  if (groups.length === 0) return <p className="text-muted-foreground border-t py-5">已添加全部可用分组。</p>;
  return (
    <ul className="grid gap-2 pb-1.5">
      {groups.map((group) => (
        <li key={group.id}>
          <button
            type="button"
            className="bg-card ease-spring flex min-h-[60px] w-full items-center gap-3 rounded-[18px] py-2 pr-4 pl-3 text-left transition-[scale,box-shadow] duration-500 hover:scale-[1.02] hover:shadow-[0_8px_22px_rgb(20_20_19/0.1)] active:scale-[0.97]"
            onClick={(event) => {
              const from = event.currentTarget.querySelector("[aria-hidden]")?.getBoundingClientRect();
              if (from) field.burst(from.left + from.width / 2, from.top + from.height / 2);
              onAdd(group.id);
            }}
          >
            <Icon icon={group.icon} name={group.name} className="bg-secondary!" />
            <span className="min-w-0 flex-1 leading-snug">
              <b className="block truncate font-semibold">{group.name}</b>
              {group.note ? <span className="text-muted-foreground block text-sm">{group.note}</span> : null}
            </span>
            <span className="max-md:hidden">
              <Tags tags={group.tags} />
            </span>
            <b className="text-brand font-bold">{ratioText(group.ratio)}</b>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Track({
  item,
  chain,
  groups,
  work,
  counted: counting,
  tag,
  answers,
  travel,
  label,
  onOrder,
  onRemove,
}: {
  item: Key;
  chain: readonly OfferedGroup[];
  groups: readonly OfferedGroup[];
  work: readonly GroupWork[] | undefined;
  /** False when the counts leave out other people's requests. */
  counted: boolean;
  tag: string;
  /** Whether a model has the tag that is shown. */
  answers: (model: string | null) => boolean;
  travel: Travel;
  label: string;
  onOrder: (ids: readonly string[]) => void;
  onRemove: ((id: string) => void) | undefined;
}) {
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  const calm = useCalm();
  const version = useIconDots(groups);
  const ids = chain.map((group) => group.id);
  const counted = new Map(
    work?.map((group) => {
      const models = group.models.filter((model) => answers(model.model));
      const sum = (field: "answered" | "failed") => models.reduce((total, model) => total + model[field], 0);
      return [group.group, { down: group.down, answered: sum("answered"), passed: sum("answered") + sum("failed") }];
    }),
  );
  const facts = ids.map((id) => `${id}:${counted.get(id)?.down}:${counted.get(id)?.passed}`).join();
  const plan = useMemo(() => planLine(w, h, ids.length), [w, h, ids.length]);
  const name = item.key_alias ?? item.key_name ?? "未命名";
  const mark = shapeOf(name + item.token);
  const scene = useMemo(() => {
    if (w === 0) return null;
    const nodes = chain.map(
      (group): Node => ({
        id: group.id,
        g: indexOf(groups, group.id),
        outline: iconDots(group),
        down: counted.get(group.id)?.down ?? false,
        passed: counted.get(group.id)?.passed ?? 0,
      }),
    );
    return linePicture(plan, markDots(mark), nodes, travel);
    // facts stands for everything that is read from the counts.
  }, [plan, w, facts, mark, version, travel]);
  const owner = useScene(ref, scene, true, { ms: 800, spread: 200 });

  // While an icon is dragged, the order only changes here. It is saved once the icon is let go.
  const [held, setHeld] = useState<string | null>(null);
  const [draft, setDraft] = useState<readonly string[] | null>(null);
  const grip = useRef<{ id: string; x: number; y: number; order: readonly string[]; element: HTMLElement } | null>(
    null,
  );
  const order = draft ?? ids;
  const standing = standings(order, tag, groups);
  const roles = rolesOf(standing);
  const axis = plan.upright ? 1 : 0;

  const press = (event: PointerEvent<HTMLElement>, id: string) => {
    if (event.button !== 0 || (event.target as Element).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    grip.current = { id, x: event.clientX, y: event.clientY, order: ids, element: event.currentTarget };
    travel.clear();
    travel.drag = { id, x: 0, y: 0 };
    setHeld(id);
  };
  const pull = (event: PointerEvent) => {
    const at = grip.current;
    if (!at || !travel.drag || owner.current === null) return;
    const off: [number, number] = [event.clientX - at.x, event.clientY - at.y];
    off[1 - axis]! *= 0.15;
    const index = at.order.indexOf(at.id);
    for (const side of [-1, 1]) {
      const other = at.order[index + side];
      const [here, there] = [plan.at[index], plan.at[index + side]];
      if (!other || !here || !there || off[axis]! * side <= Math.abs(there[axis] - here[axis]) * 0.55) continue;
      const [dx, dy] = [there[0] - here[0], there[1] - here[1]];
      const now = performance.now();
      const slide = (id: string, x: number, y: number, ms: number) =>
        field.pool.slide(owner.current!, iconGroup(indexOf(groups, id)), x, y, now, ms);
      slide(other, -dx, -dy, calm ? 0 : 300);
      slide(at.id, dx, dy, 0);
      at.order = move(at.order, index, index + side);
      at.x += axis === 0 ? dx : 0;
      at.y += axis === 1 ? dy : 0;
      off[axis]! -= axis === 0 ? dx : dy;
      setDraft(at.order);
      break;
    }
    travel.drag = { id: at.id, x: off[0], y: off[1] };
    at.element.style.translate = `calc(-50% + ${off[0]}px) calc(-50% + ${off[1]}px)`;
  };
  const drop = () => {
    const at = grip.current;
    const drag = travel.drag;
    grip.current = null;
    travel.drag = null;
    setHeld(null);
    if (!at || !drag) return;
    at.element.style.translate = "";
    if (owner.current !== null)
      field.pool.slide(
        owner.current,
        iconGroup(indexOf(groups, at.id)),
        0,
        0,
        performance.now(),
        calm ? 0 : 320,
        drag.x,
        drag.y,
      );
    if (at.order.join() === ids.join()) {
      setDraft(null);
      return;
    }
    const { element, order: next } = at;
    setTimeout(
      () => {
        setDraft(null);
        onOrder(next);
        field.ringOn(element, "blue", 0.6);
      },
      calm ? 0 : 330,
    );
  };
  const steer = (event: KeyboardEvent<HTMLElement>, id: string) => {
    const index = ids.indexOf(id);
    const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (by && ids[index + by]) onOrder(move(ids, index, index + by));
    else if (onRemove && (event.key === "Delete" || event.key === "Backspace")) onRemove(id);
    else return;
    event.preventDefault();
  };
  const height = lineHeight(ids.length);
  return (
    <div
      ref={ref}
      data-slot="stage"
      role="group"
      aria-label={label}
      className="bg-secondary relative h-[clamp(380px,50vh,460px)] overflow-hidden rounded-[24px]"
      style={height ? { height } : undefined}
    >
      <span
        className="absolute z-[2] font-semibold whitespace-nowrap max-[699px]:translate-x-12 max-[699px]:-translate-y-1/2 min-[700px]:-translate-x-1/2 min-[700px]:translate-y-12"
        style={{ left: plan.key[0], top: plan.key[1] }}
      >
        <span className="block max-w-40 truncate">{name}</span>
      </span>
      {ids.length === 0 ? null : (
        <ol>
          {/* Listed in the saved order even while one is dragged, because moving its element would let go of it. */}
          {ids.map((id) => {
            const index = order.indexOf(id);
            const group = chain.find((other) => other.id === id);
            const place = plan.at[index];
            if (!group || !place || w === 0) return null;
            const facts = counted.get(id);
            return (
              <li
                key={id}
                tabIndex={0}
                aria-label={`${roles[index]}，${group.name}，用方向键调整顺序${onRemove ? "，按 Delete 去掉" : ""}`}
                data-group={id}
                className={cn(
                  "group/node absolute z-[2] -translate-x-1/2 -translate-y-1/2 touch-none rounded-[28px] select-none",
                  held === id
                    ? "z-[3] cursor-grabbing bg-white/50 dark:bg-white/10"
                    : "cursor-grab transition-[left,top,background-color] duration-300 ease-out hover:bg-white/50 dark:hover:bg-white/10",
                )}
                style={{ left: place[0], top: place[1], width: plan.size + 24, height: plan.size + 24 }}
                onPointerDown={(event) => press(event, id)}
                onPointerMove={pull}
                onPointerUp={drop}
                onPointerCancel={drop}
                onKeyDown={(event) => steer(event, id)}
              >
                {onRemove ? (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`去掉 ${group.name}`}
                    className={cn(
                      "bg-card text-muted-foreground ease-spring absolute -top-2 grid size-8 place-items-center rounded-full transition-[opacity,scale] duration-300 max-[699px]:-left-3.5 min-[700px]:-right-2 [@media(hover:hover)]:scale-60 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within/node:scale-100 [@media(hover:hover)]:group-focus-within/node:opacity-100 [@media(hover:hover)]:group-hover/node:scale-100 [@media(hover:hover)]:group-hover/node:opacity-100",
                      held === id && "hidden",
                    )}
                    onClick={(event) => {
                      field.burst(event.clientX, event.clientY, "ink");
                      onRemove(id);
                    }}
                  >
                    <Glyph mark="cross" size={11} />
                  </button>
                ) : null}
                <div className="absolute w-max max-w-[200px] leading-snug max-[699px]:top-1/2 max-[699px]:left-[calc(100%+12px)] max-[699px]:-translate-y-1/2 min-[700px]:top-[calc(100%+8px)] min-[700px]:left-1/2 min-[700px]:-translate-x-1/2 min-[700px]:text-center">
                  <span
                    className={cn(
                      "inline-block rounded-full px-3 text-[13px] leading-[22px] font-semibold",
                      facts?.down
                        ? "bg-destructive text-destructive-foreground"
                        : roles[index] === roleOf(0)
                          ? "bg-primary text-primary-foreground"
                          : standing[index] === "works"
                            ? "bg-accent"
                            : "bg-destructive/12 text-destructive",
                    )}
                  >
                    {roles[index]}
                  </span>
                  <b className="mt-1 block truncate text-lg font-bold">{group.name}</b>
                  <span className="text-muted-foreground block text-sm">
                    {ratioText(group.ratio)}
                    {facts?.down ? (
                      <>
                        ，<span className="text-destructive">连不上</span>
                      </>
                    ) : counting ? (
                      `，7 天回答 ${count(facts?.answered ?? 0)} 次`
                    ) : null}
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function indexOf(groups: readonly OfferedGroup[], id: string): number {
  const index = groups.findIndex((group) => group.id === id);
  return index < 0 ? groups.length : index;
}
