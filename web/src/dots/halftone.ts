import type { Box } from "./shapes.ts";
import type { Tint } from "./palette.ts";
import type { Dot } from "./pool.ts";

const SAMPLES = 6;
const FONT = '"Geist Variable", "Noto Sans SC Variable", "PingFang SC", "Microsoft YaHei", sans-serif';
let sheet: CanvasRenderingContext2D | null = null;

function ink(width: number, height: number): CanvasRenderingContext2D | null {
  sheet ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!sheet) return null;
  sheet.canvas.width = width;
  sheet.canvas.height = height;
  return sheet;
}

/** How much of each cell is covered, from 0 to 1, row by row. */
function coverage(context: CanvasRenderingContext2D, columns: number, rows: number): Float32Array {
  const width = columns * SAMPLES;
  const pixels = context.getImageData(0, 0, width, rows * SAMPLES).data;
  const cells = new Float32Array(columns * rows);
  for (let y = 0; y < rows * SAMPLES; y++)
    for (let x = 0; x < width; x++) {
      const cell = Math.floor(y / SAMPLES) * columns + Math.floor(x / SAMPLES);
      cells[cell] = cells[cell]! + pixels[(y * width + x) * 4 + 3]! / (255 * SAMPLES * SAMPLES);
    }
  return cells;
}

/** Sets text in dots: real type is sampled on a grid, and a dot's size follows how much ink its cell holds. */
export function halftone(text: string, area: Box, gap: number, c: Tint, g = 0): Dot[] {
  const columns = Math.floor(area.w / gap);
  const rows = Math.floor(area.h / gap);
  const context = columns < 2 || rows < 2 ? null : ink(columns * SAMPLES, rows * SAMPLES);
  if (!context) return [];
  const [width, height] = [columns * SAMPLES, rows * SAMPLES];
  let size = height * 1.3;
  const setFont = () => (context.font = `700 ${size}px ${FONT}`);
  setFont();
  const natural = context.measureText(text).width;
  if (natural > width * 0.98) {
    size *= (width * 0.98) / natural;
    setFont();
  }
  const measured = context.measureText(text);
  context.fillText(
    text,
    (width - measured.width) / 2,
    (height + measured.actualBoundingBoxAscent - measured.actualBoundingBoxDescent) / 2,
  );
  const left = area.x + (area.w - columns * gap) / 2 + gap / 2;
  const top = area.y + (area.h - rows * gap) / 2 + gap / 2;
  const dots: Dot[] = [];
  coverage(context, columns, rows).forEach((share, index) => {
    if (share <= 0.12) return;
    const column = index % columns;
    dots.push({
      x: left + column * gap,
      y: top + Math.floor(index / columns) * gap,
      r: Math.sqrt(share) * gap * 0.46,
      c,
      g,
      s: column / columns,
    });
  });
  return dots;
}

/** A drawing as dots inside a square from -0.5 to 0.5. */
export type Outline = readonly (readonly [x: number, y: number, r: number])[];

export function outlineOf(draw: (context: CanvasRenderingContext2D, side: number) => void, cells: number): Outline {
  const side = cells * SAMPLES;
  const context = ink(side, side);
  if (!context) return [];
  draw(context, side);
  const dots: [number, number, number][] = [];
  coverage(context, cells, cells).forEach((share, index) => {
    if (share > 0.16)
      dots.push([
        ((index % cells) + 0.5) / cells - 0.5,
        (Math.floor(index / cells) + 0.5) / cells - 0.5,
        (Math.sqrt(share) / cells) * 0.46,
      ]);
  });
  return dots;
}

export function letters(text: string, cells: number): Outline {
  return outlineOf((context, side) => {
    let size = side * 0.95;
    context.font = `700 ${size}px ${FONT}`;
    const natural = context.measureText(text).width;
    if (natural > side) {
      size *= side / natural;
      context.font = `700 ${size}px ${FONT}`;
    }
    const measured = context.measureText(text);
    context.fillText(
      text,
      (side - measured.width) / 2,
      (side + measured.actualBoundingBoxAscent - measured.actualBoundingBoxDescent) / 2,
    );
  }, cells);
}
