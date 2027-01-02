import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent as lazy,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { currentSession } from "./lib/session.ts";
import { type TeamTab, teamTabs } from "./lib/team-tabs.ts";
import { Login } from "./pages/login";
import { Ground } from "./layout/ground.tsx";
import { Shell } from "./layout/shell.tsx";

const root = createRootRoute({ component: Ground });

const login = createRoute({ getParentRoute: () => root, path: "/login", component: Login });

const register = createRoute({
  getParentRoute: () => root,
  path: "/register",
  component: lazy(() => import("./pages/register"), "Register"),
});

const forgotPassword = createRoute({
  getParentRoute: () => root,
  path: "/forgot-password",
  component: lazy(() => import("./pages/reset-password"), "ForgotPassword"),
});

/** The link in the mail leads here, with the token behind the #. */
const resetPassword = createRoute({
  getParentRoute: () => root,
  path: "/reset-password",
  component: lazy(() => import("./pages/reset-password"), "ResetPassword"),
});

const firstPassword = createRoute({
  getParentRoute: () => root,
  path: "/password",
  beforeLoad: () => {
    if (!currentSession()) throw redirect({ to: "/login" });
  },
  component: lazy(() => import("./pages/first-password"), "FirstPassword"),
});

const shell = createRoute({
  getParentRoute: () => root,
  id: "shell",
  beforeLoad: () => {
    const session = currentSession();
    if (!session) throw redirect({ to: "/login" });
    if (session.mustChangePassword) throw redirect({ to: "/password" });
  },
  component: Shell,
});

const user = <P extends string>(path: P) => ({ getParentRoute: () => shell, path }) as const;

const teamTab = (search: Record<string, unknown>): { tab?: TeamTab } => {
  const tab = teamTabs.find((other) => other === search.tab);
  return tab ? { tab } : {};
};

/** Which tag a key's line shows first. */
const withTag = (search: Record<string, unknown>): { tag?: string } =>
  typeof search.tag === "string" ? { tag: search.tag } : {};

const userPages = [
  createRoute({ ...user("/"), component: lazy(() => import("./pages/user/overview"), "UserOverview") }),
  createRoute({ ...user("/keys"), component: lazy(() => import("./pages/user/keys"), "UserKeys") }),
  createRoute({
    ...user("/keys/$token"),
    validateSearch: withTag,
    component: lazy(() => import("./pages/user/key-line"), "UserKeyLine"),
  }),
  createRoute({
    ...user("/teams"),
    beforeLoad: () => {
      // Administrators manage every team in their own console.
      if (currentSession()?.isAdmin) throw redirect({ to: "/admin/teams" });
    },
    component: lazy(() => import("./pages/user/teams"), "UserTeams"),
  }),
  createRoute({
    ...user("/teams/$id"),
    validateSearch: teamTab,
    component: lazy(() => import("./pages/user/teams"), "UserTeam"),
  }),
  createRoute({
    ...user("/teams/$id/keys/$token"),
    validateSearch: withTag,
    component: lazy(() => import("./pages/user/teams"), "UserTeamKey"),
  }),
  createRoute({ ...user("/models"), component: lazy(() => import("./pages/user/models"), "UserModels") }),
  createRoute({ ...user("/chat"), component: lazy(() => import("./pages/user/chat"), "Chat") }),
  createRoute({ ...user("/logs"), component: lazy(() => import("./pages/user/logs"), "UserLogs") }),
  createRoute({
    ...user("/ledger"),
    // Stripe sends people back here with the payment's id.
    validateSearch: (search: Record<string, unknown>): { payment?: string; cancelled?: boolean } => ({
      ...(typeof search.payment === "string" ? { payment: search.payment } : {}),
      ...(search.cancelled ? { cancelled: true } : {}),
    }),
    component: lazy(() => import("./pages/user/ledger"), "UserLedger"),
  }),
  createRoute({ ...user("/ranking"), component: lazy(() => import("./pages/user/ranking"), "UserRanking") }),
  createRoute({ ...user("/guide"), component: lazy(() => import("./pages/user/guide"), "Guide") }),
  createRoute({ ...user("/news"), component: lazy(() => import("./pages/user/news"), "News") }),
  createRoute({ ...user("/account"), component: lazy(() => import("./pages/user/account"), "Account") }),
] as const;

const admin = createRoute({
  getParentRoute: () => shell,
  path: "/admin",
  beforeLoad: () => {
    if (!currentSession()?.isAdmin) throw redirect({ to: "/" });
  },
  component: Outlet,
});

const page = <P extends string>(path: P) => ({ getParentRoute: () => admin, path }) as const;

const forUser = (search: Record<string, unknown>): { user?: string } =>
  typeof search.user === "string" && search.user ? { user: search.user } : {};

const adminPages = [
  createRoute({ ...page("/"), component: lazy(() => import("./pages/admin/overview"), "AdminOverview") }),
  createRoute({ ...page("/users"), component: lazy(() => import("./pages/admin/users"), "Users") }),
  createRoute({
    ...page("/keys"),
    validateSearch: forUser,
    component: lazy(() => import("./pages/admin/keys"), "AdminKeys"),
  }),
  createRoute({
    ...page("/keys/$token"),
    validateSearch: withTag,
    component: lazy(() => import("./pages/admin/key-line"), "AdminKeyLine"),
  }),
  createRoute({ ...page("/teams"), component: lazy(() => import("./pages/admin/teams"), "Teams") }),
  createRoute({
    ...page("/teams/$id"),
    validateSearch: teamTab,
    component: lazy(() => import("./pages/admin/teams"), "AdminTeam"),
  }),
  createRoute({
    ...page("/teams/$id/keys/$token"),
    validateSearch: withTag,
    component: lazy(() => import("./pages/admin/teams"), "AdminTeamKey"),
  }),
  createRoute({ ...page("/codes"), component: lazy(() => import("./pages/admin/codes"), "Codes") }),
  createRoute({ ...page("/channels"), component: lazy(() => import("./pages/admin/channels"), "Channels") }),
  createRoute({ ...page("/groups"), component: lazy(() => import("./pages/admin/groups"), "Groups") }),
  createRoute({ ...page("/models"), component: lazy(() => import("./pages/admin/models"), "AdminModels") }),
  createRoute({ ...page("/routing"), component: lazy(() => import("./pages/admin/routing"), "Routing") }),
  createRoute({ ...page("/markup"), component: lazy(() => import("./pages/admin/markup"), "MarkupPage") }),
  createRoute({ ...page("/models/prices"), component: lazy(() => import("./pages/admin/prices"), "Prices") }),
  createRoute({
    ...page("/logs"),
    validateSearch: forUser,
    component: lazy(() => import("./pages/admin/logs"), "AdminLogs"),
  }),
  createRoute({ ...page("/ranking"), component: lazy(() => import("./pages/admin/ranking"), "AdminRanking") }),
  createRoute({ ...page("/notices"), component: lazy(() => import("./pages/admin/notices"), "Notices") }),
  createRoute({
    ...page("/announcements"),
    component: lazy(() => import("./pages/admin/announcements"), "Announcements"),
  }),
  createRoute({ ...page("/payments"), component: lazy(() => import("./pages/admin/payments"), "AdminPayments") }),
  createRoute({ ...page("/operations"), component: lazy(() => import("./pages/admin/operations"), "Operations") }),
  createRoute({
    ...page("/ledger"),
    validateSearch: forUser,
    component: lazy(() => import("./pages/admin/ledger"), "AdminLedger"),
  }),
] as const;

const notFound = () => <p className="py-12">页面不存在。</p>;

export const router = createRouter({
  routeTree: root.addChildren([
    login,
    register,
    firstPassword,
    forgotPassword,
    resetPassword,
    shell.addChildren([...userPages, admin.addChildren([...adminPages])]),
  ]),
  basepath: "/loom",
  defaultPreload: "intent",
  defaultNotFoundComponent: notFound,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
