import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useLocation } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { field } from "@/dots/field.ts";
import { Glyph } from "@/dots/glyph.tsx";
import { shapeOf } from "@/dots/patterns.ts";
import { useCalm, useEvery } from "@/dots/use-field.ts";
import { cn } from "@/lib/cn.ts";
import { queries } from "@/lib/data";
import { BUILT_IN_ADMIN } from "@/lib/format";
import { currentSession } from "@/lib/session.ts";
import { NewsStrip } from "./news-strip.tsx";
import { adminNav, type NavGroup, placeOf, userNav } from "./nav.ts";

export function Shell() {
  const isAdmin = currentSession()?.isAdmin ?? false;
  const path = useLocation({ select: (location) => location.pathname });
  const nav = isAdmin ? adminNav : userNav;
  const at = placeOf(nav, path);
  const has = {
    news: (useQuery(queries.news()).data?.length ?? 0) > 0,
    teams: (useQuery(queries.myTeams()).data?.length ?? 0) > 0,
  };
  const places = at?.group.pages.filter((page) => page === at.page || !page.only || has[page.only]) ?? [];
  return (
    <>
      <header className="gutter from-background sticky top-0 z-20 grid grid-cols-[1fr_auto] items-center gap-3 bg-linear-to-b from-72% to-transparent py-3.5 lg:grid-cols-[auto_1fr_auto] lg:gap-7">
        <Logo to={isAdmin ? "/admin" : "/"} />
        <MainNav nav={nav} active={at?.group ?? null} />
        <AccountChip active={path.startsWith("/account")} />
      </header>
      <CalmNotice />
      {at?.page.to === "/news" ? null : <NewsStrip />}
      <main className="gutter pb-32 lg:pb-16">
        {at && places.length > 1 ? <SubNav name={at.group.name} pages={places} path={at.page.to} /> : null}
        <Outlet />
      </main>
    </>
  );
}

/** Pills at the top on wide windows, and a bar at the bottom on phones. */
function MainNav({ nav, active }: { nav: readonly NavGroup[]; active: NavGroup | null }) {
  const root = useRef<HTMLElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const chosen = root.current?.querySelector<HTMLElement>("[data-active=true]");
      if (!pill.current) return;
      pill.current.style.opacity = chosen ? "1" : "0";
      if (!chosen) return;
      pill.current.style.width = `${chosen.offsetWidth}px`;
      pill.current.style.translate = `${chosen.offsetLeft}px 0`;
    };
    place();
    const observer = new ResizeObserver(place);
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, [active]);
  return (
    <nav
      ref={root}
      aria-label="主导航"
      className="max-lg:bg-card flex gap-1.5 max-lg:fixed max-lg:inset-x-3 max-lg:bottom-3 max-lg:z-25 max-lg:gap-0 max-lg:rounded-[26px] max-lg:p-1.5 max-lg:shadow-[0_8px_30px_rgb(20_20_19/0.18)] lg:relative lg:justify-self-start"
    >
      <span
        ref={pill}
        aria-hidden="true"
        className="bg-brand ease-spring absolute left-0 rounded-[21px] transition-[translate,width] duration-500 max-lg:inset-y-1.5 lg:inset-y-0"
      />
      {nav.map((group) => {
        const on = group === active;
        return (
          <Link
            key={group.name}
            to={group.pages[0]!.to}
            data-active={on}
            aria-current={on ? "page" : undefined}
            className={cn(
              "relative z-[1] flex items-center justify-center whitespace-nowrap transition-colors duration-200 max-lg:min-h-[52px] max-lg:flex-1 max-lg:flex-col max-lg:gap-1 max-lg:text-sm max-lg:leading-4 lg:min-h-[42px] lg:gap-2 lg:rounded-[21px] lg:px-3.5",
              on
                ? "text-brand-foreground font-medium"
                : "text-muted-foreground hover:text-foreground lg:bg-secondary lg:hover:bg-accent",
            )}
          >
            <span className="lg:max-xl:hidden">
              <Glyph mark={group.mark} size={17} />
            </span>
            {group.name}
          </Link>
        );
      })}
    </nav>
  );
}

function Logo({ to }: { to: string }) {
  const [turned, setTurned] = useState(false);
  const calm = useCalm();
  useEvery(1100, () => calm || setTurned((before) => !before));
  return (
    <Link
      to={to}
      aria-label="Loom，回到概览"
      className="flex min-h-11 items-center gap-2.5 justify-self-start text-xl font-bold tracking-tight"
      onClick={(event) => field.ring(event.clientX, event.clientY, "blue", 1.3)}
    >
      <span className="text-brand">
        <Glyph mark={turned ? "loomTurn" : "loom"} size={26} />
      </span>
      Loom
    </Link>
  );
}

export function useOwnName(): string {
  const session = currentSession();
  const me = useQuery(queries.me()).data;
  if (me?.alias) return me.alias;
  if (session?.userId === BUILT_IN_ADMIN) return "内置管理员";
  return (me?.email ?? session?.email ?? session?.userId ?? "账户").split("@")[0] ?? "账户";
}

function AccountChip({ active }: { active: boolean }) {
  const name = useOwnName();
  return (
    <Link
      to="/account"
      aria-label={`${name}，账户`}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex min-h-[42px] max-w-[220px] items-center gap-2.5 justify-self-end rounded-full py-1 pr-4 pl-3 transition-colors",
        active ? "bg-primary text-primary-foreground" : "bg-secondary hover:bg-accent",
      )}
    >
      <Glyph mark={shapeOf(`${name}loom`)} size={22} className={active ? "" : "text-brand"} />
      <span className="truncate">{name}</span>
    </Link>
  );
}

function SubNav({ name, pages, path }: { name: string; pages: NavGroup["pages"]; path: string }) {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    root.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [path]);
  return (
    <nav
      ref={root}
      aria-label={`${name}的页面`}
      className="relative z-[2] -mx-5 -mb-2 flex gap-6 overflow-x-auto px-5 pt-3 [scrollbar-width:none]"
    >
      {pages.map(({ to, name }) => (
        <Link
          key={to}
          to={to}
          aria-current={to === path ? "page" : undefined}
          className={cn(
            "relative flex min-h-10 items-center whitespace-nowrap transition-colors after:absolute after:inset-x-0 after:bottom-0.5 after:h-[5px] after:bg-[radial-gradient(circle,var(--brand)_1.7px,transparent_2.1px)] after:bg-[length:7px_5px] after:bg-repeat-x after:transition-[clip-path] after:duration-500 after:ease-out",
            to === path
              ? "font-semibold after:[clip-path:inset(0)]"
              : "text-muted-foreground hover:text-foreground after:[clip-path:inset(0_100%_0_0)] hover:after:[clip-path:inset(0)]",
          )}
        >
          {name}
        </Link>
      ))}
    </nav>
  );
}

/** Says once why nothing moves when the system asked for less motion. */
function CalmNotice() {
  const calm = useCalm();
  if (!calm || field.motion() !== "system") return null;
  return (
    <p className="gutter text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1">
      你的系统关闭了动画，所以现在是静态画面。
      <Button variant="link" onClick={() => field.setMotion("on")}>
        打开动画
      </Button>
      <Button variant="link" onClick={() => field.setMotion("off")}>
        保持静态
      </Button>
    </p>
  );
}
