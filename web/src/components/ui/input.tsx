import { type ComponentProps, type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { Glyph } from "@/dots/glyph.tsx";
import { cn } from "@/lib/cn.ts";
import { FieldLine } from "./field-line";

const box =
  "group/field bg-secondary hover:bg-accent focus-within:bg-card in-data-[on=panel]:bg-card relative flex min-h-[52px] w-full items-center gap-2 rounded-[26px] px-5 transition-[background-color,box-shadow] duration-300 ease-out focus-within:shadow-[0_0_0_2px_var(--brand),0_10px_26px_rgb(31_61_255/0.12)] has-disabled:opacity-60";
const bare =
  "text-foreground caret-brand placeholder:text-muted-foreground min-h-[46px] w-full min-w-0 flex-1 appearance-none bg-transparent text-base outline-none [-moz-appearance:textfield] placeholder:transition-opacity focus:placeholder:opacity-60 [&::-webkit-inner-spin-button]:hidden [&::-webkit-search-cancel-button]:hidden";
const wrong = "animate-[shake_380ms] shadow-[0_0_0_2px_var(--destructive)]";
const tool =
  "text-muted-foreground hover:bg-accent hover:text-foreground active:text-brand ease-spring relative z-[1] -mr-2.5 grid size-8 shrink-0 place-items-center rounded-full transition-[background-color,color,scale] duration-300 active:scale-[0.82]";

/** Writes a value as if it had been typed, so that React's onChange runs. */
function write(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

type InputProps = ComponentProps<"input"> & {
  /** Shown inside the box, such as a dollar sign. */
  before?: ReactNode;
  boxClassName?: string;
  /** Adds buttons that change a number by this much. */
  nudge?: number;
};

export function Input({ className, boxClassName, before, nudge, ref, type = "text", ...props }: InputProps) {
  const inner = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState(false);
  const invalid = props["aria-invalid"] === true || props["aria-invalid"] === "true";
  const search = type === "search";
  const keepFocus = (event: React.PointerEvent) => event.preventDefault();
  return (
    <span data-slot="input" className={cn(box, invalid && wrong, boxClassName)}>
      {search ? (
        <span className="text-muted-foreground group-focus-within/field:text-brand transition-colors">
          <Glyph mark={props.value ? "findTurn" : "find"} size={17} />
        </span>
      ) : null}
      {before ? <span className="text-muted-foreground">{before}</span> : null}
      <input
        {...props}
        ref={(element) => {
          inner.current = element;
          if (typeof ref === "function") ref(element);
          else if (ref) ref.current = element;
        }}
        type={type === "password" && shown ? "text" : type}
        className={cn(bare, className)}
      />
      {nudge ? <Steps input={inner} step={nudge} /> : null}
      {type === "password" ? (
        <button
          type="button"
          aria-label={shown ? "隐藏输入内容" : "显示输入内容"}
          className={tool}
          onPointerDown={keepFocus}
          onClick={() => setShown(!shown)}
        >
          <Glyph mark={shown ? "eye" : "eyeShut"} size={16} />
        </button>
      ) : null}
      {search && props.value ? (
        <button
          type="button"
          aria-label="清空"
          className={tool}
          onPointerDown={keepFocus}
          onClick={() => inner.current && write(inner.current, "")}
        >
          <Glyph mark="cross" size={13} />
        </button>
      ) : null}
      <FieldLine invalid={invalid} />
    </span>
  );
}

/** Keyboards have the arrow keys for this, so the buttons are for pointers only. */
function Steps({ input, step }: { input: RefObject<HTMLInputElement | null>; step: number }) {
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const change = (direction: 1 | -1) => {
    const element = input.current;
    if (!element || element.disabled) return;
    const now = Number(element.value) || 0;
    const low = element.min === "" ? -Infinity : Number(element.min);
    const high = element.max === "" ? Infinity : Number(element.max);
    const next = (direction > 0 ? Math.floor(now / step + 1e-6) + 1 : Math.ceil(now / step - 1e-6) - 1) * step;
    write(element, String(Number(Math.min(high, Math.max(low, next)).toFixed(6))));
  };
  const hold = (direction: 1 | -1) => {
    let pause = 420;
    const again = () => {
      change(direction);
      timer.current = window.setTimeout(again, pause);
      pause = Math.max(60, pause * 0.72);
    };
    again();
  };
  const release = () => clearTimeout(timer.current);
  return (
    <span aria-hidden="true" className="-mr-2.5 flex">
      {([-1, 1] as const).map((direction) => (
        <button
          key={direction}
          type="button"
          tabIndex={-1}
          className={cn(tool, "mr-0")}
          onPointerDown={(event) => {
            event.preventDefault();
            hold(direction);
          }}
          onPointerUp={release}
          onPointerLeave={release}
          onPointerCancel={release}
        >
          <Glyph mark={direction > 0 ? "plus" : "minus"} size={14} />
        </button>
      ))}
    </span>
  );
}

export function Textarea({
  className,
  boxClassName,
  ...props
}: ComponentProps<"textarea"> & { boxClassName?: string }) {
  return (
    <span data-slot="textarea" className={cn(box, boxClassName)}>
      <textarea
        rows={2}
        {...props}
        className={cn(bare, "block field-sizing-content resize-none py-3 leading-6", className)}
      />
      <FieldLine />
    </span>
  );
}
