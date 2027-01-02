import type { ReactNode } from "react";
import { cellSize, idle, isNarrow } from "@/dots/field.ts";
import { halftone } from "@/dots/halftone.ts";
import { palette } from "@/dots/palette.ts";
import { box } from "@/dots/shapes.ts";
import { type Draw, Stage } from "@/dots/stage.tsx";

const name: Draw = ({ w, h }) => ({
  dots: halftone("Loom", box(w, h, isNarrow() ? 24 : 50), cellSize(), "ink"),
  tick: (pool, i, now, look) => {
    const wave =
      Math.sin(pool.toX[i]! * 0.012 - idle(now) * 0.002) * Math.cos(pool.toY[i]! * 0.018 + idle(now) * 0.0012);
    look.r *= 1 + wave * 0.16;
    look.y += wave * 3;
    if (wave > 0.6) look.c = palette.blue;
  },
});

export function SignedOutPage({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <main className="gutter pt-5 pb-12">
      <Stage label="Loom" draw={name} className="h-[clamp(200px,38vh,380px)]" />
      <div className="rise mx-auto mt-8 w-full max-w-[380px]">
        <h1 className="mb-5 text-center text-2xl font-bold">{title}</h1>
        {lead ? <p className="text-muted-foreground mb-5">{lead}</p> : null}
        {children}
      </div>
    </main>
  );
}
