import { useCallback, useState } from "react";
import { AmountDial } from "@/components/ui/amount";
import type { Art } from "@/components/ui/sheet";
import { field } from "@/dots/field.ts";
import { halftone } from "@/dots/halftone.ts";
import { useAttempt } from "@/lib/attempt.ts";
import { actions, type User } from "@/lib/data";
import { count, money, userLabel } from "@/lib/format";
import { Notice, TextField } from "@/ui/basics";
import { FormDialog } from "@/ui/dialog";

export const nameOf = (user: User) => user.user_alias ?? user.user_email ?? userLabel(user.user_id) ?? "";

/** Short enough for a heading on a phone. */
export const shortName = (user: User) => nameOf(user).split("@")[0] ?? "";

/** The amount in dots, smaller the longer it is. */
export function useAmountArt(value: string, sign = "+"): Art {
  const amount = Number(value) || 0;
  return useCallback(
    (area) => {
      const text = `${sign}$${amount.toLocaleString("en-US", amount % 1 ? { minimumFractionDigits: 2 } : {})}`;
      return halftone(text, area, text.length > 9 ? 3.6 : text.length > 6 ? 4.6 : 7, amount > 0 ? "blue" : "soft");
    },
    [amount, sign],
  );
}

/** Credits one user, or the same amount to each of several. The dots of the amount fly into their rows. */
export function TopUp({
  users,
  onDone,
  onClose,
}: {
  users: readonly User[];
  onDone?: () => void;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState("20");
  const [note, setNote] = useState("");
  const attempt = useAttempt(amount, note);
  const art = useAmountArt(amount);
  const value = Number(amount) || 0;
  const [first] = users;
  const only = users.length === 1 ? first : undefined;
  const unlimited = users.filter((user) => user.available === null).length;
  const valid = value > 0 && value <= 1_000_000;
  const submit = async () => {
    // Each user has a fixed key within one attempt, so a retry after a failure skips those already credited.
    for (const [index, user] of users.entries()) {
      const change = { user_id: user.user_id, kind: "topup", amount, note: note.trim() };
      await actions.changeBalance(change, `${attempt}:${user.user_id}`).catch((error: Error) => {
        if (only) throw error;
        throw new Error(`已给 ${index} 人充值，到“${nameOf(user)}”时失败：${error.message} 再次提交会从这里继续。`);
      });
      field.fly(document.querySelector(`[data-balance="${CSS.escape(user.user_id)}"]`));
    }
    onDone?.();
  };
  return (
    <FormDialog
      title={only ? `给 ${shortName(only)} 充值` : `给 ${count(users.length)} 人充值`}
      lead={
        only
          ? only.available === null
            ? "现在不限额度，充值后改为按余额限制。"
            : `现在可用 ${money(only.available)}`
          : users.map(nameOf).join("、")
      }
      art={art}
      submit={
        !valid
          ? "先填写充值金额"
          : only
            ? `充值 ${money(value)}，余额变成 ${money((only.available ?? 0) + value)}`
            : `每人充值 ${money(value)}，合计 ${money(value * users.length)}`
      }
      done={only ? "已充值" : `已给 ${count(users.length)} 人充值`}
      disabled={!valid}
      onSubmit={submit}
      onClose={onClose}
    >
      {!only && unlimited > 0 ? (
        <Notice tone="warn">其中 {count(unlimited)} 人现在不限额度，充值后会改为按余额限制。</Notice>
      ) : null}
      <AmountDial value={amount} onChange={setAmount} />
      <TextField
        label="备注，用户能看到"
        placeholder="例如：一月额度"
        maxLength={500}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
    </FormDialog>
  );
}
