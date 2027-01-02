import { mix, palette, type Rgb, type Tint } from "./palette.ts";

/** Where a dot should be. g names the thing it belongs to, and s is its place along that thing, from 0 to 1. */
export type Dot = { x: number; y: number; r: number; c: Tint; g?: number; s?: number; owner?: number };

export const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
export const ease = (t: number) => (t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2);
export const smooth = (t: number) => t * t * (3 - 2 * t);

/** How brightly one light with a tail shines at a place: 1 at its head, 0 where the tail ends. */
export const comet = (behind: number, tail: number) => (behind < 0 || behind >= tail ? 0 : (1 - behind / tail) ** 1.5);

export type Flight = { ms?: number; spread?: number; still?: boolean };

const place = (x: number, y: number) => `${Math.round(x)},${Math.round(y)}`;

/** A fixed set of dots. aim() gives them new places, and they fly there from wherever they are. */
export class Pool {
  readonly count: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly r: Float32Array;
  readonly toX: Float32Array;
  readonly toY: Float32Array;
  readonly toR: Float32Array;
  readonly g: Int32Array;
  readonly s: Float32Array;
  readonly owner: Int32Array;
  readonly tint: Tint[];
  private readonly fromX: Float32Array;
  private readonly fromY: Float32Array;
  private readonly fromR: Float32Array;
  private readonly fromColor: Rgb[];
  private readonly start: Float64Array;
  private readonly length: Float32Array;
  private readonly bend: Float32Array;

  constructor(count: number) {
    const floats = () => new Float32Array(count);
    this.count = count;
    this.x = floats();
    this.y = floats();
    this.r = floats();
    this.toX = floats();
    this.toY = floats();
    this.toR = floats();
    this.fromX = floats();
    this.fromY = floats();
    this.fromR = floats();
    this.s = floats();
    this.bend = floats();
    this.length = floats().fill(1);
    this.start = new Float64Array(count);
    this.g = new Int32Array(count);
    this.owner = new Int32Array(count).fill(-1);
    this.tint = new Array<Tint>(count).fill("dim");
    this.fromColor = new Array<Rgb>(count).fill(palette.dim);
  }

  /** Moves one dot along, and says how far it got, from 0 to 1. */
  step(i: number, now: number): number {
    const t = clamp((now - this.start[i]!) / this.length[i]!, 0, 1);
    if (t >= 1) {
      this.x[i] = this.toX[i]!;
      this.y[i] = this.toY[i]!;
      this.r[i] = this.toR[i]!;
      return 1;
    }
    const e = ease(t);
    const arc = Math.sin(t * Math.PI);
    const dx = this.toX[i]! - this.fromX[i]!;
    const dy = this.toY[i]! - this.fromY[i]!;
    this.x[i] = this.fromX[i]! + dx * e - dy * arc * this.bend[i]!;
    this.y[i] = this.fromY[i]! + dy * e + dx * arc * this.bend[i]!;
    const shrink = 1 - 0.3 * arc * Math.min(1, (Math.abs(dx) + Math.abs(dy)) / 60);
    this.r[i] = (this.fromR[i]! + (this.toR[i]! - this.fromR[i]!) * e) * shrink;
    return t;
  }

  color(i: number, now: number): Rgb {
    const to = palette[this.tint[i]!];
    const from = this.fromColor[i]!;
    const t = clamp((now - this.start[i]!) / this.length[i]!, 0, 1);
    if (t >= 1 || from === to) return to;
    return mix(from, to, t);
  }

  /** Dots that already sit on a wanted place stay there. The others share out the remaining places from left to right. */
  aim(list: readonly Dot[], now: number, { ms = 850, spread = 380, still = false }: Flight = {}) {
    const { count } = this;
    const wanted = list.slice(0, count);
    const colors = Array.from({ length: count }, (_, i) => this.color(i, now));
    for (let i = 0; i < count; i++) this.step(i, now);
    const [x, y, r] = [this.x.slice(), this.y.slice(), this.r.slice()];

    const source = new Int32Array(wanted.length).fill(-1);
    const target = new Int32Array(count).fill(-1);
    const sitting = new Map<string, number>();
    for (let i = 0; i < count; i++) if (this.toR[i]! > 0) sitting.set(place(this.toX[i]!, this.toY[i]!), i);
    wanted.forEach((dot, k) => {
      const i = sitting.get(place(dot.x, dot.y));
      if (i === undefined || target[i] !== -1) return;
      target[i] = k;
      source[k] = i;
    });

    const live: number[] = [];
    const spare: number[] = [];
    for (let i = 0; i < count; i++) if (target[i] === -1) (r[i]! > 0.2 ? live : spare).push(i);
    const open = wanted.map((_, k) => k).filter((k) => source[k] === -1);
    live.sort((a, b) => x[a]! - x[b]!);
    open.sort((a, b) => wanted[a]!.x - wanted[b]!.x);
    const origin = new Int32Array(count).fill(-1);
    open.forEach((k, j) => {
      // With too few dots on screen, one splits into several. With too many, the rest fade where they are.
      const parent = live.length > 0 ? live[Math.floor((j * live.length) / open.length)]! : -1;
      const own = live.length >= open.length ? parent : live[j] ?? spare[j - live.length];
      if (own === undefined) return;
      target[own] = k;
      origin[own] = parent;
    });

    let low = Infinity;
    let high = -Infinity;
    for (const dot of wanted) {
      low = Math.min(low, dot.x);
      high = Math.max(high, dot.x);
    }
    for (let i = 0; i < count; i++) {
      const k = target[i]!;
      const dot = k === -1 ? undefined : wanted[k];
      const from = origin[i]! === -1 ? i : origin[i]!;
      const split = origin[i]! !== -1 && origin[i] !== i;
      const fresh = dot !== undefined && origin[i] === -1 && source[k] !== i;
      this.fromX[i] = fresh ? dot.x : x[from]!;
      this.fromY[i] = fresh ? dot.y : y[from]!;
      this.fromR[i] = fresh ? 0 : r[from]! * (split ? 0.5 : 1);
      this.fromColor[i] = colors[from]!;
      this.toX[i] = dot ? dot.x : x[i]!;
      this.toY[i] = dot ? dot.y : y[i]!;
      this.toR[i] = dot ? dot.r : 0;
      if (dot) this.tint[i] = dot.c;
      this.g[i] = dot?.g ?? (dot ? 0 : -1);
      this.s[i] = dot?.s ?? 0;
      this.owner[i] = dot?.owner ?? -1;
      const far = Math.hypot(this.toX[i]! - this.fromX[i]!, this.toY[i]! - this.fromY[i]!) > 3;
      const delay = dot ? ((dot.x - low) / (high - low || 1)) * spread : 0;
      this.start[i] = still ? -1e9 : now + delay + Math.random() * 90;
      this.length[i] = still ? 1 : far ? ms * (0.75 + Math.random() * 0.5) : ms * 0.55;
      this.bend[i] = (Math.random() - 0.5) * 0.5;
    }
  }

  /** Moves dots at once, without a flight, because the page under them moved. */
  shift(owner: number, dx: number, dy: number) {
    for (let i = 0; i < this.count; i++) {
      if (this.owner[i] !== owner) continue;
      for (const axis of [this.fromX, this.toX, this.x]) axis[i] = axis[i]! + dx;
      for (const axis of [this.fromY, this.toY, this.y]) axis[i] = axis[i]! + dy;
    }
  }

  /** Slides one thing to a new place in a straight line. fromX and fromY say how far it is from that place now. */
  slide(owner: number, g: number, dx: number, dy: number, now: number, ms: number, fromX?: number, fromY?: number) {
    for (let i = 0; i < this.count; i++) {
      if (this.owner[i] !== owner || this.g[i] !== g || this.toR[i]! <= 0) continue;
      this.fromX[i] = fromX === undefined ? this.x[i]! : this.toX[i]! + fromX;
      this.fromY[i] = fromY === undefined ? this.y[i]! : this.toY[i]! + fromY;
      this.fromR[i] = this.toR[i]!;
      this.toX[i] = this.toX[i]! + dx;
      this.toY[i] = this.toY[i]! + dy;
      this.start[i] = ms > 0 ? now : -1e9;
      this.length[i] = Math.max(1, ms);
      this.bend[i] = 0;
    }
  }
}
