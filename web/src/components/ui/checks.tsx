import { Toggle } from "radix-ui";
import type { ReactNode } from "react";
import { field } from "@/dots/field.ts";
import { Glyph } from "@/dots/glyph.tsx";
import { cn } from "@/lib/cn.ts";

function celebrate(event: React.MouseEvent, on: boolean) {
  if (on && event.detail > 0) field.burst(event.clientX, event.clientY);
}

/** A button that stays pressed, built on shadcn/ui's toggle. */
export function Chip({
  pressed,
  onPress,
  tone = "dark",
  className,
  children,
}: {
  pressed: boolean;
  onPress: (pressed: boolean) => void;
  tone?: "dark" | "destructive";
  className?: string;
  children: ReactNode;
}) {
  return (
    <Toggle.Root
      data-slot="chip"
      pressed={pressed}
      onPressedChange={onPress}
      onClick={(event) => celebrate(event, !pressed)}
      className={cn(
        "bg-secondary text-muted-foreground hover:bg-accent in-data-[on=panel]:bg-card ease-spring inline-flex min-h-11 items-center gap-2 rounded-full px-[18px] whitespace-nowrap transition-[background-color,color,scale] duration-300 active:scale-95",
        tone === "dark"
          ? "data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
          : "data-[state=on]:bg-destructive data-[state=on]:text-destructive-foreground",
        className,
      )}
    >
      {children}
    </Toggle.Root>
  );
}

export type Choice = { value: string; text: string; icon?: ReactNode; note?: ReactNode };

/** Several choices out of many. With icons they are tiles, without them pills with a dotted tick. */
export function Checks({
  label,
  values,
  options,
  onChange,
}: {
  label: string;
  values: readonly string[];
  options: readonly Choice[];
  onChange: (values: string[]) => void;
}) {
  const tiles = options.some((option) => option.icon);
  return (
    <div role="group" aria-label={label} className={cn("gap-2", tiles ? "grid grid-cols-2" : "flex flex-wrap")}>
      {options.map(({ value, text, icon, note }) => {
        const on = values.includes(value);
        return (
          <Toggle.Root
            key={value}
            aria-label={text}
            pressed={on}
            onPressedChange={(next) => onChange(next ? [...values, value] : values.filter((other) => other !== value))}
            onClick={(event) => celebrate(event, !on)}
            className={cn(
              "bg-secondary hover:bg-accent ease-spring relative text-left transition-[background-color,color,scale,box-shadow] duration-300 active:scale-95",
              tiles
                ? "data-[state=on]:bg-popover flex min-h-[58px] min-w-0 items-center gap-2.5 rounded-[22px] py-2 pr-7 pl-2 data-[state=on]:shadow-[inset_0_0_0_2px_var(--primary)]"
                : "text-muted-foreground data-[state=on]:bg-primary data-[state=on]:text-primary-foreground inline-flex min-h-10 items-center gap-2 rounded-full pr-4 pl-3",
            )}
          >
            {icon}
            {tiles ? null : <Glyph mark={on ? "check" : "rest"} size={14} />}
            <span className="min-w-0">
              <span className={cn("block truncate", tiles && "text-[15px] font-semibold")}>{text}</span>
              {note ? (
                <span className={cn("block truncate text-[13px]", tiles ? "text-muted-foreground" : "opacity-70")}>
                  {note}
                </span>
              ) : null}
            </span>
            {tiles ? (
              <span className={cn("text-brand absolute right-3 bottom-2.5", !on && "opacity-0")}>
                <Glyph mark={on ? "check" : "rest"} size={12} />
              </span>
            ) : null}
          </Toggle.Root>
        );
      })}
    </div>
  );
}
