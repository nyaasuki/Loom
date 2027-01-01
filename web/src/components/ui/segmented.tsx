import { ToggleGroup as Root } from "radix-ui";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/cn.ts";

/** One choice out of a few, built on shadcn/ui's toggle group, with a pill that slides to the choice. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  tone = "brand",
  className,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, ReactNode])[];
  onChange: (value: T) => void;
  tone?: "brand" | "dark";
  className?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const chosen = root.current?.querySelector<HTMLElement>("[data-state=on]");
      if (!pill.current) return;
      pill.current.style.opacity = chosen ? "1" : "0";
      if (!chosen) return;
      pill.current.style.width = `${chosen.offsetWidth}px`;
      pill.current.style.translate = `${chosen.offsetLeft}px 0`;
    };
    place();
    const observer = new ResizeObserver(place);
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, [value, options]);
  return (
    <Root.Root
      ref={root}
      type="single"
      aria-label={label}
      // Radix takes an empty value for "nothing chosen", and an empty value is a fine choice here.
      value={`=${value}`}
      onValueChange={(next) => next && onChange(next.slice(1) as T)}
      data-slot="segmented"
      className={cn(
        "bg-secondary in-data-[on=panel]:bg-card relative flex w-max max-w-full shrink-0 overflow-x-auto rounded-full p-1 [scrollbar-width:none]",
        className,
      )}
    >
      <span
        ref={pill}
        aria-hidden="true"
        className={cn(
          "ease-spring absolute top-1 bottom-1 left-0 rounded-full transition-[translate,width] duration-500",
          tone === "brand" ? "bg-brand" : "bg-primary",
        )}
      />
      {options.map(([option, text]) => (
        <Root.Item
          key={option}
          value={`=${option}`}
          className={cn(
            "text-muted-foreground relative z-[1] min-h-10 flex-1 shrink-0 rounded-full px-[17px] whitespace-nowrap transition-colors duration-200",
            tone === "brand" ? "data-[state=on]:text-brand-foreground" : "data-[state=on]:text-primary-foreground",
          )}
        >
          {text}
        </Root.Item>
      ))}
    </Root.Root>
  );
}
