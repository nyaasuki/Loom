import { useQuery } from "@tanstack/react-query";
import { Popover as Root } from "radix-ui";
import { useDeferredValue, useState } from "react";
import { Input } from "@/components/ui/input";
import { Glyph } from "@/dots/glyph.tsx";
import { shapeOf } from "@/dots/patterns.ts";
import { cn } from "@/lib/cn.ts";
import { queries, type User } from "@/lib/data";
import { userLabel } from "@/lib/format";

const nameOf = (user: User | undefined, id: string) =>
  user?.user_alias ?? user?.user_email ?? userLabel(id) ?? "未命名";

/** Picks one user out of any number of them by searching. */
export function PersonSelect({
  value,
  onChange,
  none,
  id,
  label,
  className,
}: {
  value: string;
  onChange: (userId: string) => void;
  /** Text of the empty choice. Without it a user must be chosen. */
  none?: string;
  id?: string;
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const needle = useDeferredValue(search.trim());
  const users = useQuery({ ...queries.users({ page: 1, search: needle, show: "all" }), enabled: open }).data?.items;
  const found = useQuery({ ...queries.users({ page: 1, search: value, show: "all" }), enabled: value !== "" }).data;
  const current = found?.items.find((user) => user.user_id === value);
  const choose = (userId: string) => {
    onChange(userId);
    setOpen(false);
    setSearch("");
  };
  return (
    <Root.Root open={open} onOpenChange={setOpen}>
      <Root.Trigger
        id={id}
        aria-label={label}
        data-slot="person-select"
        className={cn(
          "bg-secondary hover:bg-accent in-data-[on=panel]:bg-card relative inline-flex min-h-[52px] max-w-full min-w-0 items-center gap-3 rounded-[26px] pr-[18px] pl-5 text-left transition-[background-color,box-shadow] duration-300 outline-none focus-visible:shadow-[0_0_0_2px_var(--brand)]",
          open && "bg-card shadow-[0_0_0_2px_var(--brand),0_10px_26px_rgb(31_61_255/0.12)]",
          className,
        )}
      >
        {value ? <Glyph mark={shapeOf(`${nameOf(current, value)}loom`)} size={18} className="text-brand" /> : null}
        <span className={cn("min-w-0 truncate", !value && !none && "text-muted-foreground")}>
          {value ? nameOf(current, value) : none ?? "选择用户"}
        </span>
        <span className={cn("ml-auto", open ? "text-brand" : "text-muted-foreground")}>
          <Glyph mark={open ? "chevronUp" : "chevron"} size={13} />
        </span>
      </Root.Trigger>
      <Root.Portal>
        <Root.Content
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="bg-popover text-popover-foreground z-[55] w-[max(280px,var(--radix-popover-trigger-width))] max-w-[calc(100vw-24px)] origin-(--radix-popover-content-transform-origin) rounded-[26px] p-2 shadow-[0_0_0_1px_var(--border),0_18px_50px_rgb(20_20_19/0.2)] data-[state=open]:animate-[menu-in_420ms_var(--ease-out)]"
        >
          <Input
            type="search"
            aria-label="搜索用户"
            placeholder="搜索邮箱或名称"
            autoComplete="off"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <ul className="mt-1.5 max-h-64 overflow-y-auto">
            {none && !needle ? <Person text={none} chosen={value === ""} onChoose={() => choose("")} /> : null}
            {users?.map((user) => (
              <Person
                key={user.user_id}
                text={nameOf(user, user.user_id)}
                note={user.user_alias ? user.user_email : null}
                chosen={user.user_id === value}
                onChoose={() => choose(user.user_id)}
              />
            ))}
            {users?.length === 0 ? <li className="text-muted-foreground px-3.5 py-3">没有找到这个用户。</li> : null}
          </ul>
        </Root.Content>
      </Root.Portal>
    </Root.Root>
  );
}

function Person({
  text,
  note,
  chosen,
  onChoose,
}: {
  text: string;
  note?: string | null;
  chosen: boolean;
  onChoose: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        className={cn(
          "hover:bg-secondary focus-visible:bg-secondary flex min-h-11 w-full items-center gap-3 rounded-2xl px-3.5 py-1 text-left leading-snug",
          chosen && "font-semibold",
        )}
        onClick={onChoose}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate">{text}</span>
          {note ? <span className="text-muted-foreground block truncate text-sm font-normal">{note}</span> : null}
        </span>
        {chosen ? <Glyph mark="check" size={15} className="text-brand" /> : null}
      </button>
    </li>
  );
}
