import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { behindCurtain } from "@/layout/curtain.ts";
import { SignedOutPage } from "@/layout/signed-out.tsx";
import { actions, queries } from "@/lib/data";
import { currentSession, forgetSession } from "@/lib/session.ts";
import { Button, Notice, TextField } from "@/ui/basics";

export function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const client = useQueryClient();
  const features = useQuery(queries.features()).data;
  const login = useMutation({
    mutationFn: async () => {
      forgetSession();
      await actions.login(email.trim(), password);
    },
    onSuccess: async () => {
      client.clear();
      const session = currentSession();
      if (!session) throw new Error("登录成功，但浏览器没有保存登录状态。请允许本站使用 Cookie。");
      await behindCurtain(button.current, () => {
        void navigate({ to: session.mustChangePassword ? "/password" : session.isAdmin ? "/admin" : "/" });
      });
    },
  });
  return (
    <SignedOutPage title="登录 Loom">
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          login.mutate();
        }}
      >
        <TextField
          label="邮箱或管理员用户名"
          autoComplete="username"
          autoFocus
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <TextField
          label="密码"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {login.error ? <Notice tone="bad">{login.error.message}</Notice> : null}
        <Button ref={button} type="submit" tone="primary" size="lg" className="mt-2" busy={login.isPending}>
          登录
        </Button>
        {features?.password_reset ? (
          <Link to="/forgot-password" className="text-brand self-center underline underline-offset-4">
            忘记密码
          </Link>
        ) : (
          <p className="text-muted-foreground text-center">忘记密码时，请联系管理员重设。</p>
        )}
        {features === undefined || features.registration === "closed" ? null : (
          <Link to="/register" className="text-brand self-center underline underline-offset-4">
            没有账号，去注册
          </Link>
        )}
      </form>
    </SignedOutPage>
  );
}
