/** Testing models: one real request each, with the results kept as a row of dots. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { Textarea } from "@/components/ui/input";
import type { Scene } from "@/dots/field.ts";
import { palette } from "@/dots/palette.ts";
import type { Dot } from "@/dots/pool.ts";
import { useScene, useSize } from "@/dots/use-field.ts";
import { cn } from "@/lib/cn.ts";
import { actions, type Health, queries } from "@/lib/data";
import { count, when } from "@/lib/format.ts";
import { Field } from "@/ui/basics";

export type Probe = { busy: boolean; ok?: boolean; ms?: number | null; error?: string | null };
const AT_ONCE = 5;

/** Tests any number of models, at most five at a time, and remembers how each one went. */
export function useProbes() {
  const client = useQueryClient();
  const health = useQuery(queries.modelHealth()).data;
  const [probes, setProbes] = useState<ReadonlyMap<string, Probe>>(new Map());
  const busy = useRef(new Set<string>());
  const test = useCallback(
    async (ids: readonly string[]) => {
      const waiting = ids.filter((id) => !busy.current.has(id));
      const note = (id: string, probe: Probe) => setProbes((before) => new Map(before).set(id, probe));
      for (const id of waiting) busy.current.add(id);
      const results: boolean[] = [];
      const work = async () => {
        for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
          note(id, { busy: true });
          try {
            const result = await actions.checkModel(id);
            results.push(result.ok);
            note(id, { busy: false, ...result });
          } catch (error) {
            results.push(false);
            note(id, { busy: false, ok: false, error: error instanceof Error ? error.message : String(error) });
          }
          busy.current.delete(id);
        }
      };
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, waiting.length) }, work));
      await client.invalidateQueries({ queryKey: ["models", "health"] });
      return { passed: results.filter(Boolean).length, failed: results.filter((ok) => !ok).length };
    },
    [client],
  );
  const healthOf = (id: string) => health?.items.find((item) => item.model_id === id);
  return { probes, test, healthOf, everyHours: health?.every_hours ?? null };
}

/** What the last test found, in words. */
export function probeText(probe: Probe | undefined, health: Health | undefined): { text: string; bad: boolean } {
  if (probe?.busy) return { text: "正在连接", bad: false };
  const last = probe?.ok === undefined ? health?.points.at(-1) : { ok: probe.ok, ms: probe.ms ?? null, at: null };
  if (!last) return { text: "未测试", bad: false };
  const at = last.at ? `，${when(last.at)}` : "";
  if (!last.ok) return { text: `连接失败${at}`, bad: true };
  return { text: `连接正常${last.ms === null ? "" : `，${count(Math.round(last.ms))} 毫秒`}${at}`, bad: false };
}

const SLOTS = 24;

/** The same row of dots without the page's canvas, which lies under an open sheet. */
export function PlainPulse({ probe, health }: { probe: Probe | undefined; health: Health | undefined }) {
  const points = health?.points.slice(-SLOTS) ?? [];
  return (
    <svg
      viewBox={`0 0 ${SLOTS * 10} 10`}
      aria-hidden="true"
      className={cn("h-2.5 w-full max-w-60", probe?.busy && "animate-pulse")}
    >
      {Array.from({ length: SLOTS }, (_, place) => {
        const point = points[place - (SLOTS - points.length)];
        return (
          <circle
            key={place}
            cx={place * 10 + 5}
            cy={5}
            r={point ? 3.6 : 1.4}
            className={point ? (point.ok ? "fill-brand" : "fill-[var(--dot-coral)]") : "fill-faint"}
          />
        );
      })}
    </svg>
  );
}

/** One dot for each of the last tests, the newest on the right. Light runs along it while a test is under way. */
export function Pulse({ probe, health, name }: { probe: Probe | undefined; health: Health | undefined; name: string }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  const points = useMemo(() => health?.points.slice(-SLOTS) ?? [], [health]);
  const busy = probe?.busy ?? false;
  const scene = useMemo((): Scene | null => {
    if (w === 0) return null;
    const gap = Math.min(w / SLOTS, 12);
    const slowest = Math.max(1, ...points.map((point) => point.ms ?? 0));
    return {
      dots: Array.from({ length: SLOTS }, (_, place): Dot => {
        const point = points[place - (SLOTS - points.length)];
        return {
          x: gap * (place + 0.5),
          y: h / 2,
          r: point ? gap * (point.ok ? 0.28 + 0.14 * Math.sqrt((point.ms ?? 0) / slowest) : 0.42) : gap * 0.14,
          c: point ? (point.ok ? "blue" : "coral") : "dim",
          g: place,
          s: place / SLOTS,
        };
      }),
      soft: 0.4,
      tick: (pool, i, now, look) => {
        if (!busy) return;
        const e = (now / 650) % 2;
        const away = Math.abs(pool.s[i]! - (e < 1 ? e : 2 - e));
        if (away >= 0.2) return;
        look.r *= 1 + (1 - away / 0.2) * 1.1;
        look.c = palette.blue;
      },
    };
  }, [w, h, points, busy]);
  useScene(ref, scene, false, { ms: 500, spread: 150 });
  const label = health
    ? `${name} 近 30 天测试 ${count(health.checks)} 次，通过 ${count(health.passed)} 次`
    : `${name} 还没有测试记录`;
  return <div ref={ref} role="img" aria-label={label} title={label} className="h-6 min-w-0" />;
}

export function ModelLines({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Field label="手动添加（每行一个）" hint="名称不同时写成“名称 = 供应商模型”。同名模型可跨渠道切换。">
      {(id) => (
        <Textarea
          id={id}
          rows={4}
          spellCheck={false}
          placeholder={"gpt-4o\nclaude-sonnet = claude-sonnet-4-5"}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}
