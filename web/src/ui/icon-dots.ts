import { useEffect, useMemo, useState } from "react";
import { letters, type Outline, outlineOf } from "@/dots/halftone.ts";
import { patterns, shapeOf } from "@/dots/patterns.ts";
import { pictureOf } from "./brands";

export type Marked = { icon: string; name: string };
const CELLS = 19;

/** A pattern of 5 by 5 as an outline. Every lit place is made of nine dots. */
function patternOutline(bits: string): Outline {
  return [...bits].flatMap((bit, index) =>
    bit === "1"
      ? Array.from(
          { length: 9 },
          (_, part) =>
            [
              ((index % 5) + ((part % 3) + 0.5) / 3) / 5 - 0.5,
              (Math.floor(index / 5) + (Math.floor(part / 3) + 0.5) / 3) / 5 - 0.5,
              0.029,
            ] as const,
        )
      : [],
  );
}

async function load(address: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = address;
  await image.decode();
  return image;
}

/** Photos have no transparent ground. There, a dot's size follows how far its colour is from the corner's. */
function inked(image: HTMLImageElement, side: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  const scale = side / Math.max(image.width, image.height);
  const [w, h] = [image.width * scale, image.height * scale];
  const [left, top] = [(side - w) / 2, (side - h) / 2];
  context.drawImage(image, left, top, w, h);
  const picture = context.getImageData(0, 0, side, side);
  const { data } = picture;
  const corner = ((Math.ceil(top) + 1) * side + Math.ceil(left) + 1) * 4;
  const [red, green, blue] = [data[corner] ?? 0, data[corner + 1] ?? 0, data[corner + 2] ?? 0];
  let clear = 0;
  for (let y = Math.ceil(top) + 1; y < side - top - 1; y += 3)
    for (let x = Math.ceil(left) + 1; x < side - left - 1; x += 3) if (data[(y * side + x) * 4 + 3]! < 60) clear++;
  if (clear > 12) return canvas;
  for (let i = 0; i < data.length; i += 4) {
    const away = Math.hypot(data[i]! - red, data[i + 1]! - green, data[i + 2]! - blue) / 150;
    data[i + 3] = data[i + 3]! * Math.min(1, away);
  }
  context.putImageData(picture, 0, 0);
  return canvas;
}

const made = new Map<string, Outline>();
const keyOf = ({ icon, name }: Marked) => icon || `:${name}`;

async function make({ icon, name }: Marked): Promise<Outline> {
  const picture = pictureOf(icon);
  if (!picture) return icon && !icon.startsWith("brand:") ? letters(icon, CELLS) : patternOutline(shapeOf(name));
  const image = await load(picture);
  return outlineOf((context, side) => {
    if (picture.startsWith("data:")) context.drawImage(inked(image, side), 0, 0);
    else context.drawImage(image, 0, 0, side, side);
  }, CELLS);
}

/** The icon made of dots, or its name's pattern while it loads. */
export const iconDots = (item: Marked): Outline => made.get(keyOf(item)) ?? patternOutline(shapeOf(item.name));
export const markDots = (mark: string): Outline => patternOutline(patterns[mark as keyof typeof patterns] ?? mark);

/** True once iconDots knows every icon. The value changes when new ones arrive, so it can go into a dependency list. */
export function useIconDots(items: readonly Marked[]): number {
  const [version, setVersion] = useState(0);
  const wanted = useMemo(() => items.filter((item) => !made.has(keyOf(item))), [items]);
  useEffect(() => {
    let gone = false;
    void Promise.all(
      wanted.map(async (item) => {
        // A mark that fails to load keeps the pattern made from its name.
        made.set(keyOf(item), await make(item).catch(() => patternOutline(shapeOf(item.name))));
      }),
    ).then(() => gone || wanted.length === 0 || setVersion((before) => before + 1));
    return () => {
      gone = true;
    };
  }, [wanted]);
  return version;
}
