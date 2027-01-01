import { Switch as Root } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn.ts";

export function Switch({ className, ...props }: ComponentProps<typeof Root.Root>) {
  return (
    <Root.Root
      data-slot="switch"
      className={cn(
        "bg-faint data-[state=checked]:bg-brand relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors duration-300 disabled:opacity-45",
        className,
      )}
      {...props}
    >
      <Root.Thumb className="ease-spring block size-[22px] translate-x-1 rounded-full bg-white bg-[radial-gradient(circle,#5f5d56_1.3px,transparent_1.7px)] bg-[length:5.4px_5.4px] bg-[position:3px_3px] transition-transform duration-500 data-[state=checked]:translate-x-6 data-[state=checked]:bg-[radial-gradient(circle,#1f3dff_1.4px,transparent_1.8px)]" />
    </Root.Root>
  );
}
