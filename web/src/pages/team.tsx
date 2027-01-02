/** One team: its balance and keys, its people, and what they used. Members and administrators see the same page. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useMemo, useState } from "react";
import { LiveList } from "@/components/live-list";
import { Rolling } from "@/components/rolling";
import { SureButton } from "@/components/sure-button";
import { Way } from "@/components/way";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { isNarrow } from "@/dots/field.ts";
import { Glyph } from "@/dots/glyph.tsx";
import { Meter } from "@/dots/meter.tsx";
import { shapeOf } from "@/dots/patterns.ts";
import { Stage } from "@/dots/stage.tsx";
import {
  actions,
  type Key,
  type Member,
  queries,
  type Scope,
  type Team,
  type TeamDetail,
  type TeamRole,
} from "@/lib/data";
import { count, money, userLabel } from "@/lib/format";
import { useLive } from "@/lib/live.ts";
import { currentSession } from "@/lib/session.ts";
import { type TeamTab, teamTabs } from "@/lib/team-tabs.ts";
import { bars } from "@/pictures/bars.ts";
import { endless, figure } from "@/pictures/figure.ts";
import { Badge, Field, Notice, Page, Panel, TextField } from "@/ui/basics";
import { FormDialog } from "@/ui/dialog";
import { Loading, LoadError } from "@/ui/table";
import { useGroups, useTagOf } from "./group-parts";
import { CreateKey, EditKey, KeyRow, lightWay } from "./key-parts";
import { ChangesView } from "./ledger-view";
import { useGo } from "./line";
import { Logs } from "./logs";
import { Ranking } from "./ranking";

const tabNames: Record<TeamTab, string> = {
  keys: "密钥",
  members: "成员",
  logs: "日志",
  ledger: "流水",
  ranking: "排行",
};
const tabs = teamTabs.map((tab) => [tab, tabNames[tab]] as const);

export const roleNames: Record<TeamRole, string> = { manager: "管理者", member: "成员" };
const roleOptions = [
  { value: "member", text: "成员（管理自己的密钥）" },
  { value: "manager", text: "管理者（管理成员和全部密钥）" },
] as const;

export const teamMark = (team: Pick<Team, "id" | "name">) => shapeOf(team.name + team.id);
const nameOf = (member: Member) =>
  member.user_alias ?? member.user_email?.split("@")[0] ?? userLabel(member.user_id) ?? "未命名";

/** The share of the last top-up that is left. Null means there is no limit. */
export const shareLeft = (team: Team) => {
  if (team.available === null) return null;
  const full = Math.max(team.full ?? 0, team.available);
  return full > 0 ? Math.max(0, team.available) / full : 0;
};

export function TeamPage({
  id,
  tab = "keys",
  onTab,
  onLeft,
  actions: own,
}: {
  id: string;
  tab?: TeamTab;
  onTab: (tab: TeamTab) => void;
  /** Runs after the reader has left the team. */
  onLeft: () => void;
  actions?: (team: TeamDetail) => ReactNode;
}) {
  const { data: team, error } = useQuery(queries.team(id));
  if (error) return <LoadError error={error} />;
  if (!team) return <Loading />;
  const scope: Scope = `team:${id}`;
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 pt-7">
        <span className="flex min-w-0 items-center gap-3">
          <Glyph mark={teamMark(team)} size={30} className="text-brand" />
          <b className="truncate text-xl font-semibold">{team.name}</b>
          {team.blocked ? <Badge tone="bad">已停用</Badge> : null}
        </span>
        <span className="max-w-full overflow-x-auto [scrollbar-width:none]">
          <Segmented label="团队的内容" value={tab} options={tabs} onChange={onTab} />
        </span>
        {own ? <span className="flex gap-2 md:ml-auto">{own(team)}</span> : null}
      </div>
      {team.blocked ? (
        <div className="pt-6">
          <Notice tone="bad">团队已停用，团队密钥的请求会被拒绝。</Notice>
        </div>
      ) : null}
      {tab === "keys" ? <Keys team={team} scope={scope} /> : null}
      {tab === "members" ? <Members team={team} onLeft={onLeft} /> : null}
      {tab === "logs" ? <Logs scope={scope} /> : null}
      {tab === "ledger" ? <ChangesView scope={scope} /> : null}
      {tab === "ranking" ? (
        <Ranking scope={scope} kinds={team.manager ? ["model", "user", "key", "group"] : ["model", "key", "group"]} />
      ) : null}
    </>
  );
}

function tell(team: TeamDetail) {
  const people = `${count(team.member_count)} 位成员，${count(team.key_count)} 个密钥`;
  if (team.available === null)
    return { title: "团队不限额度。", lead: `${people}。`, label: "不限额度", draw: endless };
  const left = money(Math.max(0, team.available));
  if (team.available <= 0)
    return {
      title: team.full ? "团队余额已用完。" : "团队还没有余额。",
      lead: currentSession()?.isAdmin ? "充值前团队密钥不可用。" : "团队密钥不可用，请联系管理员充值。",
      label: "团队余额 $0",
      draw: figure("$0.00", "coral"),
    };
  return {
    title: (
      <>
        团队余额 <Rolling>{left}</Rolling>。
      </>
    ),
    lead: `${people}。`,
    label: `团队余额 ${left}`,
    draw: figure(left),
  };
}

function Keys({ team, scope }: { team: TeamDetail; scope: Scope }) {
  const client = useQueryClient();
  const session = currentSession();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Key | null>(null);
  const openLine = useGo(scope);
  const { groups, tags } = useGroups(false);
  const tagOf = useTagOf(false);
  const { data: keys, error } = useQuery(queries.teamKeys(team.id));
  // The picture is drawn again only when what it shows has changed.
  const telling = useMemo(() => tell(team), [team.available, team.full, team.member_count, team.key_count]);
  const items = useLive(scope, 6, (item) => {
    if (item.key)
      lightWay(
        item.key,
        tagOf(item.model),
        item.steps.flatMap((step) => (step.group ? [{ id: step.group, bad: step.result !== "answered" }] : [])),
      );
    void client.invalidateQueries({ queryKey: ["teams"] });
  });
  return (
    <Page
      title={telling.title}
      lead={telling.lead}
      actions={<Button onClick={() => setCreating(true)}>新建团队密钥</Button>}
    >
      <Stage label={telling.label} draw={telling.draw} className="h-[clamp(200px,32vh,300px)]" />
      <div>
        {error ? <LoadError error={error} /> : null}
        {!keys && !error ? <Loading /> : null}
        {keys?.length === 0 ? <p className="text-muted-foreground border-t py-10">还没有团队密钥。</p> : null}
        <ul>
          {keys?.map((item, index) => (
            <KeyRow
              key={item.token}
              item={item}
              index={index}
              owner={
                item.user_id === session?.userId
                  ? "你建的"
                  : `${item.user?.user_alias ?? item.user?.user_email?.split("@")[0] ?? userLabel(item.user_id) ?? "已离开的成员"} 建的`
              }
              groups={groups}
              tags={tags}
              scope={scope}
              onEdit={() => setEditing(item)}
            />
          ))}
        </ul>
      </div>
      <Panel title={team.manager ? "团队最近的请求" : "你为团队发出的请求"}>
        <LiveList
          items={items}
          empty="最近一天没有请求。"
          lead={(item) => <Way item={item} groups={groups} named={false} />}
          title={(item) => (
            <>
              <b className="font-semibold">{item.model ?? "未知模型"}</b>
              <span className="text-muted-foreground ml-2.5 text-sm">{item.key_alias ?? "未命名"}</span>
            </>
          )}
        />
      </Panel>
      {creating ? <CreateKey team={team.id} onLine={openLine} onClose={() => setCreating(false)} /> : null}
      {editing ? <EditKey target={editing} onClose={() => setEditing(null)} /> : null}
    </Page>
  );
}

function Members({ team, onLeft }: { team: TeamDetail; onLeft: () => void }) {
  const [adding, setAdding] = useState(false);
  const spenders = useMemo(
    () => team.members.filter((member) => member.spend > 0).toSorted((a, b) => b.spend - a.spend),
    [team.members],
  );
  const top = spenders[0];
  const draw = useMemo(
    () =>
      spenders.length > 0
        ? bars(
            spenders.slice(0, isNarrow() ? 3 : 4).map((member) => ({
              name: <b className="text-foreground font-semibold">{nameOf(member)}</b>,
              note: <b className="text-foreground font-semibold">{money(member.spend)}</b>,
              value: member.spend,
            })),
          )
        : figure(String(team.members.length), team.members.length > 0 ? "ink" : "soft"),
    [spenders, team.members.length],
  );
  const title = team.members.length > 0 ? `${count(team.members.length)} 位成员。` : "还没有成员。";
  const lead = top ? `${nameOf(top)} 花费最高，${money(top.spend)}。` : undefined;
  return (
    <Page
      title={title}
      lead={lead}
      actions={team.manager ? <Button onClick={() => setAdding(true)}>添加成员</Button> : null}
    >
      <Stage label={`${title}${lead}`} draw={draw} className="h-[clamp(200px,32vh,300px)]" />
      {team.members.length > 0 ? (
        <ul>
          {team.members.map((member, index) => (
            <MemberRow
              key={member.user_id}
              team={team}
              member={member}
              index={index}
              top={top?.spend ?? 0}
              onLeft={onLeft}
            />
          ))}
        </ul>
      ) : null}
      {adding ? <AddMember team={team} onClose={() => setAdding(false)} /> : null}
    </Page>
  );
}

function MemberRow({
  team,
  member,
  index,
  top,
  onLeft,
}: {
  team: TeamDetail;
  member: Member;
  index: number;
  top: number;
  onLeft: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const self = member.user_id === currentSession()?.userId;
  const name = nameOf(member);
  const keys = member.key_count > 0 ? `并删除 ${count(member.key_count)} 个密钥` : "";
  const setRole = async (role: TeamRole) => {
    try {
      await actions.setMemberRole(team.id, member.user_id, role);
      toast(`${name} 现在是${roleNames[role]}`);
    } catch (error) {
      toast(`没有保存：${(error as Error).message}`);
    }
    await client.invalidateQueries({ queryKey: ["teams"] });
  };
  return (
    <li
      aria-label={name}
      style={{ "--i": Math.min(index, 12) }}
      className="rise grid min-h-[78px] grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2 border-t py-3 lg:grid-cols-[32px_minmax(0,1fr)_minmax(0,1fr)_150px_260px_190px]"
    >
      <Glyph mark={shapeOf(`${name}loom`)} size={28} className={self ? "text-brand" : undefined} />
      <div className="min-w-0 leading-snug">
        <b className="block truncate font-semibold">
          {name}
          {self ? "（你）" : ""}
        </b>
        <span className="text-muted-foreground block truncate text-sm">{member.user_email}</span>
      </div>
      <div className="min-w-0 max-lg:hidden">
        <Meter share={top > 0 ? member.spend / top : 0} tint="ink" dots={30} label={`花了 ${money(member.spend)}`} />
      </div>
      <div className="leading-snug max-lg:text-right">
        {money(member.spend)}
        <span className="text-muted-foreground block text-sm">{count(member.key_count)} 个密钥</span>
      </div>
      <div className="max-lg:col-span-2">
        {team.manager ? (
          <Select
            label={`${name}的角色`}
            className="min-h-11"
            value={member.role}
            options={Object.entries(roleNames).map(([value, text]) => ({ value, text }))}
            onChange={(role) => void setRole(role as TeamRole)}
          />
        ) : (
          <span className="text-muted-foreground">{roleNames[member.role]}</span>
        )}
      </div>
      <div className="flex justify-end">
        {team.manager || self ? (
          <SureButton
            label={self ? "退出团队" : `移出${name}`}
            text={self ? "退出团队" : "移出"}
            sure={self ? `退出${keys}` : `移出${keys}`}
            onSure={async () => {
              await actions.removeMember(team.id, member.user_id);
              if (self) onLeft();
              await client.invalidateQueries({ queryKey: ["teams"] });
              toast(self ? "已退出团队" : `${name} 已移出`);
            }}
          />
        ) : null}
      </div>
    </li>
  );
}

function AddMember({ team, onClose }: { team: TeamDetail; onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<TeamRole>("member");
  return (
    <FormDialog
      title="添加成员"
      lead={team.name}
      submit="添加"
      done="成员已添加"
      disabled={!email.trim()}
      onClose={onClose}
      onSubmit={() => actions.addMember(team.id, email.trim(), role)}
    >
      <TextField
        label="邮箱"
        type="email"
        placeholder="注册邮箱"
        hint="对方需已注册。"
        autoComplete="off"
        required
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <Field label="角色">
        {(id) => <Select id={id} value={role} options={roleOptions} onChange={(next) => setRole(next as TeamRole)} />}
      </Field>
    </FormDialog>
  );
}
