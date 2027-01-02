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

/** Why users get nothing from a channel, or null when they do. */
export function faultOf(channel: Channel, groups: readonly Group[]): string | null {
  if (channel.models.length === 0) return "没有模型";
  if (channel.models.every((model) => model.blocked)) return "模型均已停用";
  const holding = groups.filter((group) => group.channels.includes(channel.id));
  if (holding.length === 0) return "没有加入分组";
  return holding.every((group) => !group.enabled) ? "分组均已停用" : null;
}

/**
 * The channels in the order in which a request that follows the recommended order tries them: group by group, and in a
 * group as they are ordered there. Equal steps share the requests by weight.
 */
export function inTurn(channels: readonly Channel[], groups: readonly Group[]): { channel: Channel; step: number }[] {
  const found: { channel: Channel; step: number }[] = [];
  let step = -1;
  for (const group of groups.filter((other) => other.enabled && other.automatic)) {
    let first = true;
    for (const id of group.channels) {
      const channel = channels.find((other) => other.id === id);
      if (!channel || found.some((other) => other.channel === channel)) continue;
      if (first || !group.together.includes(id)) step += 1;
      first = false;
      found.push({ channel, step });
    }
  }
  return found;
}
