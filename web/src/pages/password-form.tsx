import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useToast } from "@/components/ui/toast";
import { Glyph } from "@/dots/glyph.tsx";
import { cn } from "@/lib/cn.ts";
import { actions } from "@/lib/data";
import { isStrongPassword, passwordRules } from "@/lib/password.ts";
import { forgetSession } from "@/lib/session.ts";
import { Button, Notice, TextField } from "@/ui/basics";

/** What a password still needs, ticked off while it is typed. */
export function PasswordRules({ password }: { password: string }) {
  return (
    <ul className="text-muted-foreground flex flex-wrap gap-x-5 gap-y-1 text-[15px]">
      {passwordRules.map(({ text, test }) => {
        const met = test(password);
        return (
          <li key={text} className={cn("flex items-center gap-2 transition-colors", met && "text-foreground")}>
            <Glyph mark={met ? "check" : "pulse0"} size={15} className={met ? "text-brand" : undefined} />
            {text}
            <span className="sr-only">{met ? "，已满足" : "，还没满足"}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function PasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const change = useMutation({
    mutationFn: () => actions.changePassword(current, next),
    onSuccess: async () => {
      forgetSession();
      client.clear();
      toast("密码已修改，请用新密码登录");
      await navigate({ to: "/login" });
    },
  });
  const mismatch = repeat !== "" && repeat !== next;
  return (
    <form
      className="flex max-w-md flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        change.mutate();
      }}
    >
      <TextField
        label="当前密码"
        type="password"
        autoComplete="current-password"
        required
        value={current}
        onChange={(event) => setCurrent(event.target.value)}
      />
      <TextField
        label="新密码"
        type="password"
        autoComplete="new-password"
        required
        value={next}
        onChange={(event) => setNext(event.target.value)}
      />
      <PasswordRules password={next} />
      <TextField
        label="再次输入新密码"
        hint={mismatch ? "两次输入的新密码不一致。" : undefined}
        type="password"
        autoComplete="new-password"
        required
        value={repeat}
        onChange={(event) => setRepeat(event.target.value)}
      />
      {change.error ? <Notice tone="bad">{change.error.message}</Notice> : null}
      <Button
        type="submit"
        tone="primary"
        size="lg"
        className="mt-2"
        busy={change.isPending}
        disabled={!isStrongPassword(next) || repeat !== next}
      >
        修改密码
      </Button>
    </form>
  );
}
