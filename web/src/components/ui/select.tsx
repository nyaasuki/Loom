import { Select as Root } from "radix-ui";
import { type ReactNode, useState } from "react";
import { Glyph } from "@/dots/glyph.tsx";
import { cn } from "@/lib/cn.ts";
import { FieldLine } from "./field-line";

export type Option = { value: string; text: string; icon?: ReactNode; note?: string };

// Radix keeps the empty string for "nothing chosen", but here it is a real choice, such as "all models".
const EMPTY = "\u0000";
const inside = (value: string) => value || EMPTY;

const focused = "shadow-[0_0_0_2px_var(--brand),0_10px_26px_rgb(31_61_255/0.12)]";

export function Select({
  value,
  onChange,
  options,
  label,
  id,
  disabled,
  placeholder = "请选择",
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  options: readonly Option[];
  /** For a control without a visible label. */
  label?: string;
  id?: string;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const chosen = options.find((option) => option.value === value);
  return (
    <Root.Root
      value={chosen ? inside(value) : ""}
      onValueChange={(next) => onChange(next === EMPTY ? "" : next)}
      open={open}
      onOpenChange={setOpen}
      disabled={disabled}
    >
      <Root.Trigger
        id={id}
        aria-label={label}
        data-slot="select-trigger"
        className={cn(
          "bg-secondary hover:bg-accent focus-visible:bg-card in-data-[on=panel]:bg-card relative inline-flex min-h-[52px] max-w-full min-w-0 items-center gap-3 rounded-[26px] pr-[18px] pl-5 text-left transition-[background-color,box-shadow] duration-300 outline-none disabled:opacity-60",
          "focus-visible:shadow-[0_0_0_2px_var(--brand)]",
          open && ["bg-card", focused],
          className,
        )}
      >
        {chosen?.icon}
        <span data-face className={cn("min-w-0 truncate", !chosen && "text-muted-foreground")}>
          <span key={value} className="inline-block animate-[rise_300ms_var(--ease-out)]">
            {chosen?.text ?? placeholder}
          </span>
        </span>
        <span className={cn("ml-auto", open ? "text-brand" : "text-muted-foreground")}>
          <Glyph mark={open ? "chevronUp" : "chevron"} size={13} />
        </span>
        <FieldLine open={open} />
      </Root.Trigger>
      <Root.Portal>
        <Root.Content
          position="popper"
          sideOffset={8}
          collisionPadding={12}
          className="bg-popover text-popover-foreground z-[55] max-h-[min(320px,var(--radix-select-content-available-height))] max-w-[calc(100vw-24px)] min-w-[max(170px,var(--radix-select-trigger-width))] origin-(--radix-select-content-transform-origin) overflow-hidden rounded-[22px] p-1.5 shadow-[0_0_0_1px_var(--border),0_18px_50px_rgb(20_20_19/0.2)] data-[state=open]:animate-[menu-in_420ms_var(--ease-out)]"
        >
          <Root.Viewport>
            {options.map((option) => (
              <Root.Item
                key={option.value}
                value={inside(option.value)}
                textValue={option.text}
                className="data-highlighted:bg-secondary ease-spring relative flex min-h-11 items-center gap-3 rounded-2xl px-3.5 transition-[padding] duration-300 outline-none select-none data-highlighted:bg-[radial-gradient(circle,var(--dot-dim)_1px,transparent_1.5px)] data-highlighted:bg-[length:8px_8px] data-highlighted:pl-[19px] data-[state=checked]:font-semibold"
              >
                {option.icon}
                <Root.ItemText>{option.text}</Root.ItemText>
                {option.note ? (
                  <span className="text-muted-foreground text-sm font-normal whitespace-nowrap">{option.note}</span>
                ) : null}
                <span className="text-brand ml-auto w-[15px] shrink-0">
                  <Root.ItemIndicator>
                    <Glyph mark="check" size={15} />
                  </Root.ItemIndicator>
                </span>
              </Root.Item>
            ))}
          </Root.Viewport>
        </Root.Content>
      </Root.Portal>
    </Root.Root>
  );
}
