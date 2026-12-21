import i18next from 'i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import { CHANNEL_FEATURE_KEYS } from '@/domains/app/sub-domains/channel-account/channel-account-capabilities.constants.js';
import { SUPPORTED_LANGUAGES } from '@/shared/constants/i18n.constants.js';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';

/**
 * fix-lane-eleven-edge-cases #39 (D15): the go-live / live-save problem `plan_lacks_feature` names
 * the feature in words — `errors:automationProblems.plan_lacks_feature` nests
 * `errors:channelFeatureNames.<feature>` — so the builder reads "Ask for their email needs a higher
 * plan.", never `"email_ask" needs a higher plan.`. Every channel feature has a name in every
 * server locale; a missing one would leak the raw key into the message.
 */
describe('channel feature names (fix-lane-eleven-edge-cases #39)', () => {
  // The server's own i18next set-up (the locale files, escapeValue off), as the API and worker run it.
  beforeAll(async () => {
    await initializeI18nextForBackgroundWork();
  });

  const cases = SUPPORTED_LANGUAGES.flatMap((language) =>
    CHANNEL_FEATURE_KEYS.map((feature) => ({ language, feature })),
  );

  it.each(cases)('$language names $feature in words', ({ language, feature }) => {
    const key = `errors:channelFeatureNames.${feature}`;
    expect(i18next.exists(key, { lng: language, fallbackLng: false })).toBe(true);
    const name = i18next.t(key, { lng: language });
    expect(name).not.toContain(feature);
    expect(name.trim().length).toBeGreaterThan(0);
  });

  it.each(cases)(
    "$language's plan_lacks_feature message names $feature by its name, never its key",
    ({ language, feature }) => {
      const message = i18next.t('errors:automationProblems.plan_lacks_feature', {
        lng: language,
        part: feature,
      });
      const name = i18next.t(`errors:channelFeatureNames.${feature}`, { lng: language });
      expect(message.startsWith(`${name} `)).toBe(true);
      expect(message).not.toContain(feature);
      expect(message).not.toContain('$t(');
      expect(message).not.toContain('channelFeatureNames');
    },
  );

  it('reads "Ask for their email needs a higher plan." in English', () => {
    expect(
      i18next.t('errors:automationProblems.plan_lacks_feature', { lng: 'en', part: 'email_ask' }),
    ).toBe('Ask for their email needs a higher plan.');
  });
});
