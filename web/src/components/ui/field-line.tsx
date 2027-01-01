import { useEffect, useRef } from "react";
import { field } from "@/dots/field.ts";
import { palette, type Rgb } from "@/dots/palette.ts";
import { useLatest } from "@/dots/use-field.ts";

const GAP = 7;
type Bead = { r: number; c: [number, number, number] };
type Blow = { x: number; force: number; start: number };

/** How far the text in a control reaches, and where its caret is. */
function measure(control: HTMLElement, canvas: HTMLCanvasElement, pen: CanvasRenderingContext2D) {
  const style = getComputedStyle(control);
  pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const left =
    control.getBoundingClientRect().left - canvas.getBoundingClientRect().left + parseFloat(style.paddingLeft);
  if (!(control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement)) {
    const reach = left + control.offsetWidth;
    return { reach, caret: reach };
  }
  const { value } = control;
  const shown = control.type === "password" ? "•".repeat(value.length) : value.split("\n").at(-1) ?? "";
  const wide = (text: string) => pen.measureText(text).width;
  const at = value.includes("\n") ? shown.length : control.selectionEnd ?? shown.length;
  const reach = shown ? left + Math.min(wide(shown) - control.scrollLeft, control.clientWidth) : 0;
  return { reach, caret: left + wide(shown.slice(0, at)) - control.scrollLeft };
}

/**
 * The line of dots under a control. It stays away until the pointer or the caret comes near, and every letter makes it
 * swing. It listens to the control next to it, so the control itself stays an ordinary input.
 */
export function FieldLine({ invalid = false, open = false }: { invalid?: boolean; open?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const state = useLatest({ invalid, open });
  const wake = useRef<() => void>(() => {});
  useEffect(() => wake.current(), [invalid, open]);
  useEffect(() => {
    const canvas = ref.current;
    const box = canvas?.parentElement;
    const pen = canvas?.getContext("2d");
    if (!canvas || !box || !pen) return;
    let beads: Bead[] = [];
    let blows: Blow[] = [];
    let [width, height, frame, before] = [0, 0, 0, 0];
    let [pointer, reach, caret] = [-1, 0, 0];
    let [lit, litFrom, litAt] = [false, 0, -1e9];
    let pressed: number | null = null;

    const look = () => {
      const target = box.querySelector<HTMLElement>("input,textarea,[data-face]");
      if (target && width > 0) ({ reach, caret } = measure(target, canvas, pen));
    };
    const draw = (now: number) => {
      const pace = field.calm ? 1 : 1 - Math.exp(-Math.min(60, now - before) / 70);
      const bad = state().invalid;
      let moving = false;
      before = now;
      blows = blows.filter((blow) => now - blow.start < 900);
      pen.clearRect(0, 0, width, height);
      beads.forEach((bead, index) => {
        const x = (index + 0.5) * GAP;
        const on = field.calm || (now - litAt) * 0.9 > Math.abs(x - litFrom) ? lit : !lit;
        const under = x < reach;
        const tint: Rgb = bad ? palette.coral : on ? (under ? palette.blue : palette.soft) : palette.dim;
        let radius = on ? (under ? 2 : 1.4) : bad ? 1.6 : 0;
        if (pointer >= 0) radius += 1.5 * Math.exp(-(((x - pointer) / 22) ** 2));
        bead.r += (radius - bead.r) * pace;
        bead.c = bead.c.map((part, at) => part + (tint[at]! - part) * pace) as Bead["c"];
        if (Math.abs(radius - bead.r) > 0.02 || on !== lit) moving = true;
        let [lift, swell] = [0, 0];
        for (const blow of blows) {
          const age = now - blow.start;
          const away = (Math.abs(x - blow.x) - age * 0.24) / 13;
          const force = Math.exp(-away * away) * Math.exp(-age / 230);
          lift -= blow.force * force;
          swell += Math.abs(force);
        }
        if (bead.r < 0.12) return;
        pen.fillStyle = `rgb(${bead.c.map((part) => Math.round(part * 255)).join(" ")})`;
        pen.beginPath();
        pen.arc(x, height - 5 + lift, bead.r * (1 + Math.min(swell, 1) * 0.5), 0, 7);
        pen.fill();
      });
      frame = moving || blows.length > 0 ? requestAnimationFrame(draw) : 0;
    };
    const start = () => {
      if (frame) return;
      before = performance.now();
      frame = requestAnimationFrame(draw);
    };
    const strike = (x: number, force: number) => {
      if (!field.calm) blows = [...blows.slice(-7), { x, force, start: performance.now() }];
      start();
    };
    const turn = (on: boolean, from: number) => {
      [lit, litFrom, litAt] = [on, from, performance.now()];
      look();
      start();
    };
    const fit = () => {
      [width, height] = [canvas.clientWidth, canvas.clientHeight];
      const scale = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = width * scale;
      canvas.height = height * scale;
      pen.setTransform(scale, 0, 0, scale, 0, 0);
      const count = Math.floor(width / GAP);
      beads = Array.from({ length: count }, (_, index) => beads[index] ?? { r: 0, c: [...palette.dim] });
      look();
      start();
    };
    wake.current = () => {
      const { invalid: bad, open: opened } = state();
      if (bad) for (let part = 0; part < 4; part++) strike((width * (part + 0.5)) / 4, 5);
      if (opened !== lit && !box.contains(document.activeElement)) turn(opened, width / 2);
      start();
    };
    const from = (event: Event) => (event as PointerEvent).clientX - canvas.getBoundingClientRect().left;
    const listeners: readonly (readonly [string, (event: Event) => void])[] = [
      [
        "pointermove",
        (event) => {
          if ((event as PointerEvent).pointerType !== "mouse") return;
          pointer = from(event);
          start();
        },
      ],
      [
        "pointerleave",
        () => {
          pointer = -1;
          start();
        },
      ],
      ["pointerdown", (event) => (pressed = from(event))],
      [
        "focusin",
        () => {
          look();
          turn(true, pressed ?? caret);
          pressed = null;
        },
      ],
      ["focusout", () => turn(false, width / 2)],
      [
        "input",
        () => {
          const was = reach;
          look();
          strike(caret, reach < was ? -4 : 6);
        },
      ],
      [
        "keyup",
        () => {
          look();
          start();
        },
      ],
    ];
    for (const [name, listener] of listeners) box.addEventListener(name, listener);
    const resized = new ResizeObserver(fit);
    resized.observe(canvas);
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      for (const [name, listener] of listeners) box.removeEventListener(name, listener);
    };
  }, [state]);
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-5 bottom-px h-5 w-[calc(100%-40px)]"
    />
  );
}
