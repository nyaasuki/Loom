/** The pieces every page is made of, on top of the shadcn/ui components. */
import { type ComponentProps, type ReactNode, useId } from "react";
import { Button as Base } from "@/components/ui/button";
import { Input as BaseInput } from "@/components/ui/input";
import { Glyph } from "@/dots/glyph.tsx";
import type { PatternName } from "@/dots/patterns.ts";
import { cn } from "@/lib/cn.ts";

export { Segmented } from "@/components/ui/segmented";
export { BaseInput as Input };

type Tone = "primary" | "plain" | "danger" | "quiet";
const variants = { primary: "default", plain: "secondary", danger: "destructive", quiet: "ghost" } as const;

export function Button({ tone = "plain", ...props }: Omit<ComponentProps<typeof Base>, "variant"> & { tone?: Tone }) {
  return <Base variant={variants[tone]} size={tone === "primary" ? "default" : "sm"} {...props} />;
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="group/label flex min-w-0 flex-col gap-1.5">
      <label
        htmlFor={id}
        className={cn(
          "text-muted-foreground group-focus-within/label:text-brand text-[15px] transition-colors",
          error && "text-destructive!",
        )}
      >
        {label}
      </label>
      {children(id)}
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : hint ? (
        <p className="text-muted-foreground text-sm">{hint}</p>
      ) : null}
    </div>
  );
}

/** The heading over a group of controls that no single label fits. */
export const fieldLegend = "text-muted-foreground mb-1.5 text-[15px]";

export function TextField({
  label,
  hint,
  error,
  ...rest
}: ComponentProps<typeof BaseInput> & { label: ReactNode; hint?: ReactNode; error?: string | null }) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(id) => <BaseInput id={id} aria-invalid={error ? true : undefined} {...rest} />}
    </Field>
  );
}

const badges = {
  good: ["check", "text-brand"],
  warn: ["warn", "text-destructive"],
  bad: ["cross", "text-destructive"],
  plain: [null, "bg-accent text-accent-foreground px-2.5"],
} as const satisfies Record<string, readonly [PatternName | null, string]>;

export function Badge({ tone = "plain", children }: { tone?: keyof typeof badges; children: ReactNode }) {
  const [mark, color] = badges[tone];
  return (
    <span
      className={cn(
        "inline-flex min-h-[22px] items-center gap-1.5 rounded-full text-sm leading-5 font-medium whitespace-nowrap",
        color,
      )}
    >
      {mark ? <Glyph mark={mark} size={13} /> : null}
      {children}
    </span>
  );
}

const notices = {
  warn: ["warn", "bg-destructive-soft", "text-destructive"],
  bad: ["cross", "bg-destructive-soft", "text-destructive"],
  good: ["check", "bg-brand-soft", "text-brand"],
} as const satisfies Record<string, readonly [PatternName, string, string]>;

export function Notice({ tone, children }: { tone: keyof typeof notices; children: ReactNode }) {
  const [mark, ground, color] = notices[tone];
  return (
    <div role={tone === "bad" ? "alert" : "status"} className={cn("flex gap-3.5 rounded-[20px] px-5 py-3.5", ground)}>
      <span className={cn("mt-0.5", color)}>
        <Glyph mark={mark} size={17} />
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** A page opens with one big sentence: the point in bold, the rest of it in a serif. */
export function Page({
  title,
  lead,
  actions,
  children,
}: {
  title: ReactNode;
  lead?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 pt-8">
        <h1 className="max-w-[900px] min-w-0 flex-[1_1_480px] font-serif text-[clamp(26px,3.1vw,42px)] leading-[1.28] tracking-[-0.015em] text-pretty">
          <b className="font-sans font-bold">{title}</b>
          {lead}
        </h1>
        {actions ? <div className="flex flex-wrap items-center gap-2.5">{actions}</div> : null}
      </header>
      {children}
    </div>
  );
}

export function Section({
  title,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("flex min-w-0 flex-col gap-3", className)}>
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-3">
        <h2 className="text-[17px] font-semibold">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** One subject of a settings page: what it is on the left, its controls on the right. */
export function Part({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="grid gap-x-12 gap-y-5 border-t py-8 lg:grid-cols-[minmax(0,320px)_1fr]">
      <div>
        <h2 className="text-xl font-semibold">{title}</h2>
        {text ? <p className="text-muted-foreground mt-1">{text}</p> : null}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** A tinted box. Controls inside it turn white. */
export function Panel({
  title,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section data-on="panel" className={cn("bg-secondary min-w-0 rounded-[22px] px-[22px] pb-4", className)}>
      <div className="flex min-h-16 items-center justify-between gap-3">
        <h2 className="flex items-center gap-2.5 text-[17px] font-semibold">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}
