/** Getting back in without the password: ask for a mail, then choose a new one behind its link. */
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SignedOutPage } from "@/layout/signed-out.tsx";
import { actions } from "@/lib/data";
import { isStrongPassword } from "@/lib/password.ts";
import { forgetSession } from "@/lib/session.ts";
import { Button, Notice, TextField } from "@/ui/basics";
import { PasswordRules } from "./password-form";

const link = "text-brand self-center underline underline-offset-4";

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const ask = useMutation({ mutationFn: () => actions.forgotPassword(email.trim()) });
  return (
    <SignedOutPage title="找回密码" lead="填注册时的邮箱，我们发一个链接过去。">
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          ask.mutate();
        }}
      >
        <TextField
          label="邮箱"
          type="email"
          autoComplete="username"
          autoFocus
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        {ask.error ? <Notice tone="bad">{ask.error.message}</Notice> : null}
        {ask.isSuccess ? (
          <Notice tone="good">
            如果这个邮箱注册过，邮件几分钟内就到，链接 30 分钟内有效。没收到时，看看垃圾邮件，一分钟后可以再发一次。
          </Notice>
        ) : null}
        <Button type="submit" tone="primary" size="lg" className="mt-2" busy={ask.isPending}>
          {ask.isSuccess ? "再发一次" : "发送链接"}
        </Button>
        <Link to="/login" className={link}>
          想起来了，去登录
        </Link>
      </form>
    </SignedOutPage>
  );
}

export function ResetPassword() {
  const [token] = useState(() => window.location.hash.slice(1));
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  // The token opens the account, so it should not stay in the address bar or the history.
  useEffect(() => window.history.replaceState(window.history.state, "", window.location.pathname), []);
  const save = useMutation({
    mutationFn: () => actions.resetPassword(token, password),
    onSuccess: forgetSession,
  });
  const mismatch = repeat !== "" && repeat !== password;
  if (!token || save.isSuccess)
    return (
      <SignedOutPage title={token ? "密码已经改好。" : "这个链接不完整。"}>
        <div className="flex flex-col gap-4">
          <p className="text-center">
            {token ? "其他设备都已退出，用新密码登录吧。" : "请从邮件里重新打开链接，或者重新申请一封。"}
          </p>
          <Link to={token ? "/login" : "/forgot-password"} className={link}>
            {token ? "去登录" : "重新申请"}
          </Link>
        </div>
      </SignedOutPage>
    );
  return (
    <SignedOutPage title="设置新密码" lead="改好以后，其他设备都会退出。">
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <TextField
          label="新密码"
          type="password"
          autoComplete="new-password"
          autoFocus
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <PasswordRules password={password} />
        <TextField
          label="再次输入新密码"
          error={mismatch ? "两次输入的新密码不一致。" : null}
          type="password"
          autoComplete="new-password"
          required
          value={repeat}
          onChange={(event) => setRepeat(event.target.value)}
        />
        {save.error ? <Notice tone="bad">{save.error.message}</Notice> : null}
        <Button
          type="submit"
          tone="primary"
          size="lg"
          className="mt-2"
          busy={save.isPending}
          disabled={!isStrongPassword(password) || repeat !== password}
        >
          保存新密码
        </Button>
        {save.error ? (
          <Link to="/forgot-password" className={link}>
            重新申请链接
          </Link>
        ) : null}
      </form>
    </SignedOutPage>
  );
}
