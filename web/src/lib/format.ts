export type Range = { from: Date; to: Date };

/** Small request costs must not read as zero, so the precision grows as the amount shrinks. */
export function money(value: number | null | undefined): string {
  if (value === null || value === undefined) return "不限";
  const size = Math.abs(value);
  const digits = size === 0 || size >= 1 ? 2 : size >= 0.01 ? 4 : 6;
  const text = size.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: digits });
  return `${value < 0 ? "-" : ""}$${text}`;
}

export function perMillion(value: number | null): string {
  if (value === null) return "未定价";
  return `$${(value * 1_000_000).toLocaleString("en-US", { maximumFractionDigits: 4 })}`;
}

/** LiteLLM's id for whoever signs in with UI_USERNAME or the master key. */
export const BUILT_IN_ADMIN = "default_user_id";

export const userLabel = (id: string | null) => (id === BUILT_IN_ADMIN ? "内置管理员" : id);

export const count = (value: number) => value.toLocaleString("en-US");

export function compact(value: number): string {
  return new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

const dateTime = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

export function when(value: string | null): string {
  if (!value) return "从未";
  const zoned = /[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`;
  return dateTime.format(new Date(zoned));
}

export function dayKey(date: Date): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function lastDays(days: number, now = new Date()): Range {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
  return { from, to };
}

export function daysIn(range: Range): string[] {
  const length = Math.round((range.to.getTime() - range.from.getTime()) / 86_400_000);
  return Array.from({ length }, (_, index) =>
    dayKey(new Date(range.from.getFullYear(), range.from.getMonth(), range.from.getDate() + index)),
  );
}

const timeOfDay = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const shortDate = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** The time of day, with the date in front when it was not today. */
export function clock(value: string, now = new Date()): string {
  const at = new Date(value);
  return dayKey(at) === dayKey(now) ? timeOfDay.format(at) : shortDate.format(at);
}

/** The day alone, for things that hold for longer than a day. */
export const dayOf = (value: string) => monthDay(dayKey(new Date(value)));

export const monthDay = (key: string) => `${Number(key.slice(5, 7))} 月 ${Number(key.slice(8, 10))} 日`;

/** Names in Latin letters get a space before them in Chinese text. */
export const spaced = (name: string) => (/^[\w(]/.test(name) ? ` ${name}` : name);
