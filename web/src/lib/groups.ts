/** Helpers for the order in which a key tries its groups. */
import type { GroupChoice } from "./data";

type Tagged = { id: string; tags: readonly string[] };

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

/** Tags held by two or more of the chosen groups. Only those leave something to order. */
export function sharedTags(choice: GroupChoice, groups: readonly Tagged[]): string[] {
  const chosen = groups.filter((group) => choice.groups.includes(group.id));
  const tags = new Set(chosen.flatMap((group) => group.tags));
  return [...tags].filter((tag) => chosen.filter((group) => group.tags.includes(tag)).length > 1);
}

/** The chosen groups with this tag: first as ordered for the tag, then the others in the key's general order. */
export function tagOrder(choice: GroupChoice, tag: string, groups: readonly Tagged[]): string[] {
  const tagged = choice.groups.filter((id) => groups.find((group) => group.id === id)?.tags.includes(tag));
  const own = (choice.tags[tag] ?? []).filter((id) => tagged.includes(id));
  return [...own, ...tagged.filter((id) => !own.includes(id))];
}

/** Takes the group out of every order, and drops orders that are left empty. */
export function without(choice: GroupChoice, id: string): GroupChoice {
  const keep = (ids: readonly string[]) => ids.filter((other) => other !== id);
  const tags = Object.entries(choice.tags).map(([tag, ids]) => [tag, keep(ids)] as const);
  return { groups: keep(choice.groups), tags: Object.fromEntries(tags.filter(([, ids]) => ids.length > 0)) };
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

/** One order of groups. tag is null for the order that holds when no tag has its own. */
export type Lane = { tag: string | null; ids: readonly string[] };

/** Every order a key has: the general one first, then one for each tag that two or more of its groups share. */
export function lanesOf(choice: GroupChoice | null, groups: readonly (Tagged & { automatic: boolean })[]): Lane[] {
  if (!choice) return [{ tag: null, ids: groups.filter((group) => group.automatic).map((group) => group.id) }];
  return [
    { tag: null, ids: choice.groups },
    ...sharedTags(choice, groups).map((tag) => ({ tag, ids: tagOrder(choice, tag, groups) })),
  ];
}

/** Puts a new order into one lane. A general order that loses a group loses it under every tag too. */
export function withLane(choice: GroupChoice | null, { tag, ids }: Lane): GroupChoice {
  const before = choice ?? { groups: [], tags: {} };
  if (tag !== null) return { ...before, tags: { ...before.tags, [tag]: ids } };
  const gone = before.groups.filter((id) => !ids.includes(id));
  return { ...gone.reduce<GroupChoice>(without, before), groups: ids };
}

/** Loom finds a model's tags by these words in its name. */
export const covers = (keywords: readonly string[], model: string) =>
  keywords.some((word) => model.toLowerCase().includes(word.toLowerCase()));
