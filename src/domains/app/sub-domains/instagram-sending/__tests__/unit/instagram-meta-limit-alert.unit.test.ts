import { describe, expect, it } from 'vitest';
import type { InstagramSendStopAcrossRow } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';
import {
  buildMetaLimitAlertDedupeKey,
  decideMetaLimitStops,
} from '@/domains/app/sub-domains/instagram-sending/workers/instagram-meta-limit-alert.processor.js';

const MINUTE = 60 * 1000;
const now = new Date('2026-12-21T12:00:00Z');
const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * MINUTE);

function row(overrides: Partial<InstagramSendStopAcrossRow>): InstagramSendStopAcrossRow {
  return {
    organizationPublicId: 'org_metalimittest0000001',
    organizationName: 'Acme',
    channelAccountId: 1,
    channelAccountPublicId: 'cha_metalimittest0000001',
    channelConnectionPublicId: 'chc_metalimittest0000001',
    displayName: '@acme.shop',
    lane: 'slow',
    reason: 'too_fast',
    errorCode: 4,
    errorSubcode: null,
    startedAt: at(1),
    stopUntil: new Date(at(1).getTime() + 15 * MINUTE),
    endedAt: null,
    ...overrides,
  };
}

/** The Meta-limit team alert's decision — pure: one alert per stop, never per lane. */
describe('Meta-limit team alert — which stops', () => {
  it('groups an organization-wide code-4 stop across accounts and lanes into one app_limit stop', () => {
    const second = {
      channelAccountId: 2,
      channelAccountPublicId: 'cha_metalimittest0000002',
      displayName: '@acme.outlet',
    };
    const stops = decideMetaLimitStops({
      stops: [
        row({ lane: 'all' }),
        row({ ...second, lane: 'slow' }),
        row({ ...second, lane: 'reply' }),
      ],
      now,
    });
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({ kind: 'app_limit', errorCode: 4 });
    expect(stops[0]?.accounts).toEqual([
      expect.objectContaining({ username: 'acme.shop', lanes: ['all'] }),
      expect.objectContaining({ username: 'acme.outlet', lanes: ['slow', 'reply'] }),
    ]);
    expect(buildMetaLimitAlertDedupeKey(stops[0]!)).toBe(
      `meta-limit:org_metalimittest0000001:app_limit:${String(at(1).getTime())}`,
    );
  });

  it("reads another too_fast code as one account's limit, keyed by the account", () => {
    const stops = decideMetaLimitStops({
      stops: [row({ errorCode: 613, errorSubcode: 1_234 })],
      now,
    });
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({ kind: 'account_limit', errorCode: 613, errorSubcode: 1_234 });
    expect(buildMetaLimitAlertDedupeKey(stops[0]!)).toBe(
      `meta-limit:org_metalimittest0000001:account_limit:${String(at(1).getTime())}:cha_metalimittest0000001`,
    );
  });

  it('skips other reasons and stops started over 15 minutes ago', () => {
    expect(
      decideMetaLimitStops({
        stops: [row({ reason: 'blocked' }), row({ startedAt: at(16) })],
        now,
      }),
    ).toEqual([]);
  });
});
