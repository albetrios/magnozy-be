import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import {
  createInstagramTeam,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  CONTACTS_PATH,
  contactPath,
  insertContact,
  insertInstagramAccount,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { generateTestToken } from '@/tests/helpers/test-auth.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';

const NUL = '\u0000';
const THREE_ZERO_WIDTH_SPACES = '\u200b\u200b\u200b';
const ORGANIZATIONS_PATH = testApiPath('/tenancy/organizations');
const ACTIVE_ORGANIZATION_PATH = testApiPath('/tenancy/organization');
const CONVERSATIONS_PATH = testApiPath('/app/social/instagram/conversations');

/** The error envelope these tests read. */
interface ErrorBody {
  error: { type: string; code: string; errors?: { field: string; message: string }[] };
}

/** The `errors[].field` values of a refusal. */
function refusedFieldsOf(response: InjectHttpResult): string[] {
  return ((response.json() as ErrorBody).error.errors ?? []).map((error) => error.field);
}

/** Asserts the normal 400 validation shape naming `field` — never the masked 500. */
function expectRefusedOn({ response, field }: { response: InjectHttpResult; field: string }): void {
  expect(response.statusCode, response.body).toBe(400);
  const { error } = response.json() as ErrorBody;
  expect(error.type).toBe('validation_error');
  expect(error.code).toBe('invalid_field');
  expect(refusedFieldsOf(response)).toContain(field);
}

/**
 * The edge-case run's NUL and invisible-only text over HTTP (fix lane "text checks"): a team named
 * or renamed with U+0000 was a 500 (bug #6), a team named three U+200B was saved looking empty
 * (bug #7), and a NUL in a contact note, a contact property, the contact search or the inbox search
 * was a 500 (bug #35). Each is now the normal 400 validation error on its field, and nothing is
 * saved. The database, auth and permissions are real.
 */
describe('Request text checks — NUL and invisible-only text (bugs #6, #7, #35)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
  });

  describe('team create and rename', () => {
    async function createTeam(name: string): Promise<InjectHttpResult> {
      const user = await createTestUser();
      const token = await generateTestToken({ userId: user.public_id });
      return injectAuthenticated(app, {
        method: 'POST',
        url: ORGANIZATIONS_PATH,
        token,
        headers: { 'x-idempotency-key': `idem-${randomUUID()}` },
        payload: { name },
      });
    }

    async function renameTeam({
      team,
      name,
    }: {
      team: InstagramTeamFixture;
      name: string;
    }): Promise<InjectHttpResult> {
      return injectAuthenticated(app, {
        method: 'PATCH',
        url: ACTIVE_ORGANIZATION_PATH,
        token: team.ownerToken,
        payload: { name },
      });
    }

    async function readTeamName(team: InstagramTeamFixture): Promise<string> {
      const response = await injectAuthenticated(app, {
        method: 'GET',
        url: ACTIVE_ORGANIZATION_PATH,
        token: team.ownerToken,
      });
      expect(response.statusCode, response.body).toBe(200);
      return (response.json() as { data: { name: string } }).data.name;
    }

    it.each([
      ['a NUL inside the name (bug #6)', `Acme${NUL}Studio`],
      ['only a NUL (bug #6)', NUL],
      ['three zero-width spaces (bug #7)', THREE_ZERO_WIDTH_SPACES],
      ['whitespace around invisible characters (bug #7)', ` \u2060\ufeff\u00ad `],
    ])('refuses a new team named with %s on body.name', async (_label, name) => {
      expectRefusedOn({ response: await createTeam(name), field: 'body.name' });
    });

    it.each([
      ['a NUL inside the name (bug #6)', `Renamed${NUL}`],
      ['three zero-width spaces (bug #7)', THREE_ZERO_WIDTH_SPACES],
    ])('refuses a rename with %s and keeps the old name', async (_label, name) => {
      const team = await createInstagramTeam();
      const before = await readTeamName(team);

      expectRefusedOn({ response: await renameTeam({ team, name }), field: 'body.name' });
      expect(await readTeamName(team)).toBe(before);
    });

    it('still takes a name whose emoji is joined by a zero-width joiner', async () => {
      const name = 'Dev team 👩\u200d💻';
      const response = await createTeam(name);
      expect(response.statusCode, response.body).toBe(200);
      expect((response.json() as { data: { name: string } }).data.name).toBe(name);
    });
  });

  describe('contacts and the inbox', () => {
    let team: InstagramTeamFixture;
    let account: { id: number; public_id: string };

    beforeEach(async () => {
      team = await createInstagramTeam();
      account = await insertInstagramAccount({ organizationId: team.organization.id });
    });

    it('refuses a contact note with a NUL on body.note and saves nothing (bug #35)', async () => {
      const contact = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });

      const response = await injectAuthenticated(app, {
        method: 'PATCH',
        url: contactPath(contact.public_id),
        token: team.ownerToken,
        payload: { note: `VIP${NUL}` },
      });

      expectRefusedOn({ response, field: 'body.note' });
      expect((await readContactRow(contact.id))?.note).toBeNull();
    });

    it('refuses a contact property value with a NUL under body.properties (bug #35)', async () => {
      const contact = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });

      const response = await injectAuthenticated(app, {
        method: 'PATCH',
        url: contactPath(contact.public_id),
        token: team.ownerToken,
        payload: { properties: { plan: `gold${NUL}` } },
      });

      expect(response.statusCode, response.body).toBe(400);
      expect((response.json() as ErrorBody).error.code).toBe('invalid_field');
      expect(refusedFieldsOf(response).some((field) => field.startsWith('body.properties'))).toBe(
        true,
      );
    });

    it('refuses a contact search with a NUL on querystring.q (bug #35)', async () => {
      const response = await injectAuthenticated(app, {
        method: 'GET',
        url: `${CONTACTS_PATH}?channel_account_id=${account.public_id}&q=ana%00lee`,
        token: team.ownerToken,
      });

      expectRefusedOn({ response, field: 'querystring.q' });
    });

    it('refuses an inbox search with a NUL on querystring.q (bug #35)', async () => {
      const response = await injectAuthenticated(app, {
        method: 'GET',
        url: `${CONVERSATIONS_PATH}?q=ana%00lee`,
        token: team.ownerToken,
      });

      expectRefusedOn({ response, field: 'querystring.q' });
    });
  });
});
