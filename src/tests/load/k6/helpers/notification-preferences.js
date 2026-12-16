/**
 * The notification-preferences contract (feat-instagram-dm-sending UN10, P87): `GET
 * /users/me/notification-preferences` answers `{ kinds: [{ kind, types, channels: [{ channel,
 * is_enabled, is_default, is_locked, is_offered }] }] }` — every kind × channel, a missing row read
 * as the kind's default — and `PUT` takes `{ kinds: [{ kind, channel, is_enabled }] }` (one item or more)
 * and changes only the items sent. A locked channel cannot be set off and a channel not offered
 * cannot be set on (both `422`), so a round trip flips a channel that is offered and not locked.
 */

/**
 * The effective value of every kind × channel, sorted, so two reads compare as strings. `override`
 * (a PUT item) replaces that one cell — the grid a save of it should leave.
 */
export function preferenceGrid(preferences, override) {
  const cells = [];
  for (const kind of preferences?.kinds ?? []) {
    for (const channel of kind.channels ?? []) {
      const overridden = override?.kind === kind.kind && override?.channel === channel.channel;
      const isEnabled = overridden ? override.is_enabled : channel.is_enabled;
      cells.push(`${kind.kind}:${channel.channel}=${isEnabled}`);
    }
  }
  return cells.sort().join(',');
}

/** The first kind × channel a person may flip both ways, as a PUT item, or null when none is. */
export function firstSwitchablePreference(preferences) {
  for (const kind of preferences?.kinds ?? []) {
    for (const channel of kind.channels ?? []) {
      if (channel.is_offered !== false && !channel.is_locked) {
        return { kind: kind.kind, channel: channel.channel, is_enabled: channel.is_enabled };
      }
    }
  }
  return null;
}

/** The effective value of one kind × channel in a read, or undefined when it is not answered. */
export function preferenceValue(preferences, { kind, channel }) {
  return (preferences?.kinds ?? [])
    .find((candidate) => candidate.kind === kind)
    ?.channels?.find((candidate) => candidate.channel === channel)?.is_enabled;
}
