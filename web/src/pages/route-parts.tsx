/** Shows which groups a key uses, and which ones a request went through. */
import type { ReactNode } from "react";
import type { Channel, GroupChoice, Key, OfferedGroup, Step } from "@/lib/data";
import { failureKind } from "@/lib/failures.ts";
import { tagOrder } from "@/lib/groups.ts";
import { Badge } from "@/ui/basics";
import { Icon } from "@/ui/icon";
import { ratioText, useGroups } from "./group-parts";

const place = (index: number) => (index === 0 ? "主用" : index === 1 ? "备用" : `备用 ${index}`);

function Chain({
  ids,
  groups,
  labels = false,
}: {
  ids: readonly string[];
  groups: readonly OfferedGroup[];
  labels?: boolean;
}) {
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {ids.map((id, index) => {
        const group = groups.find((item) => item.id === id);
        return (
          <li key={id} className={`inline-flex items-center gap-1.5 ${group ? "" : "text-muted line-through"}`}>
            {index > 0 ? (
              <span aria-hidden="true" className="text-muted">
                →
              </span>
            ) : null}
            {labels ? <span className="text-muted text-[13px] whitespace-nowrap">{place(index)}</span> : null}
            <Icon small icon={group?.icon ?? ""} name={group?.name ?? "？"} />
            <span>{group?.name ?? "已不可用"}</span>
          </li>
        );
      })}
    </ol>
  );
}

const sameOrder = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

function tagChains(choice: GroupChoice, groups: readonly OfferedGroup[]) {
  return Object.keys(choice.tags).flatMap((tag) => {
    const ids = tagOrder(choice, tag, groups);
    const general = choice.groups.filter((id) => ids.includes(id));
    return ids.length > 1 && !sameOrder(ids, general) ? [{ tag, ids }] : [];
  });
}

/** The main and backup groups of a key, in the order a request tries them. */
export function KeyRoute({ item, all }: { item: Key; all: boolean }) {
  const { groups } = useGroups(all);
  if (!groups) return null;
  const choice = item.metadata?.loom_groups;
  if (!choice) {
    const ids = groups.filter((group) => group.automatic).map((group) => group.id);
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Badge>自动</Badge>
        <Chain ids={ids} groups={groups} />
      </div>
    );
  }
  if (choice.groups.length === 0) return <Badge tone="bad">没有可用的分组</Badge>;
  return (
    <div className="flex flex-col gap-1">
      <Chain labels ids={choice.groups} groups={groups} />
      {tagChains(choice, groups).map(({ tag, ids }) => (
        <div key={tag} className="flex flex-wrap items-center gap-2 text-[13px]">
          <Badge>{tag}</Badge>
          <Chain ids={ids} groups={groups} />
        </div>
      ))}
    </div>
  );
}

const results = {
  answered: ["good", "回答了请求"],
  failed: ["bad", "失败"],
  skipped: ["plain", "未尝试"],
} as const;

function explain(step: Step): ReactNode {
  if (step.result === "skipped") return "当时在暂停中、已达限速，或者请求已经结束";
  if (step.result === "answered") return null;
  const code = step.code === null ? "" : `（${step.code}）`;
  return `${failureKind(step.kind)}${code}${step.seconds === null ? "" : `，用了 ${step.seconds.toFixed(1)} 秒`}`;
}

/** Every stop of one request. channels is set for administrators only. */
export function Trail({
  steps,
  asked,
  channels,
  all,
}: {
  steps: readonly Step[];
  asked: string | null;
  channels: readonly Channel[] | undefined;
  all: boolean;
}) {
  const { groups } = useGroups(all);
  const channelOf = (step: Step) =>
    step.deployment
      ? channels?.find((channel) => channel.models.some((model) => model.id === step.deployment))?.name
      : undefined;
  return (
    <ol aria-label="请求链路" className="border-line divide-line divide-y rounded-md border">
      {steps.map((step, index) => {
        const [tone, text] = results[step.result];
        const name = step.name ?? "不分组";
        const details = [
          step.model === asked ? null : `备用模型 ${step.model}`,
          explain(step),
          channelOf(step) ? `渠道 ${channelOf(step)}` : null,
        ].filter((detail) => detail !== null);
        return (
          <li
            key={index}
            className={`flex items-center gap-3 px-3 py-2 ${step.result === "skipped" ? "opacity-70" : ""}`}
          >
            <span className="text-muted w-4 shrink-0 tabular-nums">{index + 1}</span>
            <Icon icon={groups?.find((group) => group.id === step.group)?.icon ?? ""} name={name} />
            <div className="min-w-0 flex-1">
              <div className="break-words">{name}</div>
              {details.length > 0 ? <div className="text-muted text-[13px]">{details.join("，")}</div> : null}
            </div>
            <Badge tone={tone}>{text}</Badge>
          </li>
        );
      })}
    </ol>
  );
}

/** The same in one line, for the request list. */
export function TrailSummary({
  steps,
  ratio,
  all,
}: {
  steps: readonly Step[];
  ratio: number | undefined;
  all: boolean;
}) {
  const { groups } = useGroups(all);
  const icon = (step: Step) => groups?.find((group) => group.id === step.group)?.icon ?? "";
  const last = steps.at(-1);
  const answered = last?.result === "answered" ? last : undefined;
  // Several channels of one group can fail in a row. The list shows the group once, and the details show every try.
  const before = (answered ? steps.slice(0, -1) : steps).filter(
    (step, index, every) => step.group !== every[index - 1]?.group || step.result !== every[index - 1]?.result,
  );
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {before.map((step, index) => (
        <span
          key={index}
          role="img"
          aria-label={`${step.name ?? "不分组"}${results[step.result][1]}`}
          title={`${step.name ?? "不分组"}：${results[step.result][1]}`}
          className="inline-flex items-center gap-1.5 opacity-60 grayscale"
        >
          {step.group ? <Icon small icon={icon(step)} name={step.name ?? ""} /> : "不分组"}
          <span className={step.result === "failed" ? "text-madder" : "text-muted"}>
            {step.result === "failed" ? "✕" : "–"}
          </span>
        </span>
      ))}
      {answered ? (
        <>
          {answered.group ? <Icon small icon={icon(answered)} name={answered.name ?? ""} /> : null}
          {answered.name ?? "不分组"}
          {ratio === undefined ? null : <span className="text-muted text-[13px]">{ratioText(ratio)}</span>}
        </>
      ) : null}
    </span>
  );
}
