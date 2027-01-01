/** Helpers for the order in which a key tries its groups. */
import type { GroupChoice } from "./data";

type Tagged = { id: string; tags: readonly string[] };

export function move<T>(items: readonly T[], from: number, to: number): T[] {
  const item = items[from];
  if (item === undefined || to < 0 || to >= items.length) return [...items];
  const rest = items.filter((_, index) => index !== from);
  return [...rest.slice(0, to), item, ...rest.slice(to)];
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
