/** What channels and groups can really do, by the rules of routing.py. */
import type { Channel, Group, Model } from "./data";

/** The models a channel answers for now. */
export const workingModels = (channel: Channel): readonly Model[] =>
  channel.enabled ? channel.models.filter((model) => !model.blocked) : [];

/** The channels of a group that answer for at least one model. */
export const workingChannels = (group: Group, channels: readonly Channel[]): Channel[] =>
  channels.filter((channel) => group.channels.includes(channel.id) && workingModels(channel).length > 0);

/**
 * The earlier group that already uses every channel of this one. Each channel is tried once in a request, under the
 * first group that has it, so the later group is no backup.
 */
export function shadowOf(group: Group, groups: readonly Group[], channels: readonly Channel[]): Group | null {
  const own = workingChannels(group, channels);
  const before = groups.slice(0, groups.indexOf(group)).filter((other) => other.enabled);
  if (!group.enabled || own.length === 0) return null;
  return before.find((other) => own.every((channel) => other.channels.includes(channel.id))) ?? null;
}

/**
 * The channels in the order in which a request of a key without its own choice tries them: group by group, and within
 * a group by priority. Equal steps share the requests by weight. Without an automatic group the others stand in.
 */
export function inTurn(channels: readonly Channel[], groups: readonly Group[]): { channel: Channel; step: number }[] {
  const order = (open: readonly Group[]) =>
    channels.flatMap((channel) => {
      const at = open.findIndex((group) => group.channels.includes(channel.id));
      return at < 0 ? [] : [{ channel, at }];
    });
  const open = groups.filter((group) => group.enabled);
  const automatic = order(open.filter((group) => group.automatic));
  const found = (automatic.some(({ channel }) => channel.enabled) ? automatic : order(open)).toSorted(
    (a, b) => a.at - b.at || a.channel.rules.priority - b.channel.rules.priority,
  );
  let step = -1;
  return found.map(({ channel, at }, index) => {
    const last = found[index - 1];
    if (!last || last.at !== at || last.channel.rules.priority !== channel.rules.priority) step += 1;
    return { channel, step };
  });
}
