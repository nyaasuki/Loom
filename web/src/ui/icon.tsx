import { Glyph } from "@/dots/glyph.tsx";
import { shapeOf } from "@/dots/patterns.ts";
import { cn } from "@/lib/cn.ts";
import { pictureOf } from "./brands";

const sizes = {
  sm: "size-7 rounded-[11px] text-[12px]",
  md: "size-9 rounded-[13px] text-[14px]",
  lg: "size-12 rounded-[17px] text-[17px]",
};
const inner = { sm: "size-[17px]", md: "size-[21px]", lg: "size-7" };
const pixels = { sm: 15, md: 19, lg: 26 };

/** A built-in mark in the colour of the text, a picture, a few letters, or a pattern of dots made from the name. */
export function Icon({
  icon,
  name,
  small = false,
  size = small ? "sm" : "md",
  className,
}: {
  icon: string;
  name: string;
  small?: boolean;
  size?: keyof typeof sizes;
  className?: string;
}) {
  const picture = pictureOf(icon);
  return (
    <span
      aria-hidden="true"
      className={cn(
        "bg-secondary in-data-[on=panel]:bg-card inline-grid shrink-0 place-items-center overflow-hidden leading-none font-semibold transition-colors",
        sizes[size],
        className,
      )}
    >
      {picture?.startsWith("data:") ? (
        <img src={picture} alt="" className={cn("object-contain", inner[size])} />
      ) : picture ? (
        <span
          className={cn("bg-current [mask-position:center] [mask-repeat:no-repeat] [mask-size:contain]", inner[size])}
          style={{ maskImage: `url("${picture}")` }}
        />
      ) : icon && !icon.startsWith("brand:") ? (
        icon
      ) : (
        <Glyph mark={shapeOf(name)} size={pixels[size]} />
      )}
    </span>
  );
}

export { IconField } from "./icon-field";
