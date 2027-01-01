import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/checks";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { field } from "@/dots/field.ts";
import { cn } from "@/lib/cn.ts";
import { smallIcon } from "@/lib/icon.ts";
import { brands } from "./brands";
import { Icon } from "./icon";

const OWN = "自定义";
const kinds = [...brands.map(({ kind }) => kind), OWN] as const;
const tabs = kinds.map((kind) => [kind as string, kind] as const);
const all = brands.flatMap(({ marks }) => marks);
const isOwn = (icon: string) => icon !== "" && !icon.startsWith("brand:");

const nameOf = (icon: string) =>
  icon === ""
    ? "用名称生成"
    : icon.startsWith("data:")
      ? "上传的图片"
      : all.find((mark) => mark.icon === icon)?.label ?? "文字";

/** Picks a built-in mark by its kind or by search, or one of your own. Channels and groups share it. */
export function IconField({
  label = "图标",
  value,
  name,
  onChange,
}: {
  label?: string;
  value: string;
  name: string;
  onChange: (icon: string) => void;
}) {
  const [kind, setKind] = useState<string>(
    () =>
      brands.find(({ marks }) => marks.some((mark) => mark.icon === value))?.kind ?? (isOwn(value) ? OWN : kinds[0]!),
  );
  const [search, setSearch] = useState("");
  const [more, setMore] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(8);
  useLayoutEffect(() => {
    const measure = () => setFits(Math.max(1, Math.floor(((grid.current?.clientWidth ?? 400) + 2) / 52)));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [kind]);

  const needle = search.trim().toLowerCase();
  const found = needle
    ? all.filter((mark) => `${mark.icon.slice(6)} ${mark.label}`.toLowerCase().includes(needle))
    : brands.find((group) => group.kind === kind)?.marks ?? [];
  const cut = !needle && found.length > fits * 2;
  const shown = cut && !more ? found.slice(0, fits * 2 - 1) : [...found];
  const chosen = found.find((mark) => mark.icon === value);
  // The chosen mark must not hide behind "more".
  if (chosen && !shown.includes(chosen)) shown[shown.length - 1] = chosen;
  const choose = (icon: string) => {
    setNote(null);
    onChange(icon);
  };
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2.5">
      <p className="text-muted-foreground flex items-center gap-2.5 text-[15px]">
        {label}
        <Icon icon={value} name={name} size="sm" />
        <b key={value} className="text-foreground animate-[rise_300ms_var(--ease-out)] font-semibold">
          {nameOf(value)}
        </b>
      </p>
      <Segmented
        label="图标的种类"
        value={needle ? "" : kind}
        options={tabs}
        onChange={(next) => {
          setKind(next);
          setSearch("");
          setMore(false);
        }}
      />
      <Input
        type="search"
        aria-label="搜索图标"
        placeholder={`在 ${all.length} 个图标里搜索`}
        autoComplete="off"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {kind === OWN && !needle ? (
        <div className="flex flex-wrap items-center gap-2.5">
          <Chip pressed={value === ""} onPress={() => choose("")}>
            用名称生成
          </Chip>
          <Input
            aria-label="用文字做图标"
            boxClassName="w-36"
            maxLength={2}
            placeholder="一两个字"
            value={isOwn(value) && !value.startsWith("data:") ? value : ""}
            onChange={(event) => choose(event.target.value.trim())}
          />
          <Button variant="secondary" size="sm" asChild>
            <label className="cursor-pointer focus-within:outline-2">
              上传图片
              <input
                type="file"
                className="sr-only"
                accept="image/png,image/jpeg,image/webp"
                onChange={async (event) => {
                  const [file] = event.target.files ?? [];
                  event.target.value = "";
                  if (!file) return;
                  try {
                    onChange(await smallIcon(file));
                    setNote({ text: "已转成点阵", bad: false });
                  } catch (error) {
                    setNote({ text: error instanceof Error ? error.message : String(error), bad: true });
                  }
                }}
              />
            </label>
          </Button>
          {note ? (
            <span role="status" className={note.bad ? "text-destructive text-sm" : "text-muted-foreground text-sm"}>
              {note.text}
            </span>
          ) : null}
        </div>
      ) : (
        <div
          ref={grid}
          key={needle ? "search" : kind}
          className="grid grid-cols-[repeat(auto-fill,minmax(46px,1fr))] gap-1.5"
        >
          {shown.map(({ icon, label: text }, index) => (
            <button
              key={icon}
              type="button"
              aria-label={text}
              title={text}
              aria-pressed={icon === value}
              style={{ "--i": Math.min(index, 20) / 3 }}
              className={cn(
                "rise bg-secondary hover:bg-accent ease-spring grid h-[46px] place-items-center rounded-2xl transition-[background-color,color,scale] duration-300 hover:scale-105 active:scale-90",
                icon === value && "bg-primary text-primary-foreground hover:bg-primary",
              )}
              onClick={(event) => {
                if (event.detail > 0) field.burst(event.clientX, event.clientY);
                choose(icon);
              }}
            >
              <Icon icon={icon} name={text} className="bg-transparent!" />
            </button>
          ))}
          {cut ? (
            <button
              type="button"
              aria-expanded={more}
              aria-label={more ? "收起" : `更多，还有 ${found.length - shown.length} 个`}
              className="bg-secondary text-muted-foreground hover:bg-accent h-[46px] rounded-2xl text-sm font-medium"
              onClick={() => setMore(!more)}
            >
              {more ? "收起" : "更多"}
            </button>
          ) : null}
          {shown.length === 0 ? (
            <p className="text-muted-foreground col-span-full py-2">没有这个图标，可以在“{OWN}”里上传。</p>
          ) : null}
        </div>
      )}
    </div>
  );
}
