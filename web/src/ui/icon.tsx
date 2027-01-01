import { useState } from "react";
import { smallIcon } from "@/lib/icon.ts";
import { Button, Field, Input, Notice, Select } from "./basics";
import { brands, pictureOf } from "./brands";

/** The tile stays white in dark mode, because many brand marks are black. */
export function Icon({ icon, name, small = false }: { icon: string; name: string; small?: boolean }) {
  const picture = pictureOf(icon);
  const text = icon.startsWith("brand:") ? "" : icon;
  return (
    <span
      aria-hidden="true"
      className={`border-line inline-grid shrink-0 place-items-center overflow-hidden rounded-md border bg-white leading-none font-medium text-black ${small ? "size-5 text-[11px]" : "size-8"}`}
    >
      {picture ? (
        <img src={picture} alt="" className={small ? "size-3.5 object-contain" : "size-5.5 object-contain"} />
      ) : (
        text || Array.from(name)[0]
      )}
    </span>
  );
}

const sources = { letters: "文字或表情", upload: "上传图片" };

export function IconField({
  value,
  name,
  onChange,
}: {
  value: string;
  name: string;
  onChange: (icon: string) => void;
}) {
  const [source, setSource] = useState(() =>
    value.startsWith("data:") ? "upload" : value.startsWith("brand:") ? value : "letters",
  );
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <>
      <Field label="图标">
        {(id) => (
          <div className="flex flex-wrap items-center gap-2">
            <Icon icon={value} name={name} />
            <Select
              id={id}
              value={source}
              onChange={(event) => {
                setSource(event.target.value);
                onChange(event.target.value.startsWith("brand:") ? event.target.value : "");
              }}
            >
              {Object.entries(sources).map(([option, text]) => (
                <option key={option} value={option}>
                  {text}
                </option>
              ))}
              {brands.map(({ kind, marks }) => (
                <optgroup key={kind} label={kind}>
                  {marks.map(({ icon, label }) => (
                    <option key={icon} value={icon}>
                      {label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
            {source === "letters" ? (
              <Input
                aria-label="图标文字"
                className="max-w-24"
                maxLength={4}
                placeholder="最多 4 个"
                value={value}
                onChange={(event) => onChange(event.target.value)}
              />
            ) : null}
            {source === "upload" && !value ? (
              <input
                type="file"
                aria-label="上传图标"
                accept="image/png,image/jpeg,image/webp"
                className="min-w-0 flex-1 text-[13px]"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  try {
                    onChange(await smallIcon(file));
                    setProblem(null);
                  } catch (error) {
                    setProblem(error instanceof Error ? error.message : String(error));
                  }
                }}
              />
            ) : null}
            {source === "upload" && value ? <Button onClick={() => onChange("")}>换一张</Button> : null}
          </div>
        )}
      </Field>
      {problem ? <Notice tone="bad">{problem}</Notice> : null}
    </>
  );
}
