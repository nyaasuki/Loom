import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { field } from "@/dots/field.ts";
import { Glyph } from "@/dots/glyph.tsx";
import { Stage } from "@/dots/stage.tsx";
import { useCalm } from "@/dots/use-field.ts";
import { behindCurtain } from "@/layout/curtain.ts";
import { useOwnName } from "@/layout/shell.tsx";
import { actions, type Me, queries, type Session } from "@/lib/data";
import { money, when } from "@/lib/format";
import { deviceName } from "@/lib/device.ts";
import { currentSession, forgetSession } from "@/lib/session.ts";
import { currentTheme, setTheme } from "@/lib/theme.ts";
import { figure } from "@/pictures/figure.ts";
import { Notice, Page, Part, TextField } from "@/ui/basics";
import { LoadError } from "@/ui/table";
import { PasswordForm } from "../password-form";

export function Account() {
  const { data: me, error } = useQuery(queries.me());
  const session = currentSession();
  const name = useOwnName();
  const draw = useMemo(() => figure(name), [name]);
  const facts: readonly (readonly [string, string | null | undefined])[] = [
    ["邮箱", me?.email],
    ["用户 ID", me?.user_id],
    ["身份", session?.isAdmin ? "管理员" : "普通用户"],
  ];
  return (
    <Page title={`${name}，`} lead="这是你的账户。" actions={<SignOut />}>
      {error ? <LoadError error={error} /> : null}
      <Stage label={name} draw={draw} className="h-[clamp(150px,24vh,220px)]" />
      <dl className="grid w-fit grid-cols-[auto_1fr] gap-x-8 gap-y-1.5">
        {facts.map(([label, value]) =>
          value ? (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-all">{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
      <div>
        {me ? <NamePart key={me.alias ?? ""} me={me} /> : null}
        <LookPart />
        {me?.balance.limited ? (
          <ReminderPart key={`${me.own_low_balance_threshold}${me.low_balance_threshold}`} me={me} />
        ) : null}
        <SessionsPart />
        <Part title="密码" text="修改后，要用新密码重新登录。">
          <PasswordForm />
        </Part>
      </div>
    </Page>
  );
}

/** Leaves even when the server cannot be told, because the person asked to. */
function SignOut() {
  const button = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const client = useQueryClient();
  const leave = useMutation({
    mutationFn: () => actions.logout().catch(() => null),
    onSuccess: () =>
      behindCurtain(button.current, () => {
        forgetSession();
        client.clear();
        void navigate({ to: "/login" });
      }),
  });
  return (
    <Button ref={button} variant="secondary" disabled={leave.isPending} onClick={() => leave.mutate()}>
      退出登录
    </Button>
  );
}

function NamePart({ me }: { me: Me }) {
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(me.alias ?? "");
  const save = useMutation({
    mutationFn: () => actions.updateMe({ alias: name.trim() }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["me"] });
      toast("名称已保存");
    },
  });
  return (
    <Part title="显示名称" text="出现在页面右上角，管理员也会看到它。">
      <form
        className="flex max-w-md flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <TextField
          label="名称"
          maxLength={60}
          autoComplete="nickname"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        {save.error ? <Notice tone="bad">{save.error.message}</Notice> : null}
        <Button
          type="submit"
          className="self-start"
          disabled={save.isPending || name.trim() === "" || name.trim() === (me.alias ?? "")}
        >
          保存名称
        </Button>
      </form>
    </Part>
  );
}

function LookPart() {
  const [theme, show] = useState(currentTheme);
  const calm = useCalm();
  return (
    <Part title="画面" text="只影响这台设备。">
      <div className="flex flex-wrap gap-x-10 gap-y-5">
        <Segmented
          label="明暗"
          value={theme}
          options={[
            ["light", "浅色"],
            ["dark", "深色"],
          ]}
          onChange={(next) => {
            setTheme(next);
            show(next);
          }}
        />
        <Segmented
          label="动画"
          value={calm ? "off" : "on"}
          options={[
            ["on", "打开动画"],
            ["off", "静态画面"],
          ]}
          onChange={(next) => field.setMotion(next)}
        />
      </div>
    </Part>
  );
}

function ReminderPart({ me }: { me: Me }) {
  const client = useQueryClient();
  const toast = useToast();
  const own = me.own_low_balance_threshold;
  const [line, setLine] = useState(own ? String(me.low_balance_threshold) : "");
  const save = useMutation({
    mutationFn: (threshold: number | null) => actions.updateMe({ low_balance_threshold: threshold }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["me"] });
      toast("提醒线已保存");
    },
  });
  const mail = useMutation({
    mutationFn: (balance_mail: boolean) => actions.updateMe({ balance_mail }),
    onSuccess: async (_, on) => {
      await client.invalidateQueries({ queryKey: ["me"] });
      toast(on ? "余额不足时会发邮件" : "不再发提醒邮件");
    },
    onError: (error) => toast(`没有保存：${error.message}`),
  });
  return (
    <Part
      title="余额提醒"
      text={`余额低于 ${money(me.low_balance_threshold)} 时，概览的数字变红。${own ? "" : "这是全站的提醒线。"}`}
    >
      {me.email ? (
        <label className="mb-6 flex max-w-md items-center justify-between gap-4">
          <span className="leading-snug">
            同时发邮件提醒我
            <span className="text-muted-foreground block text-sm">低于提醒线和用完时各发一次，管理员开启后才会发</span>
          </span>
          <Switch
            aria-label="同时发邮件提醒我"
            checked={me.balance_mail}
            disabled={mail.isPending}
            onCheckedChange={(on) => mail.mutate(on)}
          />
        </label>
      ) : null}
      <form
        className="flex max-w-md flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate(Number(line));
        }}
      >
        <TextField
          label="我的提醒线"
          before="$"
          type="number"
          min="0"
          step="any"
          required
          placeholder={String(me.low_balance_threshold)}
          value={line}
          onChange={(event) => setLine(event.target.value)}
        />
        {save.error ? <Notice tone="bad">{save.error.message}</Notice> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={save.isPending || line.trim() === ""}>
            保存提醒线
          </Button>
          {own ? (
            <Button variant="secondary" disabled={save.isPending} onClick={() => save.mutate(null)}>
              改回全站的
            </Button>
          ) : null}
        </div>
      </form>
    </Part>
  );
}

function SessionsPart() {
  const client = useQueryClient();
  const toast = useToast();
  const { data: sessions, error } = useQuery(queries.sessions());
  const refresh = () => client.invalidateQueries({ queryKey: ["sessions"] });
  const endOthers = useMutation({
    mutationFn: actions.endOtherSessions,
    onSuccess: async ({ ended }) => {
      await refresh();
      toast(`已退出 ${ended} 台设备`);
    },
    onError: (problem) => toast(`操作失败：${problem.message}`),
  });
  return (
    <Part title="登录设备" text="看到不认识的设备，就退出它，再修改密码。">
      {error ? <LoadError error={error} /> : null}
      <ul className="-mt-4">{sessions?.map((item) => <SessionRow key={item.id} item={item} onEnded={refresh} />)}</ul>
      {sessions && sessions.length > 1 ? (
        <Button variant="secondary" className="mt-4" disabled={endOthers.isPending} onClick={() => endOthers.mutate()}>
          退出其他全部设备
        </Button>
      ) : null}
    </Part>
  );
}

function SessionRow({ item, onEnded }: { item: Session; onEnded: () => Promise<void> }) {
  const toast = useToast();
  const end = useMutation({
    mutationFn: () => actions.endSession(item.id),
    onSuccess: async () => {
      await onEnded();
      toast("这台设备已退出");
    },
    onError: (problem) => toast(`操作失败：${problem.message}`),
  });
  const name = deviceName(item.agent);
  return (
    <li className="flex min-h-[70px] items-center gap-4 border-b py-2">
      <Glyph mark={item.current ? "check" : "pulse0"} size={18} className={item.current ? "text-brand" : ""} />
      <div className="min-w-0 flex-1 leading-snug">
        <b className="block truncate font-semibold">{name}</b>
        <span className="text-muted-foreground block truncate text-sm">
          {[
            item.address,
            item.seen_at ? `${when(item.seen_at)} 用过` : item.created_at ? `${when(item.created_at)} 登录` : null,
          ]
            .filter(Boolean)
            .join("，")}
        </span>
      </div>
      {item.current ? (
        <span className="text-muted-foreground text-[15px]">这台设备</span>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          aria-label={`退出${name}`}
          disabled={end.isPending}
          onClick={() => end.mutate()}
        >
          退出
        </Button>
      )}
    </li>
  );
}
