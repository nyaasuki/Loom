import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, Navigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Glyph } from "@/dots/glyph.tsx";
import { Meter } from "@/dots/meter.tsx";
import { queries } from "@/lib/data";
import { count, money } from "@/lib/format";
import { Badge, Page } from "@/ui/basics";
import { Loading, LoadError } from "@/ui/table";
import { KeyLine } from "../line";
import { roleNames, shareLeft, teamMark, TeamPage } from "../team";

/** People in a single team go straight to it. */
export function UserTeams() {
  const { data: teams, error } = useQuery(queries.myTeams());
  if (error) return <LoadError error={error} />;
  if (!teams) return <Loading />;
  const [only] = teams;
  if (only && teams.length === 1) return <Navigate to="/teams/$id" params={{ id: only.id }} replace />;
  return (
    <Page
      title={only ? `你在 ${count(teams.length)} 个团队里。` : "你还没有加入团队。"}
      lead={only ? "用团队密钥花的是团队的余额。" : "团队由管理员建好，再把你加进去。"}
    >
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(360px,100%),1fr))] gap-[18px]">
        {teams.map((team, index) => (
          <li
            key={team.id}
            data-on="panel"
            aria-label={team.name}
            style={{ "--i": index }}
            className="rise bg-secondary flex min-w-0 flex-col rounded-[26px] p-[22px]"
          >
            <div className="flex min-h-[62px] items-center gap-[18px]">
              <Glyph mark={teamMark(team)} size={46} />
              <div className="min-w-0 flex-1 leading-snug">
                <b className="block truncate text-lg font-semibold">{team.name}</b>
                <span className="text-muted-foreground block text-sm">
                  {team.role ? `你是${roleNames[team.role]}，` : ""}
                  {count(team.member_count)} 个人
                </span>
              </div>
              {team.blocked ? <Badge tone="bad">已停用</Badge> : null}
            </div>
            <b className="mt-4 text-[22px] font-semibold">
              {team.available === null ? "不限额度" : money(Math.max(0, team.available))}
            </b>
            <Meter
              share={shareLeft(team)}
              tint={team.available !== null && team.available <= 0 ? "coral" : "ink"}
              dots={30}
              largest={11}
              label={team.available === null ? "不限额度" : `还有 ${money(team.available)}`}
            />
            <div className="mt-4">
              <Button size="sm" variant="dark" asChild>
                <Link to="/teams/$id" params={{ id: team.id }} aria-label={`打开${team.name}`}>
                  打开
                </Link>
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Page>
  );
}

const route = getRouteApi("/shell/teams/$id");

export function UserTeam() {
  const { id } = route.useParams();
  const { tab } = route.useSearch();
  const navigate = route.useNavigate();
  return (
    <TeamPage
      key={id}
      id={id}
      tab={tab}
      onTab={(next) => void navigate({ search: { tab: next } })}
      onLeft={() => void navigate({ to: "/keys" })}
    />
  );
}

const keyRoute = getRouteApi("/shell/teams/$id/keys/$token");

export function UserTeamKey() {
  const { id, token } = keyRoute.useParams();
  return <KeyLine token={token} scope={`team:${id}`} />;
}
