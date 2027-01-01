import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { field } from "@/dots/field.ts";
import { Glyph } from "@/dots/glyph.tsx";
import { loadingMarks, useTurning } from "@/dots/use-field.ts";
import { cn } from "@/lib/cn.ts";

export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2.5 rounded-full font-semibold whitespace-nowrap transition-[scale,background-color,box-shadow,color] duration-500 ease-spring select-none hover:scale-[1.04] active:scale-95 active:duration-100 disabled:bg-accent disabled:text-muted-foreground disabled:scale-100 disabled:shadow-none disabled:cursor-default aria-busy:bg-primary aria-busy:text-primary-foreground",
  {
    variants: {
      variant: {
        default: "bg-brand text-brand-foreground hover:shadow-[0_10px_28px_rgb(31_61_255/0.3)]",
        dark: "bg-primary text-primary-foreground",
        secondary: "bg-accent text-accent-foreground",
        ghost: "text-muted-foreground hover:bg-accent hover:text-foreground",
        destructive: "bg-destructive text-destructive-foreground",
        link: "text-brand h-auto min-h-0 px-0 underline underline-offset-4 hover:scale-100",
      },
      size: {
        default: "min-h-11 px-5",
        sm: "min-h-10 px-4 text-[15px]",
        lg: "min-h-[54px] px-7 text-[17px]",
        icon: "size-11",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export function Button({
  className,
  variant,
  size,
  asChild = false,
  busy = false,
  children,
  onClick,
  disabled,
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean; busy?: boolean }) {
  const mark = useTurning(busy, loadingMarks, 120, "pulse");
  const classes = cn(buttonVariants({ variant, size }), className);
  if (asChild)
    return (
      <Slot.Root data-slot="button" className={classes} {...(props as ComponentProps<typeof Slot.Root>)}>
        {children}
      </Slot.Root>
    );
  return (
    <button
      type="button"
      data-slot="button"
      aria-busy={busy || undefined}
      {...props}
      disabled={disabled || busy}
      className={classes}
      onClick={(event) => {
        if (event.detail > 0 && variant !== "ghost" && variant !== "link") field.burst(event.clientX, event.clientY);
        onClick?.(event);
      }}
    >
      {busy ? (
        <>
          <Glyph mark={mark} size={16} className="turning" />
          处理中
        </>
      ) : (
        children
      )}
    </button>
  );
}
