/** What a channel's provider offers: picking from its list, and keeping up with it. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checks } from "@/components/ui/checks";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { translate } from "@/lib/api.ts";
import { actions, type Channel, type ModelChanges } from "@/lib/data";
import { clock, count } from "@/lib/format";
import { Notice } from "@/ui/basics";

/** Lists longer than this get a search field. */
const SHORT = 12;

const madeOf = (changes: ModelChanges) =>
  [
    changes.added.length > 0
      ? `新增 ${count(changes.added.length)} 个${
          changes.unpriced.length > 0 ? `（${count(changes.unpriced.length)} 个没有价格，先停用）` : ""
        }`
      : "",
    changes.paused.length > 0 ? `停用 ${count(changes.paused.length)} 个已下架的` : "",
    changes.resumed.length > 0 ? `恢复 ${count(changes.resumed.length)} 个` : "",
  ]
    .filter(Boolean)
    .join("，");

export function Upstream({
  channel,
  picked,
  onPick,
}: {
  channel: Channel;
  picked: readonly string[];
  onPick: (targets: string[]) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Follow channel={channel} />
      <Offered channel={channel} picked={picked} onPick={onPick} />
    </div>
  );
}

function Follow({ channel }: { channel: Channel }) {
  const id = useId();
  const client = useQueryClient();
  const toast = useToast();
  const { follow } = channel;
  const toggle = useMutation({
    mutationFn: (on: boolean) => actions.followProvider(channel.id, on),
    onSuccess: (changes, on) =>
      toast(on ? `自动更新已打开${madeOf(changes) ? `，${madeOf(changes)}` : ""}` : "自动更新已关闭，现有的模型不变"),
    onSettled: () => client.invalidateQueries(),
  });
  const on = toggle.isPending ? toggle.variables : follow?.automatic === true;
  const failure = toggle.error?.message ?? (on && follow?.error ? translate(follow.error) : null);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-11 items-center justify-between gap-4">
        <label htmlFor={id}>
          自动更新上游模型
          <span className="text-muted-foreground block text-sm">
            {toggle.isPending && on
              ? "正在读取上游的模型。"
              : `每 6 小时检查一次，添加上游的新模型，停用下架的。${
                  channel.models.length === 0 ? "打开后先添加全部模型。" : on ? "" : "现在没有添加的不会自动加进来。"
                }`}
          </span>
        </label>
        <Switch id={id} checked={on} disabled={toggle.isPending} onCheckedChange={(next) => toggle.mutate(next)} />
      </div>
      {failure ? (
        <Notice tone="bad">
          {failure}
          {toggle.error ? "" : " 一小时后会再试。"}
        </Notice>
      ) : on && follow?.automatic ? (
        <p className="text-muted-foreground text-sm">
          {clock(follow.checked_at)} 检查过。
          {follow.changes && follow.changed_at
            ? `最近一次变化在 ${clock(follow.changed_at)}：${madeOf(follow.changes)}。`
            : "还没有变化。"}
        </p>
      ) : null}
    </div>
  );
}

function Offered({
  channel,
  picked,
  onPick,
}: {
  channel: Channel;
  picked: readonly string[];
  onPick: (targets: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const ask = useMutation({ mutationFn: () => actions.offeredModels(channel.id), onSuccess: () => onPick([]) });
  const present = new Set(channel.models.map((model) => model.target?.replace(`${channel.provider}/`, "")));
  const left = ask.data?.filter((model) => !present.has(model.target)) ?? [];
  const words = search.trim().toLowerCase();
  const shown = left.filter((model) => model.target.toLowerCase().includes(words));
  const all = shown.length > 0 && shown.every((model) => picked.includes(model.target));
  const unpriced = left.filter((model) => !model.priced && picked.includes(model.target)).length;
  return (
    <div className="flex flex-col gap-3">
      <Button variant="secondary" className="self-start" busy={ask.isPending} onClick={() => ask.mutate()}>
        {ask.data ? "重新获取" : "获取上游模型"}
      </Button>
      {ask.error ? <Notice tone="bad">{ask.error.message}</Notice> : null}
      {ask.data ? (
        left.length === 0 ? (
          <p className="text-muted-foreground">上游的 {count(ask.data.length)} 个模型都已经添加。</p>
        ) : (
          <>
            <div className="flex min-h-10 items-center justify-between gap-3">
              <span className="text-muted-foreground text-[15px]">
                上游有 {count(ask.data.length)} 个，{count(left.length)} 个还没添加
              </span>
              <Button
                variant="ghost"
                size="sm"
                disabled={shown.length === 0}
                onClick={() => {
                  const these = new Set(shown.map((model) => model.target));
                  const others = picked.filter((target) => !these.has(target));
                  onPick(all ? others : [...others, ...these]);
                }}
              >
                {all ? "取消全选" : words ? "全选搜到的" : "全选"}
              </Button>
            </div>
            {left.length > SHORT ? (
              <Input
                type="search"
                aria-label="搜索上游模型"
                placeholder="搜索"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            ) : null}
            <div className="max-h-80 overflow-y-auto">
              <Checks
                label="上游模型"
                values={picked}
                options={shown.map(({ target, priced }) => ({
                  value: target,
                  text: target,
                  note: priced ? undefined : "没有价格",
                }))}
                onChange={onPick}
              />
              {shown.length === 0 ? (
                <p className="text-muted-foreground">没有名称包含“{search.trim()}”的模型。</p>
              ) : null}
            </div>
            {unpriced > 0 ? (
              <p className="text-muted-foreground text-sm">
                选中的有 {count(unpriced)} 个没有价格，添加后调用不扣余额，请到“模型”页定价。
              </p>
            ) : null}
          </>
        )
      ) : null}
    </div>
  );
}
