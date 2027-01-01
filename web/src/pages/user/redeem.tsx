import { useCallback, useState } from "react";
import type { Art } from "@/components/ui/sheet";
import { field } from "@/dots/field.ts";
import { halftone } from "@/dots/halftone.ts";
import { actions, type Balance } from "@/lib/data";
import { money } from "@/lib/format";
import { TextField } from "@/ui/basics";
import { FormDialog } from "@/ui/dialog";

const SHAPE = /^[A-Z0-9-]{4,}$/i;

export function Redeem({ balance, onClose }: { balance: Balance | undefined; onClose: () => void }) {
  const [code, setCode] = useState("");
  const ready = SHAPE.test(code.trim());
  const art: Art = useCallback((area) => halftone(ready ? "+$" : "$", area, 6, ready ? "blue" : "soft"), [ready]);
  return (
    <FormDialog
      title="使用兑换码"
      lead={balance?.available == null ? undefined : `现在可用 ${money(Math.max(0, balance.available))}`}
      art={art}
      submit="兑换"
      done="兑换成功，金额已进入余额"
      disabled={!ready}
      onSubmit={async () => {
        await actions.redeem(code.trim());
        field.fly(document.querySelector("[data-slot=stage]"));
      }}
      onClose={onClose}
    >
      <TextField
        label="兑换码"
        placeholder="XXXX-XXXX-XXXX-XXXX"
        autoComplete="off"
        autoFocus
        required
        value={code}
        onChange={(event) => setCode(event.target.value)}
      />
    </FormDialog>
  );
}
