import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { actions, queries } from "@/lib/data";
import { isStrongPassword, PASSWORD_HINT } from "@/lib/password.ts";
import { forgetSession } from "@/lib/session.ts";
import { Button, Notice, TextField } from "@/ui/basics";
import { LoadError } from "@/ui/table";
import { SignedOutPage } from "./login";

export function Register() {
  const registration = useQuery(queries.registration());
  const mode = registration.data?.mode;
  return (
    <SignedOutPage title="注册 Loom">
      {registration.error ? <LoadError error={registration.error} /> : null}
      {mode === "closed" ? <Notice tone="warn">现在不开放注册，请联系管理员。</Notice> : null}
      {mode === "code" || mode === "open" ? <RegisterForm needsCode={mode === "code"} /> : null}
      <Link to="/login" className="text-indigo mt-5 inline-block">
        已有账号，去登录
      </Link>
    </SignedOutPage>
  );
}

function RegisterForm({ needsCode }: { needsCode: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const navigate = useNavigate();
  const client = useQueryClient();
  const register = useMutation({
    mutationFn: async () => {
      forgetSession();
      await actions.register({ email: email.trim(), password, code: code.trim() });
      await actions.login(email.trim(), password);
    },
    onSuccess: async () => {
      client.clear();
      await navigate({ to: "/" });
    },
  });
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        register.mutate();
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
      <TextField
        label="密码"
        hint={PASSWORD_HINT}
        type="password"
        autoComplete="new-password"
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <TextField
        label={needsCode ? "兑换码" : "兑换码（可选）"}
        hint="注册后，兑换码的金额会直接进入你的余额。"
        autoComplete="off"
        placeholder="XXXX-XXXX-XXXX-XXXX"
        required={needsCode}
        value={code}
        onChange={(event) => setCode(event.target.value)}
      />
      {register.error ? <Notice tone="bad">{register.error.message}</Notice> : null}
      <Button type="submit" tone="primary" busy={register.isPending} disabled={!isStrongPassword(password)}>
        注册
      </Button>
    </form>
  );
}
