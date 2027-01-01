/** The mailbox that Loom sends from, and who hears about a balance that runs low. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { SiteAddress } from "@/components/site-address";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/checks";
import { Input, Textarea } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { SureButton } from "@/components/sure-button";
import { Stage } from "@/dots/stage.tsx";
import { actions, type MailSettings, queries, type Settings } from "@/lib/data";
import { money, when } from "@/lib/format";
import { currentSession } from "@/lib/session.ts";
import { post } from "@/pictures/post.tsx";
import { Field, fieldLegend, Notice, Page, Part, TextField } from "@/ui/basics";
import { Loading, LoadError } from "@/ui/table";

/** Well-known mailboxes and their servers. */
const hosts = [
  ["QQ 邮箱", "smtp.qq.com"],
  ["163 邮箱", "smtp.163.com"],
  ["腾讯企业邮箱", "smtp.exmail.qq.com"],
  ["阿里企业邮箱", "smtp.qiye.aliyun.com"],
  ["Gmail", "smtp.gmail.com"],
] as const;
const securities = [
  ["tls", "SSL / TLS"],
  ["starttls", "STARTTLS"],
  ["none", "不加密"],
] as const;
const PORTS = { tls: "465", starttls: "587", none: "25" } as const;
const formats = [
  { value: "feishu", text: "飞书机器人" },
  { value: "dingtalk", text: "钉钉机器人" },
  { value: "wecom", text: "企业微信机器人" },
  { value: "slack", text: "Slack" },
  { value: "json", text: "自己的程序（JSON）" },
] as const;

export function Notices() {
  const settings = useQuery(queries.settings());
  const mail = useQuery(queries.mail());
  const error = settings.error ?? mail.error;
  const draw = useMemo(() => {
    if (!settings.data || !mail.data) return null;
    const { notify_users, notify_emails, webhook_url, webhook_format } = settings.data;
    const on = mail.data.configured;
    return post("coin", [
      {
        mark: "me",
        name: "用户自己",
        note: !on ? "还没有发信邮箱" : notify_users ? "发到注册邮箱" : "没有开启",
        on: on && notify_users,
      },
      {
        mark: "mail",
        name: "管理员邮箱",
        note: !on ? "还没有发信邮箱" : notify_emails.length > 0 ? `${notify_emails.length} 个地址` : "没有填写",
        on: on && notify_emails.length > 0,
      },
      {
        mark: "talk",
        name: "群聊",
        note: webhook_url ? formats.find(({ value }) => value === webhook_format)?.text : "没有填写",
        on: webhook_url !== "",
      },
    ]);
  }, [settings.data, mail.data]);
  if (!settings.data || !mail.data)
    return (
      <Page title="邮箱与通知。" lead="正在读取。">
        {error ? <LoadError error={error} /> : <Loading />}
      </Page>
    );
  const now = settings.data;
  const told = [
    mail.data.configured && now.notify_users ? "用户" : null,
    (mail.data.configured && now.notify_emails.length > 0) || now.webhook_url ? "管理员" : null,
  ].filter(Boolean);
  const title = told.length > 0 ? `余额不足时，会告诉${told.join("和")}。` : "余额不足时，现在没有人会知道。";
  const lead = `低于 ${money(now.low_balance_threshold)} 提醒一次，用完再提醒一次。`;
  return (
    <Page title={title} lead={lead}>
      <Stage label={`${title}${lead}`} draw={draw} className="h-[clamp(230px,32vh,300px)]" />
      <div>
        <SiteAddress key={now.site_url} saved={now.site_url} />
        <MailPart key={JSON.stringify(mail.data)} saved={mail.data} />
        <Part title="注册验证邮箱" text="新用户要先填邮件里的验证码，才能注册。">
          <Toggle
            field="verify_email"
            on={now.verify_email}
            disabled={!mail.data.configured || !now.site_url}
            label="注册时验证邮箱"
            hint={mail.data.configured && now.site_url ? "验证码 10 分钟有效" : "先填好站点网址和发信邮箱"}
          />
        </Part>
        <Part title="提醒用户" text="用户可以在账户页关掉自己的提醒。">
          <Toggle
            field="notify_users"
            on={now.notify_users}
            label="余额不足时给用户发邮件"
            hint={mail.data.configured ? "发到他们的注册邮箱" : "要先设置发信邮箱"}
          />
        </Part>
        <EmailsPart key={now.notify_emails.join()} saved={now.notify_emails} />
        <WebhookPart key={now.webhook_url + now.webhook_format} saved={now} />
      </div>
    </Page>
  );
}

/** Saves settings and says so. */
function useSave(done: string) {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (change: Partial<Settings>) => actions.saveSettings(change),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["settings"] });
      await client.invalidateQueries({ queryKey: ["features"] });
      toast(done);
    },
    onError: (error) => toast(`没有保存：${error.message}`),
  });
}

function Toggle({
  field,
  on,
  label,
  hint,
  disabled = false,
}: {
  field: "verify_email" | "notify_users";
  on: boolean;
  label: string;
  hint: string;
  disabled?: boolean;
}) {
  const save = useSave(on ? "已关闭" : "已开启");
  return (
    <label className="flex max-w-md items-center justify-between gap-4">
      <span className="leading-snug">
        {label}
        <span className="text-muted-foreground block text-sm">{hint}</span>
      </span>
      <Switch
        aria-label={label}
        checked={on}
        disabled={save.isPending || (disabled && !on)}
        onCheckedChange={(next) => save.mutate({ [field]: next })}
      />
    </label>
  );
}

function MailPart({ saved }: { saved: MailSettings }) {
  const client = useQueryClient();
  const toast = useToast();
  const [host, setHost] = useState(saved.host ?? "");
  const [security, setSecurity] = useState<keyof typeof PORTS>((saved.security as keyof typeof PORTS | null) ?? "tls");
  const [port, setPort] = useState(String(saved.port ?? PORTS.tls));
  const [username, setUsername] = useState(saved.username ?? "");
  const [password, setPassword] = useState("");
  const [sender, setSender] = useState(saved.sender ?? "");
  const [name, setName] = useState(saved.sender_name ?? "Loom");
  // The stored password only goes to the server and account it was entered for.
  const moved = saved.has_password === true && (host.trim() !== saved.host || username.trim() !== saved.username);
  const save = useMutation({
    mutationFn: () =>
      actions.saveMail({
        host: host.trim(),
        port: Number(port),
        security,
        username: username.trim(),
        password: password || (saved.configured && username.trim() ? null : ""),
        sender: sender.trim(),
        sender_name: name.trim(),
      }),
    onSuccess: async () => {
      await client.invalidateQueries();
      toast("发信邮箱已保存，发一封试试");
    },
  });
  return (
    <Part title="发信邮箱" text="找回密码、邮箱验证码和余额提醒都从这里发出。">
      <div className="flex max-w-[640px] flex-col gap-6">
        {saved.failure && saved.failed_at ? (
          <Notice tone="bad">
            {when(saved.failed_at)} 有一封没发出去：{saved.failure}
          </Notice>
        ) : null}
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <div>
            <p className={fieldLegend}>常用邮箱，点一下填好服务器</p>
            <div className="flex flex-wrap gap-2">
              {hosts.map(([text, server]) => (
                <Chip
                  key={server}
                  pressed={host === server}
                  onPress={() => {
                    setHost(server);
                    setSecurity("tls");
                    setPort(PORTS.tls);
                  }}
                >
                  {text}
                </Chip>
              ))}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_120px]">
            <TextField
              label="SMTP 服务器"
              placeholder="smtp.example.com"
              autoComplete="off"
              required
              value={host}
              onChange={(event) => setHost(event.target.value)}
            />
            <TextField
              label="端口"
              type="number"
              min="1"
              max="65535"
              required
              value={port}
              onChange={(event) => setPort(event.target.value)}
            />
          </div>
          <div>
            <p className={fieldLegend}>加密方式</p>
            <Segmented
              label="加密方式"
              value={security}
              options={securities}
              onChange={(next) => {
                if (port === PORTS[security]) setPort(PORTS[next]);
                setSecurity(next);
              }}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="账号"
              placeholder="一般是完整的邮箱地址"
              autoComplete="off"
              value={username}
              onChange={(event) => {
                // Most mailboxes only send as themselves.
                if (sender === username) setSender(event.target.value);
                setUsername(event.target.value);
              }}
            />
            <TextField
              label="密码或授权码"
              type="password"
              autoComplete="new-password"
              placeholder={saved.has_password && !moved ? "不改就留空" : ""}
              required={moved}
              hint={moved ? "换了服务器或账号，要重新填写。" : "多数邮箱要用授权码，不是登录密码。"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <TextField
              label="发件地址"
              type="email"
              required
              value={sender}
              onChange={(event) => setSender(event.target.value)}
            />
            <TextField
              label="发件人名称"
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          {security === "none" ? <Notice tone="warn">不加密时，密码和邮件内容会明文传输。</Notice> : null}
          {save.error ? <Notice tone="bad">{save.error.message}</Notice> : null}
          <div className="flex items-center gap-2">
            <Button type="submit" busy={save.isPending}>
              保存邮箱
            </Button>
            {saved.configured ? (
              <SureButton
                label="删除发信邮箱"
                text="删除这个邮箱"
                sure="确定删除"
                className="ml-auto"
                onSure={async () => {
                  await actions.deleteMail();
                  await client.invalidateQueries();
                  toast("发信邮箱已删除");
                }}
              />
            ) : null}
          </div>
        </form>
        {saved.configured ? <MailTest /> : null}
      </div>
    </Part>
  );
}

function MailTest() {
  const [to, setTo] = useState(currentSession()?.email ?? "");
  const client = useQueryClient();
  const test = useMutation({
    mutationFn: () => actions.testMail(to.trim()),
    onSettled: () => client.invalidateQueries({ queryKey: ["mail"] }),
  });
  return (
    <form
      className="flex flex-col gap-3 border-t pt-5"
      onSubmit={(event) => {
        event.preventDefault();
        test.mutate();
      }}
    >
      <Field label="发一封测试邮件到">
        {(id) => (
          <div className="flex gap-2.5">
            <Input
              id={id}
              type="email"
              required
              placeholder="you@example.com"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
            <Button type="submit" variant="secondary" size="lg" className="shrink-0" busy={test.isPending}>
              发送
            </Button>
          </div>
        )}
      </Field>
      {test.error ? <Notice tone="bad">{test.error.message}</Notice> : null}
      {test.isSuccess ? <Notice tone="good">邮件服务器收下了，去收件箱看看。</Notice> : null}
    </form>
  );
}

const split = (text: string) => [...new Set(text.split(/[\s,，;；]+/).filter(Boolean))];

function EmailsPart({ saved }: { saved: readonly string[] }) {
  const [text, setText] = useState(saved.join("\n"));
  const save = useSave("管理员邮箱已保存");
  const emails = split(text);
  const wrong = emails.find((email) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email));
  return (
    <Part title="管理员邮箱" text="任何用户或团队的余额不足时，也给这些地址发一封。">
      <form
        className="flex max-w-md flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate({ notify_emails: emails });
        }}
      >
        <Field label="邮箱，一行一个，最多 20 个" error={wrong ? `“${wrong}”不是完整的邮箱。` : null}>
          {(id) => (
            <Textarea
              id={id}
              placeholder="ops@example.com"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          )}
        </Field>
        <Button
          type="submit"
          className="self-start"
          busy={save.isPending}
          disabled={Boolean(wrong) || emails.length > 20 || emails.join() === saved.join()}
        >
          保存管理员邮箱
        </Button>
      </form>
    </Part>
  );
}

function WebhookPart({ saved }: { saved: Settings }) {
  const [url, setUrl] = useState(saved.webhook_url);
  const [format, setFormat] = useState(saved.webhook_url ? saved.webhook_format : "feishu");
  const save = useSave(url.trim() ? "群聊通知已保存，发一条试试" : "群聊通知已关闭");
  const test = useMutation({ mutationFn: actions.testWebhook });
  const changed = url.trim() !== saved.webhook_url || format !== saved.webhook_format;
  return (
    <Part title="群聊通知" text="同样的提醒发到群里。在群设置里添加机器人，把它的地址贴过来。">
      <form
        className="flex max-w-md flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          test.reset();
          save.mutate({ webhook_url: url.trim(), webhook_format: format });
        }}
      >
        <Field label="发到哪里">
          {(id) => <Select id={id} value={format} options={formats} onChange={setFormat} />}
        </Field>
        <TextField
          label="机器人地址"
          type="url"
          placeholder="https://"
          hint="留空就是关闭。地址等于发消息的权限，不要外传。"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
        {test.error ? <Notice tone="bad">{test.error.message}</Notice> : null}
        {test.isSuccess ? <Notice tone="good">已经发出，去群里看看。</Notice> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" busy={save.isPending} disabled={!changed}>
            保存群聊通知
          </Button>
          {saved.webhook_url ? (
            <Button variant="secondary" busy={test.isPending} disabled={changed} onClick={() => test.mutate()}>
              发一条测试
            </Button>
          ) : null}
        </div>
      </form>
    </Part>
  );
}
