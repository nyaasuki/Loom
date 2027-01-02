/** Helpers for the order in which a key tries its groups. */
import type { GroupChoice } from "./data";

type Serving = { id: string; tags: readonly string[]; automatic: boolean };

export function move<T>(items: readonly T[], from: number, to: number): T[] {
  const item = items[from];
  if (item === undefined || to < 0 || to >= items.length) return [...items];
  const rest = items.filter((_, index) => index !== from);
  return [...rest.slice(0, to), item, ...rest.slice(to)];
}

/** Where a row lands that is dragged by so many pixels: past every row that its leading edge is halfway over. */
export function landing(rows: readonly { top: number; height: number }[], from: number, by: number): number {
  const own = rows[from];
  if (!own) return from;
  const middle = ({ top, height }: { top: number; height: number }) => top + height / 2;
  if (by < 0) {
    const first = rows.findIndex((row) => middle(row) > own.top + by);
    return first < 0 ? from : Math.min(first, from);
  }
  const past = rows.filter((row, index) => index > from && middle(row) < own.top + own.height + by);
  return from + past.length;
}

/** The order in which the models of one tag try their groups. own is false while it follows the administrator's. */
export type Lane = { tag: string; ids: readonly string[]; own: boolean };

/** One lane for each tag that the groups offer. A chosen group that is gone stays, so that people see it. */
export function lanesOf(
  choice: GroupChoice | null,
  groups: readonly Serving[],
  tags: readonly { name: string }[],
): Lane[] {
  const automatic = groups.filter((group) => group.automatic).map((group) => group.id);
  const offered = tags.filter(({ name }) => groups.some((group) => group.tags.includes(name)));
  return offered.map(({ name }) => {
    const serves = (id: string) => groups.find((group) => group.id === id)?.tags.includes(name);
    // An order for everything says nothing about a tag that none of its groups has.
    const general = choice?.groups?.some(serves) ? choice.groups : null;
    const chosen = choice?.tags[name] ?? general;
    return { tag: name, ids: (chosen ?? automatic).filter((id) => serves(id) ?? true), own: chosen !== null };
  });
}

/** Gives one tag an order of its own, or with null the administrator's again. The others stay as they are. */
export function withLane(
  choice: GroupChoice | null,
  lanes: readonly Lane[],
  tag: string,
  ids: readonly string[] | null,
) {
  // An order for everything, as keys from earlier versions have, is spelled out so that one tag can leave it.
  const before = choice?.groups
    ? Object.fromEntries(lanes.filter((lane) => lane.own).map((lane) => [lane.tag, lane.ids]))
    : choice?.tags ?? {};
  const { [tag]: _, ...others } = before;
  const tags = ids ? { ...others, [tag]: ids } : others;
  return Object.keys(tags).length === 0 ? null : { groups: null, tags };
}

/** Splits at commas, including Chinese ones, and drops repeats. */
export const words = (text: string): string[] => [
  ...new Set(
    text
      .split(/[,，、\n]/)
      .map((word) => word.trim())
      .filter(Boolean),
  ),
];
