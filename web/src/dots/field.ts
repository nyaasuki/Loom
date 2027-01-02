import { palette, readPalette, type Rgb, type Tint } from "./palette.ts";
import { Points } from "./points.ts";
import { clamp, type Dot, ease, type Flight, Pool, smooth } from "./pool.ts";

/** What a dot looks like in one frame. tick may change it. */
export type Look = { x: number; y: number; r: number; c: Rgb; a: number };
export type Put = (x: number, y: number, r: number, c: Tint, alpha?: number) => void;

/** One picture made of dots. All places are relative to its element. */
export type Scene = {
  dots: readonly Dot[];
  /** Runs for every settled dot in every frame. */
  tick?: (pool: Pool, i: number, now: number, look: Look) => void;
  /** Draws more dots on top, such as moving requests. */
  paint?: (put: Put, now: number) => void;
  /** How strongly dots give way to the pointer. 0 keeps them still. */
  soft?: number;
};

type Source = {
  id: number;
  element: HTMLElement;
  scene: Scene;
  grid: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
};
type Ring = { x: number; y: number; start: number; tint: Tint; strength: number };
type Spark = {
  x: number;
  y: number;
  r: number;
  toX: number;
  toY: number;
  start: number;
  ms: number;
  bend: number;
  tint: Tint;
  fade: boolean;
};
type Curtain = { x: number; y: number; start: number; half: (() => void) | null; done: () => void };

const MARGIN = 400;
const MOTION = "loom-motion";
export type Motion = "system" | "on" | "off";

/** The one field of dots behind every page. Pages give it pictures, and the same dots fly from one to the next. */
class Field {
  readonly pool = new Pool(9000);
  /** The dots in an open sheet. They live above the page, in window coordinates. */
  readonly air = new Pool(2600);
  calm = false;
  private readonly sources = new Map<number, Source>();
  private readonly listeners = new Set<() => void>();
  private page: Points | null = null;
  private front: Points | null = null;
  private root: HTMLElement | null = null;
  private top = 0;
  private nextId = 1;
  private frame = 0;
  private last = 0;
  private flight: Flight | null = null;
  private rings: Ring[] = [];
  private sparks: Spark[] = [];
  private curtain: Curtain | null = null;
  private readonly pointer = { x: -999, y: -999, near: false, pull: 0 };

  /* ---------- setting up ---------- */

  attach(root: HTMLElement, page: HTMLCanvasElement, front: HTMLCanvasElement): () => void {
    this.root = root;
    this.page = new Points(page, 30_000);
    this.front = new Points(front, 12_000);
    const resized = new ResizeObserver(() => this.settle());
    resized.observe(root);
    const moved = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      this.pointer.x = event.clientX;
      this.pointer.y = event.clientY;
      this.pointer.near = !(event.target as Element | null)?.closest?.("[role=dialog],[role=listbox]");
    };
    const left = () => (this.pointer.near = false);
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const changed = () => this.readMotion();
    window.addEventListener("pointermove", moved);
    document.documentElement.addEventListener("pointerleave", left);
    media.addEventListener("change", changed);
    this.readMotion();
    readPalette();
    this.frame = requestAnimationFrame(this.draw);
    return () => {
      cancelAnimationFrame(this.frame);
      resized.disconnect();
      window.removeEventListener("pointermove", moved);
      document.documentElement.removeEventListener("pointerleave", left);
      media.removeEventListener("change", changed);
      this.root = this.page = this.front = null;
    };
  }

  motion(): Motion {
    const saved = localStorage.getItem(MOTION);
    return saved === "on" || saved === "off" ? saved : "system";
  }

  setMotion(motion: Motion) {
    if (motion === "system") localStorage.removeItem(MOTION);
    else localStorage.setItem(MOTION, motion);
    this.readMotion();
  }

  private readMotion() {
    const motion = this.motion();
    this.calm = motion === "off" || (motion === "system" && matchMedia("(prefers-reduced-motion: reduce)").matches);
    document.documentElement.toggleAttribute("data-calm", this.calm);
    for (const listener of this.listeners) listener();
  }

  onMotion = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /* ---------- pictures ---------- */

  add(element: HTMLElement, scene: Scene, grid: boolean, flight: Flight = {}): number {
    const id = this.nextId++;
    this.sources.set(id, { id, element, scene, grid, x: 0, y: 0, w: 0, h: 0 });
    this.plan(flight);
    return id;
  }

  change(id: number, scene: Scene, flight: Flight = {}) {
    const source = this.sources.get(id);
    if (!source) return;
    source.scene = scene;
    this.plan(flight);
  }

  remove(id: number) {
    if (this.sources.delete(id)) this.plan({});
  }

  private plan(flight: Flight) {
    const before = this.flight;
    this.flight = {
      ms: Math.max(before?.ms ?? 0, flight.ms ?? 850),
      spread: Math.max(before?.spread ?? 0, flight.spread ?? 380),
    };
  }

  /** Follows the page when it grows or moves, so that dots stay on their places. */
  settle() {
    for (const source of this.sources.values()) {
      const [x, y] = [source.x, source.y];
      this.locate(source);
      if (x !== source.x || y !== source.y) this.pool.shift(source.id, source.x - x, source.y - y);
    }
  }

  private locate(source: Source) {
    if (!this.root) return;
    // Entrance animations move the box but not its offsets, so the offsets say where it will come to rest.
    let [x, y] = [0, 0];
    for (let at: Element | null = source.element; at instanceof HTMLElement && at !== this.root; at = at.offsetParent) {
      x += at.offsetLeft;
      y += at.offsetTop;
    }
    Object.assign(source, { x, y, w: source.element.offsetWidth, h: source.element.offsetHeight });
  }

  private aim(now: number) {
    const flight = this.flight;
    if (!flight) return;
    this.flight = null;
    const all: Dot[] = [];
    for (const source of this.sources.values()) {
      this.locate(source);
      for (const dot of source.scene.dots)
        all.push({ ...dot, x: dot.x + source.x, y: dot.y + source.y, owner: source.id });
    }
    this.pool.aim(all, now, { ...flight, still: this.calm });
  }

  /* ---------- small effects ---------- */

  toPage(clientX: number, clientY: number): [number, number] {
    const bounds = this.root?.getBoundingClientRect();
    return [clientX - (bounds?.left ?? 0), clientY - (bounds?.top ?? 0)];
  }

  /** A wave through the dots of the page, from a point in the window. */
  ring(clientX: number, clientY: number, tint: Tint = "blue", strength = 1) {
    if (this.calm) return;
    const [x, y] = this.toPage(clientX, clientY);
    this.rings.push({ x, y, start: performance.now(), tint, strength });
    if (this.rings.length > 5) this.rings.shift();
  }

  ringOn(element: Element, tint: Tint = "blue", strength = 1) {
    const bounds = element.getBoundingClientRect();
    this.ring(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2, tint, strength);
  }

  burst(clientX: number, clientY: number, tint: Tint = "blue") {
    for (let i = 0; i < 18; i++) {
      const angle = (i / 18) * Math.PI * 2;
      const reach = 34 + Math.random() * 40;
      this.spark({
        x: clientX,
        y: clientY,
        r: 2 + Math.random() * 3,
        toX: clientX + Math.cos(angle) * reach,
        toY: clientY + Math.sin(angle) * reach,
        ms: 480 + Math.random() * 200,
        tint,
        fade: true,
      });
    }
  }

  spark(spark: Omit<Spark, "start" | "bend" | "fade"> & { delay?: number; bend?: number; fade?: boolean }) {
    if (this.calm || this.sparks.length > 4000) return;
    const { delay = 0, bend = 0, fade = false, ...rest } = spark;
    this.sparks.push({ ...rest, bend, fade, start: performance.now() + delay });
  }

  /** Lets a mark fall apart, for something that was deleted. */
  crumble(element: Element, tint: Tint = "ink") {
    const bounds = element.getBoundingClientRect();
    for (let i = 0; i < 70; i++) {
      const x = bounds.left + Math.random() * bounds.width;
      const y = bounds.top + Math.random() * bounds.height;
      this.spark({
        x,
        y,
        r: 3,
        toX: x + (Math.random() - 0.5) * 190,
        toY: y + 60 + Math.random() * 170,
        delay: Math.random() * 160,
        ms: 620 + Math.random() * 300,
        tint,
        fade: true,
      });
    }
  }

  /** Sends the dots of the open sheet to an element of the page. */
  fly(element: Element | null) {
    if (!element) return;
    const to = element.getBoundingClientRect();
    for (let i = 0; i < this.air.count; i++) {
      if (this.air.toR[i]! <= 1 || Math.random() > 0.6) continue;
      this.spark({
        x: this.air.x[i]!,
        y: this.air.y[i]!,
        r: this.air.r[i]!,
        toX: to.left + Math.random() * to.width,
        toY: to.top + Math.random() * to.height,
        delay: Math.random() * 320,
        ms: 700 + Math.random() * 300,
        bend: (Math.random() - 0.5) * 0.34,
        tint: "blue",
      });
    }
  }

  setAir(dots: readonly Dot[], flight: Flight = {}) {
    this.air.aim(dots, performance.now(), {
      ms: 420,
      spread: 120,
      ...flight,
      still: this.calm || flight.still === true,
    });
  }

  /** Covers the window with dots from one point, runs half while it is covered, and opens again. */
  cover(clientX: number, clientY: number, half: () => void): Promise<void> {
    if (this.calm || !this.front) {
      half();
      return Promise.resolve();
    }
    return new Promise((done) => {
      this.curtain = { x: clientX, y: clientY, start: performance.now(), half, done };
    });
  }

  /* ---------- drawing ---------- */

  private readonly draw = (now: number) => {
    this.frame = requestAnimationFrame(this.draw);
    if (document.hidden || (this.calm && !this.flight && now - this.last < 200)) return;
    this.last = now;
    if (!this.page || !this.front || !this.root) return;
    // Something above a picture can move it without the page growing, so nothing else tells.
    this.settle();
    this.aim(now);
    this.pointer.pull += ((this.pointer.near && !this.calm ? 1 : 0) - this.pointer.pull) * 0.12;
    this.rings = this.rings.filter((ring) => now - ring.start < 1500);

    const bounds = this.root.getBoundingClientRect();
    const height = Math.min(Math.ceil(bounds.height), window.innerHeight + MARGIN * 2);
    const seen = -bounds.top - MARGIN;
    if (Math.abs(seen - this.top) > MARGIN * 0.75 || this.top > bounds.height - height)
      this.top = Math.round(clamp(seen, 0, Math.max(0, bounds.height - height)));
    this.page.resize(Math.ceil(bounds.width), height);
    this.page.canvas.style.top = `${this.top}px`;
    this.drawPage(this.page, now, this.pointer.x - bounds.left, this.pointer.y - bounds.top);
    this.page.flush();

    this.front.resize(window.innerWidth, window.innerHeight);
    this.drawFront(this.front, now);
    this.front.flush();
  };

  private drawPage(page: Points, now: number, mouseX: number, mouseY: number) {
    const { pool, top } = this;
    const { pull } = this.pointer;
    const waves = this.rings.map((ring) => ({
      ...ring,
      reach: (now - ring.start) * 0.5,
      power: (1 - (now - ring.start) / 1500) * ring.strength,
    }));
    const wave = (x: number, y: number): readonly [number, Tint] => {
      let best = 0;
      let tint: Tint = "blue";
      for (const ring of waves) {
        const away = Math.abs(Math.hypot(x - ring.x, y - ring.y) - ring.reach);
        const power = away < 34 ? (1 - away / 34) * ring.power : 0;
        if (power > best) [best, tint] = [power, ring.tint];
      }
      return [best, tint];
    };

    for (const source of this.sources.values()) {
      if (!source.grid || source.w === 0) continue;
      const gap = window.innerWidth < 700 ? 17 : 22;
      const columns = Math.floor((source.w - 20) / gap);
      const rows = Math.floor((source.h - 20) / gap);
      const left = source.x + (source.w - columns * gap) / 2;
      const upper = source.y + (source.h - rows * gap) / 2;
      for (let row = 0; row <= rows; row++) {
        const y = upper + row * gap;
        if (y < top - 20 || y > top + window.innerHeight + MARGIN * 2) continue;
        for (let column = 0; column <= columns; column++) {
          const x = left + column * gap;
          const [power, tint] = waves.length > 0 ? wave(x, y) : ([0, "blue"] as const);
          const near = pull > 0.02 ? Math.max(0, 1 - Math.hypot(x - mouseX, y - mouseY) / 120) * pull : 0;
          const idle = this.calm ? 0 : Math.max(0, Math.sin(x * 0.011 + y * 0.016 - now * 0.0011)) ** 6 * 0.5;
          const color = near > 0.25 ? palette.soft : power > 0.2 ? palette[tint] : palette.dim;
          page.put(x, y - top, 1.1 + idle + near * 2.6 + power * 2.6, color, 0.95);
        }
      }
    }

    const look: Look = { x: 0, y: 0, r: 0, c: palette.ink, a: 1 };
    for (let i = 0; i < pool.count; i++) {
      const far = pool.step(i, now);
      if (pool.r[i]! < 0.15) continue;
      look.x = pool.x[i]!;
      look.y = pool.y[i]!;
      look.r = pool.r[i]!;
      look.a = 1;
      look.c = far >= 1 ? palette[pool.tint[i]!] : pool.color(i, now);
      const scene = this.sources.get(pool.owner[i]!)?.scene;
      if (far >= 1 && scene?.tick) scene.tick(pool, i, now, look);
      if (waves.length > 0) {
        const [power, tint] = wave(look.x, look.y);
        look.r *= 1 + power * 0.55;
        if (power > 0.35) look.c = palette[tint];
      }
      if (pull > 0.02) {
        const dx = look.x - mouseX;
        const dy = look.y - mouseY;
        const away = Math.hypot(dx, dy);
        if (away < 90) {
          const force = (1 - away / 90) ** 2 * pull * (scene?.soft ?? 1);
          look.x += (dx / (away || 1)) * force * 20;
          look.y += (dy / (away || 1)) * force * 20;
          look.r *= 1 - force * 0.3;
          if (force > 0.12) look.c = palette.blue;
        }
      }
      page.put(look.x, look.y - top, look.r, look.c, look.a);
    }
    for (const source of this.sources.values())
      source.scene.paint?.(
        (x, y, r, c, alpha) => page.put(x + source.x, y + source.y - top, r, palette[c], alpha),
        now,
      );
  }

  private drawFront(front: Points, now: number) {
    const { air } = this;
    for (let i = 0; i < air.count; i++) {
      air.step(i, now);
      if (air.r[i]! <= 0.15) continue;
      const breath = this.calm ? 1 : 1 + 0.1 * Math.sin(air.toX[i]! * 0.05 - now * 0.005);
      front.put(air.x[i]!, air.y[i]!, air.r[i]! * breath, air.color(i, now));
    }
    this.sparks = this.sparks.filter((spark) => {
      const t = clamp((now - spark.start) / spark.ms, 0, 1);
      const e = spark.fade ? 1 - (1 - t) ** 3 : ease(t);
      const arc = Math.sin(t * Math.PI) * spark.bend;
      const dx = spark.toX - spark.x;
      const dy = spark.toY - spark.y;
      const radius = spark.fade ? spark.r * (1 - t) : spark.r * (1 - t * 0.25);
      front.put(spark.x + dx * e - dy * arc, spark.y + dy * e + dx * arc, radius, palette[spark.tint]);
      return t < 1;
    });
    const { curtain } = this;
    if (!curtain) return;
    const [close, hold] = [620, 760];
    const gap = window.innerWidth < 700 ? 22 : 30;
    const reach = Math.hypot(
      Math.max(curtain.x, window.innerWidth - curtain.x),
      Math.max(curtain.y, window.innerHeight - curtain.y),
    );
    const age = now - curtain.start;
    for (let row = 0; row * gap <= window.innerHeight + gap; row++)
      for (let x = ((row % 2) * gap) / 2; x <= window.innerWidth + gap; x += gap) {
        const y = row * gap;
        const away = Math.hypot(x - curtain.x, y - curtain.y) / reach;
        const closing = clamp((age / close - away * 0.55) / 0.45, 0, 1);
        const opening = clamp(((age - hold) / close - away * 0.55) / 0.45, 0, 1);
        front.put(x, y, gap * 0.72 * smooth(age < hold ? closing : 1 - opening), palette.blue);
      }
    if (age > hold - 70 && curtain.half) {
      const { half } = curtain;
      curtain.half = null;
      half();
    }
    if (age > hold + close) {
      this.curtain = null;
      curtain.done();
    }
  }
}

export const field = new Field();

/** The time for movement that never ends. With motion off it stands still, and so does the movement. */
export const idle = (now: number) => (field.calm ? 0 : now);

/** The distance between dots in big pictures. */
export const cellSize = () => (window.innerWidth < 700 ? 5 : window.innerWidth < 1100 ? 7 : 8);
export const isNarrow = () => window.innerWidth < 700;
