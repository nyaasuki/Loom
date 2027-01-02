/** Helpers for the order in which a key tries its groups. */
import type { GroupChoice } from "./data";

type Tagged = { id: string; tags: readonly string[]; enabled?: boolean };
type Automatic = Tagged & { automatic: boolean };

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

/** What a key without a choice of its own uses: the automatic groups, in the administrator's order. */
export const automaticChoice = (groups: readonly Automatic[]): GroupChoice => ({
  groups: groups.filter((group) => group.automatic && group.enabled !== false).map((group) => group.id),
  tags: {},
});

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

/** One order of groups. tag is null for models that no tag covers. */
export type Lane = { tag: string | null; ids: readonly string[] };

/**
 * Every order a key has: one for each tag that a group offers, then the general one. A tag stays when the key uses
 * none of its groups, so that people see why such requests fail.
 */
export function lanesOf(choice: GroupChoice, groups: readonly Tagged[]): Lane[] {
  const tags = new Set(groups.filter((group) => group.enabled !== false).flatMap((group) => group.tags));
  return [...[...tags].map((tag) => ({ tag, ids: tagOrder(choice, tag, groups) })), { tag: null, ids: choice.groups }];
}

/** Puts a new order into one lane. A general order that loses a group loses it under every tag too. */
export function withLane(before: GroupChoice, { tag, ids }: Lane): GroupChoice {
  if (tag !== null) return { ...before, tags: { ...before.tags, [tag]: ids } };
  const gone = before.groups.filter((id) => !ids.includes(id));
  return { ...gone.reduce<GroupChoice>(without, before), groups: ids };
}

/** Loom finds a model's tags by these words in its name. */
export const covers = (keywords: readonly string[], model: string) =>
  keywords.some((word) => model.toLowerCase().includes(word.toLowerCase()));

/** The lane that holds for a model. As when it is routed, a tag with an order of its own comes first. */
export function tagFor(
  model: string,
  choice: GroupChoice,
  lanes: readonly Lane[],
  all: readonly { name: string; keywords: readonly string[] }[],
): string | null {
  const fitting = all.filter(({ name, keywords }) => covers(keywords, model) && lanes.some(({ tag }) => tag === name));
  return (fitting.find(({ name }) => name in choice.tags) ?? fitting[0])?.name ?? null;
}
