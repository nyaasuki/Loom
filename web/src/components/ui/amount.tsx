/** An amount of money picked from presets, on a string of dots, or typed. */
import { type ChangeEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { field } from "@/dots/field.ts";
import { Glyph } from "@/dots/glyph.tsx";
import { cssColor } from "@/dots/palette.ts";
import { clamp } from "@/dots/pool.ts";
import { useCalm } from "@/dots/use-field.ts";
import { cn } from "@/lib/cn.ts";

const presets = [5, 20, 50, 100];
const dollars = (amount: number) => `$${amount.toLocaleString("en-US")}`;

/** How the string moves: a knob on a spring that lifts it, and a swing that fades. */
type Swing = {
  typing: boolean;
  held: boolean;
  near: boolean;
  caret: number;
  place: number;
  speed: number;
  lift: number;
  rising: number;
  flat: number;
  flattening: number;
  swing: number;
  at: number;
};

function draw(canvas: HTMLCanvasElement, string: Swing, share: number, now: number, still: boolean) {
  const g = canvas.getContext("2d");
  const [w, h] = [canvas.clientWidth, canvas.clientHeight];
  if (!g || w === 0) return;
  const density = Math.min(devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(w * density)) {
    canvas.width = Math.round(w * density);
    canvas.height = Math.round(h * density);
  }
  const goal = string.typing ? string.caret : 16 + (w - 32) * clamp(share, 0, 1);
  const lift = string.typing ? 0 : string.held ? 1 : string.near ? 0.4 : 0;
  const flat = string.typing ? 1 : 0;
  if (still) Object.assign(string, { place: goal, speed: 0, lift: 0, rising: 0, flat, flattening: 0, swing: 0 });
  else {
    const dt = Math.min(0.034, (now - string.at) / 1000 || 0.016) / 4;
    const [pull, drag] = string.held ? [2600, 90] : [210, 21];
    for (let step = 0; step < 4; step++) {
      string.speed += ((goal - string.place) * pull - string.speed * drag) * dt;
      string.place += string.speed * dt;
      string.rising += ((lift - string.lift) * 420 - string.rising * 17) * dt;
      string.lift += string.rising * dt;
      string.flattening += ((flat - string.flat) * 190 - string.flattening * 20) * dt;
      string.flat += string.flattening * dt;
    }
    string.swing = Math.max(string.swing * Math.exp(-dt * 12.8), Math.min(1, Math.abs(string.speed) / 620));
  }
  string.at = now;
  g.setTransform(density, 0, 0, density, 0, 0);
  g.clearRect(0, 0, w, h);
  const [blue, rest] = [cssColor("blue"), cssColor("dim")];
  const typed = clamp(string.flat, 0, 1);
  const middle = h / 2 + 5 + (h / 2 - 9) * string.flat;
  const count = Math.round((w - 32) / 8);
  const gap = (w - 32) / count;
  const dot = (x: number, y: number, r: number, color: string) => {
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, Math.max(0, r), 0, 7);
    g.fill();
  };
  const sway = (x: number) => {
    const d = x - string.place;
    const ends = clamp(Math.min((x - 10) / 50, (w - 10 - x) / 50), 0, 1);
    const wave = Math.sin(Math.abs(d) * 0.1 - now * 0.016) * 7 * string.swing * Math.exp(-Math.abs(d) / 95);
    return -string.lift * 13 * Math.exp(-((d / 34) ** 2)) + wave * ends * Math.min(1, Math.abs(d) / 24);
  };
  for (let i = 0; i <= count; i++) {
    const x = 16 + i * gap + ((i / count) * 24 - 12) * typed;
    const d = Math.abs(x - string.place);
    if (d < (15 + string.lift * 3) * (1 - typed)) continue;
    const on = x < string.place;
    const near = Math.exp(-((d / 46) ** 2));
    const breath = still || !on ? 0 : Math.max(0, Math.sin(i * 0.32 - now * 0.0035)) ** 8 * 0.7;
    dot(x, middle + sway(x), (on ? 1.9 + near * 1.6 : 1.5 + near * 0.9) + breath, on ? blue : rest);
  }
  if (typed > 0.97) return;
  const stretch = 1 + Math.min(0.16, Math.abs(string.speed) / 5200);
  g.save();
  g.translate(string.place, middle - string.lift * 13);
  g.scale(stretch, 1 / stretch);
  dot(0, 0, (11 + string.lift * 2.5) * (1 - typed), blue);
  const eye = (3.2 + string.lift * 0.8) * (1 - typed);
  for (const [x, y] of [
    [-1, -1],
    [1, -1],
    [0, 0],
    [-1, 1],
    [1, 1],
  ] as const)
    dot(x * eye, y * eye, 1.5 * (1 - typed), "#fff");
  g.restore();
}

export function AmountDial({
  value,
  onChange,
  label = "自定义金额",
  least = 0,
  most = 1_000_000,
  choices = presets,
}: {
  /** As typed, so that an unfinished number survives. */
  value: string;
  onChange: (value: string) => void;
  label?: string;
  /** Amounts have to be above 0 and not below this. */
  least?: number;
  most?: number;
  choices?: readonly number[];
}) {
  const id = useId();
  const calm = useCalm();
  const canvas = useRef<HTMLCanvasElement>(null);
  const number = useRef<HTMLInputElement>(null);
  const [typing, setTyping] = useState(false);
  const amount = Number(value) || 0;
  const top = Math.min(most, Math.max(200, Math.ceil(amount / 100) * 100));
  const bottom = Math.max(1, Math.ceil(least));
  const share = (amount - bottom) / Math.max(1, top - bottom);
  const string = useRef<Swing>({
    typing: false,
    held: false,
    near: false,
    caret: 0,
    place: -1,
    speed: 0,
    lift: 0,
    rising: 0,
    flat: 0,
    flattening: 0,
    swing: 0,
    at: 0,
  });
  const goal = useRef(share);
  goal.current = share;
  const wrong = value.trim() !== "" && !(amount > 0 && amount >= least && amount <= most);

  useLayoutEffect(() => {
    string.current.typing = typing;
    const input = number.current;
    const pen = canvas.current?.getContext("2d");
    if (typing && input && pen) {
      // The string's knob becomes the end of the line under the last digit.
      pen.font = getComputedStyle(input).font;
      string.current.caret = Math.min(
        (canvas.current?.clientWidth ?? 0) - 12,
        input.offsetLeft + pen.measureText(value).width,
      );
      if (!field.calm) string.current.swing = Math.min(1, string.current.swing + 0.55);
    }
    if (calm && canvas.current) draw(canvas.current, string.current, goal.current, performance.now(), true);
  }, [typing, value, calm]);
  useEffect(() => {
    if (calm) return;
    let frame = 0;
    const loop = (now: number) => {
      const first = string.current.place < 0;
      if (canvas.current) draw(canvas.current, string.current, goal.current, now, first);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [calm]);
  useEffect(() => {
    const release = () => (string.current.held = false);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, []);

  return (
    <div>
      <div role="group" aria-label="常用金额" className="flex flex-wrap gap-2">
        {choices.map((choice) => (
          <button
            key={choice}
            type="button"
            aria-pressed={amount === choice}
            className="bg-secondary hover:bg-accent aria-pressed:bg-primary aria-pressed:text-primary-foreground ease-spring min-h-11 flex-1 rounded-full px-4 font-semibold transition-[background-color,color,scale] duration-300 active:scale-95"
            onClick={() => {
              onChange(String(choice));
              if (!field.calm) string.current.swing = 1;
            }}
          >
            {dollars(choice)}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="hover:bg-secondary text-muted-foreground -mx-3 mt-2 flex min-h-11 w-[calc(100%+24px)] items-center gap-2 rounded-[14px] px-3 text-[15px] transition-colors"
        onClick={() => {
          setTyping(!typing);
          if (!typing)
            requestAnimationFrame(() => {
              number.current?.focus();
              number.current?.select();
            });
        }}
      >
        <span className="mr-auto">{label}</span>
        <span className="text-brand flex items-center gap-2 font-semibold">
          {typing ? "用滑动条" : "输入数字"}
          <Glyph mark={typing ? "slider" : "keys"} size={17} />
        </span>
      </button>
      <div className="relative h-[84px]">
        <input
          type="range"
          aria-label={label}
          aria-valuetext={`${amount} 美元`}
          min={bottom}
          max={top}
          value={clamp(amount, bottom, top)}
          disabled={typing}
          className="peer absolute inset-x-0 top-0 z-[1] m-0 h-[62px] w-full cursor-grab opacity-0 active:cursor-grabbing disabled:pointer-events-none"
          onPointerDown={() => (string.current.held = true)}
          onPointerEnter={(event) => (string.current.near = event.pointerType !== "touch")}
          onPointerLeave={() => (string.current.near = false)}
          onChange={(event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value)}
        />
        <div
          className={cn(
            "absolute inset-x-0 top-0 flex h-14 items-center gap-1 px-1 text-[34px] font-semibold tracking-tight transition-[opacity,translate] duration-500 ease-out",
            typing ? "z-[2]" : "pointer-events-none translate-y-3.5 opacity-0",
          )}
        >
          <span aria-hidden="true" className="text-muted-foreground">
            $
          </span>
          <input
            ref={number}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            maxLength={12}
            disabled={!typing}
            aria-label={`${label}，美元`}
            aria-describedby={`${id}-hint`}
            aria-invalid={wrong}
            className="caret-brand h-14 w-full min-w-0 flex-1 bg-transparent tabular-nums outline-none"
            value={value}
            onChange={(event) => {
              // Commas and full-width digits come along when amounts are pasted.
              const typed = event.target.value.normalize("NFKC").replace(/[^\d.]/g, "");
              if (/^\d*\.?\d*$/.test(typed)) onChange(typed);
            }}
          />
        </div>
        <canvas
          ref={canvas}
          aria-hidden="true"
          className="peer-focus-visible:outline-brand pointer-events-none absolute inset-x-0 top-0 h-[62px] w-full rounded-xl peer-focus-visible:outline-2"
        />
        <p
          id={`${id}-hint`}
          role="status"
          className={cn(
            "text-muted-foreground absolute inset-x-1 bottom-0 flex justify-between text-[13px] leading-[18px]",
            wrong && "text-destructive",
          )}
        >
          {wrong ? (
            amount > most ? (
              `最多 ${dollars(most)}`
            ) : (
              `金额要${least > 0 ? `不少于 ${dollars(least)}` : "大于 $0"}`
            )
          ) : typing ? (
            `最多 ${dollars(most)}`
          ) : (
            <>
              <span>{dollars(bottom)}</span>
              <span>{dollars(top)}</span>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
