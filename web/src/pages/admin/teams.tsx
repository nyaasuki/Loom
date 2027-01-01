import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Glyph } from "@/dots/glyph.tsx";
import { Meter } from "@/dots/meter.tsx";
import { cn } from "@/lib/cn.ts";
import { queries, type Team } from "@/lib/data";
import { count, money } from "@/lib/format";
import { Badge, Page } from "@/ui/basics";
import { Loading, LoadError, Pages } from "@/ui/table";
import { KeyLine } from "../line";
import { shareLeft, teamMark, TeamPage } from "../team";
import { CreateTeam, ManageTeam, TeamTopUp } from "./team-sheets";

type Open = { kind: "manage" | "top-up"; team: Team } | { kind: "create" };

export function Teams() {
  const navigate = listRoute.useNavigate();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Open | null>(null);
  const needle = useDeferredValue(search.trim());
  const { data, error, isPlaceholderData } = useQuery({
    ...queries.teams(needle, page),
    placeholderData: keepPreviousData,
  });
  const close = () => setOpen(null);
  return (
    <Page
      title={data && !needle && data.total > 0 ? `${count(data.total)} 个团队。` : "团队共用一份余额。"}
      lead="成员为团队建的密钥只花团队的钱，不动个人余额。"
      actions={<Button onClick={() => setOpen({ kind: "create" })}>新建团队</Button>}
    >
      <Input
        type="search"
        aria-label="搜索团队"
        placeholder="搜索团队名称"
        boxClassName="w-80 max-md:w-full"
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setPage(1);
        }}
      />
      {error ? <LoadError error={error} /> : null}
      {!data && !error ? <Loading /> : null}
      {data ? (
        <div className={cn("transition-opacity", isPlaceholderData && "opacity-60")}>
          <ul>
            {data.items.map((team, index) => (
              <TeamRow
                key={team.id}
                team={team}
                index={index}
                onTopUp={() => setOpen({ kind: "top-up", team })}
                onManage={() => setOpen({ kind: "manage", team })}
              />
            ))}
          </ul>
          {data.items.length === 0 ? (
            <p className="text-muted-foreground border-t py-10">
              {needle ? "没有匹配的团队。" : "还没有团队。新建一个，充值，再把人加进去。"}
            </p>
          ) : null}
          <Pages page={page} total={data.total} onPage={setPage} />
        </div>
      ) : null}
      {open?.kind === "create" ? (
        <CreateTeam
          onMade={(id) => void navigate({ to: "/admin/teams/$id", params: { id }, search: { tab: "members" } })}
          onClose={close}
        />
      ) : null}
      {open?.kind === "top-up" ? <TeamTopUp team={open.team} onClose={close} /> : null}
      {open?.kind === "manage" ? <ManageTeam team={open.team} onClose={close} /> : null}
    </Page>
  );
}

function TeamRow({
  team,
  index,
  onTopUp,
  onManage,
}: {
  team: Team;
  index: number;
  onTopUp: () => void;
  onManage: () => void;
}) {
  const empty = team.available !== null && team.available <= 0;
  return (
    <li
      aria-label={team.name}
      style={{ "--i": Math.min(index, 12) }}
      className="rise grid min-h-[86px] grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-x-5 gap-y-1 border-t py-3 lg:grid-cols-[32px_minmax(0,1fr)_minmax(0,1.5fr)_120px_auto]"
    >
      <Glyph mark={teamMark(team)} size={30} />
      <div className="min-w-0 leading-snug">
        <b className="block truncate font-semibold">{team.name}</b>
        <span className="text-muted-foreground block truncate text-sm">
          {count(team.member_count)} 个人，{count(team.key_count)} 个密钥
        </span>
        {team.blocked ? <Badge tone="bad">已停用</Badge> : null}
      </div>
      <div className="min-w-0 max-lg:col-span-3 max-lg:row-start-2" data-balance={team.id}>
        <Meter
          share={shareLeft(team)}
          tint={empty ? "coral" : "ink"}
          label={team.available === null ? "不限额度" : `可用 ${money(team.available)}`}
        />
      </div>
      <div className="leading-snug max-lg:text-right">
        <b className={cn("block text-[19px] font-semibold", empty && "text-destructive")}>
          {team.available === null ? "不限额度" : money(team.available)}
        </b>
        <span className="text-muted-foreground block text-sm">已用 {money(team.spend)}</span>
      </div>
      <div className="flex gap-2 max-lg:col-span-3 max-lg:row-start-3">
        <Button size="sm" variant="dark" asChild>
          <Link to="/admin/teams/$id" params={{ id: team.id }} aria-label={`打开${team.name}`}>
            打开
          </Link>
        </Button>
        <Button size="sm" variant={empty ? "default" : "secondary"} aria-label={`给${team.name}充值`} onClick={onTopUp}>
          充值
        </Button>
        <Button size="sm" variant="secondary" aria-label={`管理${team.name}`} onClick={onManage}>
          管理
        </Button>
      </div>
    </li>
  );
}

const listRoute = getRouteApi("/shell/admin/teams");
const route = getRouteApi("/shell/admin/teams/$id");

export function AdminTeam() {
  const { id } = route.useParams();
  const { tab } = route.useSearch();
  const navigate = route.useNavigate();
  const [open, setOpen] = useState<"top-up" | "manage" | null>(null);
  const toList = () => void navigate({ to: "/admin/teams" });
  return (
    <TeamPage
      key={id}
      id={id}
      tab={tab}
      onTab={(next) => void navigate({ search: { tab: next } })}
      onLeft={() => {}}
      actions={(team) => (
        <>
          <Button size="sm" onClick={() => setOpen("top-up")}>
            充值
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setOpen("manage")}>
            管理团队
          </Button>
          {open === "top-up" ? <TeamTopUp team={team} onClose={() => setOpen(null)} /> : null}
          {open === "manage" ? <ManageTeam team={team} onDeleted={toList} onClose={() => setOpen(null)} /> : null}
        </>
      )}
    />
  );
}

const keyRoute = getRouteApi("/shell/admin/teams/$id/keys/$token");

export function AdminTeamKey() {
  const { id, token } = keyRoute.useParams();
  return <KeyLine token={token} scope={`team:${id}`} />;
}
