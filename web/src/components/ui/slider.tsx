import { Slider as Root } from "radix-ui";
import { cn } from "@/lib/cn.ts";

const string = "h-2 bg-[length:9px_8px] bg-repeat-x bg-[position:0_center]";

/** A string of dots with a knob on it. */
export function Slider({
  value,
  min,
  max,
  step,
  label,
  disabled,
  className,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  label: string;
  disabled?: boolean;
  className?: string;
  onChange: (value: number) => void;
}) {
  return (
    <Root.Root
      data-slot="slider"
      value={[Math.min(max, Math.max(min, value))]}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onValueChange={([next]) => next !== undefined && onChange(next)}
      className={cn(
        "relative flex h-11 min-w-0 flex-1 touch-none items-center select-none data-disabled:opacity-45",
        className,
      )}
    >
      <Root.Track
        className={cn("relative grow bg-[radial-gradient(circle,var(--faint)_1.5px,transparent_1.9px)]", string)}
      >
        <Root.Range
          className={cn("absolute bg-[radial-gradient(circle,var(--brand)_2.3px,transparent_2.7px)]", string)}
        />
      </Root.Track>
      <Root.Thumb
        aria-label={label}
        className="bg-brand ease-spring block size-6 cursor-grab rounded-full bg-[radial-gradient(circle,#fff_1.4px,transparent_1.8px)] bg-[length:6px_6px] bg-[position:3px_3px] shadow-[0_0_0_4px_var(--background)] transition-[scale,translate] duration-300 hover:scale-110 active:-translate-y-1 active:scale-125 active:cursor-grabbing in-data-[on=panel]:shadow-[0_0_0_4px_var(--secondary)] in-[[role=dialog]]:shadow-[0_0_0_4px_var(--popover)]"
      />
    </Root.Root>
  );
}
