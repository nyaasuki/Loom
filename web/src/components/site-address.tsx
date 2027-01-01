import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { actions } from "@/lib/data";
import { Notice, Part, TextField } from "@/ui/basics";

/** The console lives under /loom, so people copy the address with it. */
const rootOf = (text: string) =>
  text
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/loom(\/.*)?$/, "");

/** Mail and payments send people back here, so both settings pages ask for it. */
export function SiteAddress({ saved }: { saved: string }) {
  const client = useQueryClient();
  const toast = useToast();
  const [url, setUrl] = useState(saved || window.location.origin);
  const save = useMutation({
    mutationFn: () => actions.saveSettings({ site_url: rootOf(url) }),
    onSuccess: async () => {
      setUrl(rootOf(url));
      await client.invalidateQueries();
      toast("站点网址已保存");
    },
  });
  return (
    <Part title="站点网址" text="用户从哪里打开 Loom。邮件里的链接、付款后返回的页面都用它。">
      <form
        className="flex max-w-md flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        {saved ? null : <Notice tone="warn">还没有保存，邮件和在线支付要等它保存后才能用。</Notice>}
        <TextField
          label="网址"
          type="url"
          required
          placeholder="https://ai.example.com"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
        {save.error ? <Notice tone="bad">{save.error.message}</Notice> : null}
        <Button type="submit" className="self-start" busy={save.isPending} disabled={rootOf(url) === saved}>
          保存网址
        </Button>
      </form>
    </Part>
  );
}
