import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { behindCurtain } from "@/layout/curtain.ts";
import { SignedOutPage } from "@/layout/signed-out.tsx";
import { actions, queries } from "@/lib/data";
import { isStrongPassword } from "@/lib/password.ts";
import { forgetSession } from "@/lib/session.ts";
import { Button, Field, Notice, TextField } from "@/ui/basics";
import { LoadError } from "@/ui/table";
import { PasswordRules } from "./password-form";

export function Register() {
  const { data: features, error } = useQuery(queries.features());
  const mode = features?.registration;
  return (
    <SignedOutPage title="注册 Loom">
      {error ? <LoadError error={error} /> : null}
      {mode === "closed" ? <Notice tone="warn">现在不开放注册，请联系管理员。</Notice> : null}
      {features && mode !== "closed" ? (
        <RegisterForm needsCode={mode === "code"} needsEmailCode={features.email_code} />
      ) : null}
      <Link to="/login" className="text-brand mt-5 block text-center underline underline-offset-4">
        已有账号，去登录
      </Link>
    </SignedOutPage>
  );
}

function RegisterForm({ needsCode, needsEmailCode }: { needsCode: boolean; needsEmailCode: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const client = useQueryClient();
  const register = useMutation({
    mutationFn: async () => {
      forgetSession();
      await actions.register({
        email: email.trim(),
        password,
        code: code.trim(),
        ...(needsEmailCode ? { email_code: emailCode.trim() } : {}),
      });
      await actions.login(email.trim(), password);
    },
    onSuccess: async () => {
      client.clear();
      await behindCurtain(button.current, () => void navigate({ to: "/" }));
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
      {needsEmailCode ? <EmailCode email={email.trim()} value={emailCode} onChange={setEmailCode} /> : null}
      <TextField
        label="密码"
        type="password"
        autoComplete="new-password"
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <PasswordRules password={password} />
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
      <Button
        ref={button}
        type="submit"
        tone="primary"
        size="lg"
        className="mt-2"
        busy={register.isPending}
        disabled={!isStrongPassword(password)}
      >
        注册
      </Button>
    </form>
  );
}

/** Counts down the minute in which no second code is sent. */
function useWait(): [number, () => void] {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);
  return [left, () => setLeft(60)];
}

function EmailCode({ email, value, onChange }: { email: string; value: string; onChange: (value: string) => void }) {
  const [left, wait] = useWait();
  const send = useMutation({ mutationFn: () => actions.sendEmailCode(email), onSuccess: wait });
  const ready = /^\S+@\S+\.\S+$/.test(email);
  return (
    <Field
      label="邮箱验证码"
      error={send.error?.message}
      hint={send.isSuccess ? "已发送，10 分钟内有效。没收到时，看看垃圾邮件。" : undefined}
    >
      {(id) => (
        <div className="flex gap-2.5">
          <Input
            id={id}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            placeholder="6 位数字"
            required
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
          <Button
            size="lg"
            className="shrink-0"
            busy={send.isPending}
            disabled={!ready || left > 0}
            onClick={() => send.mutate()}
          >
            {left > 0 ? `${left} 秒后重发` : send.isSuccess ? "重新发送" : "发送验证码"}
          </Button>
        </div>
      )}
    </Field>
  );
}
