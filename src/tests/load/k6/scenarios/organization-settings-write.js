import http from 'k6/http';
import { Counter } from 'k6/metrics';
import { API_PREFIX, THRESHOLDS } from '../helpers/config.js';
import { assertCondition, requireData, requireScopedCredentials } from '../helpers/checks.js';
import { authHeaders } from '../helpers/auth.js';
import {
  firstSwitchablePreference,
  preferenceGrid,
  preferenceValue,
} from '../helpers/notification-preferences.js';

/** Settings toggles are serialized per owner; readback and restoration are mandatory. */
const iterations = Number(__ENV.ITERATIONS || '20');
const completed = new Counter('settings_journeys_completed');
export const options = {
  scenarios: { settings: { executor: 'shared-iterations', vus: 1, iterations, maxDuration: '2m' } },
  thresholds: {
    ...THRESHOLDS,
    checks: ['rate==1'],
    settings_journeys_completed: [`count==${iterations}`],
  },
};
export function setup() {
  requireScopedCredentials();
}
/** Each resource: read, change one field, read back, then restore and confirm the original. */
function toggleAndRestoreEachResource(headers) {
  const resources = [
    [
      'PATCH',
      '/tenancy/organization/settings',
      'is_email_notifications_enabled',
      'organization-settings',
    ],
    ['PATCH', '/users/me/settings', 'is_dark_mode_enabled', 'user-settings'],
    ['PATCH', '/users/me', 'job_title', 'user-profile'],
    ['PATCH', '/tenancy/organization', 'name', 'organization-profile'],
  ].map(([method, path, field, name]) => ({ method, path, field, name }));
  for (const resource of resources) {
    const before = requireData(
      http.get(`${API_PREFIX}${resource.path}`, {
        headers,
        tags: { name: `get-${resource.name}` },
      }),
      resource.name,
    );
    const oldValue = before[resource.field];
    assertCondition(
      typeof oldValue === 'boolean' || typeof oldValue === 'string' || oldValue === null,
      `${resource.name}: restorable fixture`,
    );
    const changedValue = typeof oldValue === 'boolean' ? !oldValue : `k6 fixture update ${__ITER}`;
    try {
      requireData(
        http.request(
          resource.method,
          `${API_PREFIX}${resource.path}`,
          JSON.stringify({ [resource.field]: changedValue }),
          { headers, tags: { name: `patch-${resource.name}` } },
        ),
        resource.name,
      );
      const changed = requireData(
        http.get(`${API_PREFIX}${resource.path}`, {
          headers,
          tags: { name: `readback-${resource.name}` },
        }),
        resource.name,
      );
      assertCondition(
        changed[resource.field] === changedValue,
        `${resource.name}: toggle persisted`,
      );
    } finally {
      requireData(
        http.request(
          resource.method,
          `${API_PREFIX}${resource.path}`,
          JSON.stringify({ [resource.field]: oldValue }),
          { headers, tags: { name: `restore-${resource.name}` } },
        ),
        resource.name,
      );
      const restored = requireData(
        http.get(`${API_PREFIX}${resource.path}`, {
          headers,
          tags: { name: `restored-${resource.name}` },
        }),
        resource.name,
      );
      assertCondition(
        restored[resource.field] === oldValue,
        `${resource.name}: original value restored`,
      );
    }
  }
}

/**
 * Flip one notification switch, read it back, then set it back and confirm the original grid.
 *
 * @remarks
 * The preferences speak kinds × channels and a save changes only the items sent (UN10, P87), so
 * this flips the first channel a person may switch both ways and checks that exactly that cell
 * changed. A restored cell may read `is_default: false` (the row stays), so the effective grid —
 * every kind × channel `is_enabled` — is what must come back.
 */
function flipAndRestorePreference(headers) {
  const readPreferences = (tag) =>
    requireData(
      http.get(`${API_PREFIX}/users/me/notification-preferences`, { headers, tags: { name: tag } }),
      tag,
    );
  const putPreference = (item, tag) =>
    requireData(
      http.put(
        `${API_PREFIX}/users/me/notification-preferences`,
        JSON.stringify({ kinds: [item] }),
        { headers, tags: { name: tag } },
      ),
      tag,
    );
  const preferences = readPreferences('get-preferences');
  assertCondition(
    Array.isArray(preferences.kinds) && preferences.kinds.length > 0,
    'preference fixture lists kinds',
  );
  const original = firstSwitchablePreference(preferences);
  assertCondition(original !== null, 'preference fixture has a switchable channel');
  const flipped = { ...original, is_enabled: !original.is_enabled };
  const expectedGrid = preferenceGrid(preferences, flipped);
  try {
    const saved = putPreference(flipped, 'put-preferences');
    assertCondition(
      preferenceValue(saved, flipped) === flipped.is_enabled,
      'preference save answers the new value',
    );
    assertCondition(
      preferenceGrid(readPreferences('readback-preferences')) === expectedGrid,
      'only the flipped preference changed',
    );
  } finally {
    putPreference(original, 'restore-preferences');
    assertCondition(
      preferenceGrid(readPreferences('restored-preferences')) === preferenceGrid(preferences),
      'original preference grid restored',
    );
  }
}

export default function organizationSettingsWriteOps() {
  const { headers } = authHeaders(__ENV.TEST_TOKEN);
  toggleAndRestoreEachResource(headers);
  flipAndRestorePreference(headers);
  completed.add(1);
}
