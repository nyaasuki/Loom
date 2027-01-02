import type { PatternName } from "@/dots/patterns.ts";

/** only names what has to exist before a page is worth showing. */
type Place = { to: string; name: string; only?: "news" | "teams" };
export type NavGroup = { name: string; mark: PatternName; pages: readonly Place[] };

const own = {
  overview: { to: "/", name: "概览" },
  news: { to: "/news", name: "公告", only: "news" },
  teams: { to: "/teams", name: "团队", only: "teams" },
  ranking: { to: "/ranking", name: "用量排行" },
  guide: { to: "/guide", name: "接入说明" },
  keys: { to: "/keys", name: "密钥" },
  logs: { to: "/logs", name: "日志" },
  models: { to: "/models", name: "模型" },
  chat: { to: "/chat", name: "对话" },
  ledger: { to: "/ledger", name: "余额" },
} as const;

export const userNav: readonly NavGroup[] = [
  { name: "概览", mark: "home", pages: [own.overview, own.news] },
  { name: "密钥", mark: "key", pages: [own.keys, own.teams] },
  { name: "日志", mark: "logs", pages: [own.logs, own.ranking] },
  { name: "模型", mark: "price", pages: [own.models, own.guide] },
  { name: "对话", mark: "talk", pages: [own.chat] },
  { name: "余额", mark: "coin", pages: [own.ledger] },
];

export const adminNav: readonly NavGroup[] = [
  { name: "概览", mark: "home", pages: [{ to: "/admin", name: "概览" }] },
  // In the order in which a model is set up: where it comes from, what it costs, and who gets it at which price.
  {
    name: "接入",
    mark: "route",
    pages: [
      { to: "/admin/channels", name: "渠道" },
      { to: "/admin/models", name: "模型" },
      { to: "/admin/markup", name: "标签与加价" },
      { to: "/admin/groups", name: "分组" },
    ],
  },
  {
    name: "用户",
    mark: "users",
    pages: [
      { to: "/admin/users", name: "用户与余额" },
      { to: "/admin/teams", name: "团队" },
      { to: "/admin/codes", name: "注册与兑换码" },
      { to: "/admin/keys", name: "密钥" },
      { to: "/admin/ledger", name: "余额流水" },
    ],
  },
  {
    name: "日志",
    mark: "logs",
    pages: [
      { to: "/admin/logs", name: "日志" },
      { to: "/admin/ranking", name: "用量排行" },
      { to: "/admin/operations", name: "操作记录" },
    ],
  },
  {
    name: "设置",
    mark: "gear",
    pages: [
      { to: "/admin/notices", name: "邮箱与通知" },
      { to: "/admin/announcements", name: "公告与说明" },
      { to: "/admin/payments", name: "在线支付" },
      { to: "/admin/routing", name: "重试" },
    ],
  },
  // Administrators have no spending limit, so there is no balance page here.
  {
    name: "我的",
    mark: "me",
    pages: [own.overview, own.keys, own.logs, own.ranking, own.models, own.guide, own.chat, own.news],
  },
];

/** The page a path belongs to. A page inside another one, such as a key's route, belongs to the outer page. */
export function placeOf(nav: readonly NavGroup[], path: string): { group: NavGroup; page: Place } | null {
  const at = path.replace(/(.)\/$/, "$1");
  const inside = (to: string) => at === to || (to !== "/" && to !== "/admin" && at.startsWith(`${to}/`));
  for (const group of nav) {
    const page = group.pages.find(({ to }) => inside(to));
    if (page) return { group, page };
  }
  return null;
}
