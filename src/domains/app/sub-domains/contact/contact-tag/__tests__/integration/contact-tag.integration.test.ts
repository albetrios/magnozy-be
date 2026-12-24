import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { INSTAGRAM_DATABASE_TASKS_QUEUE_NAME } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-database-tasks.queue.js';
import { CONTACT_BULK_ACTION_JOB_NAME } from '@/domains/app/sub-domains/contact/queues/contact-bulk-action.job.schema.js';
import type { InstagramSendTicketContext } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import { contact_tag_events } from '@/domains/app/sub-domains/contact/contact-tag-event/contact-tag-event.schema.js';
import { contact_tag_count_deltas } from '@/domains/app/sub-domains/contact/contact-tag-count-delta.schema.js';
import { contact_tags } from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.schema.js';
import { contact_bulk_actions } from '@/domains/app/sub-domains/contact/contact-bulk-action/contact-bulk-action.schema.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { CONTACT_TAG_LIST_MAX_COUNT } from '@/domains/app/sub-domains/contact/contact.constants.js';
import { applyOneSpellingMigration } from '@/domains/app/sub-domains/contact/contact-tag/__tests__/factories/contact-tag-one-spelling.factory.js';
import { runContactTagCountFoldDuty } from '@/domains/app/sub-domains/contact/workers/contact-tag-count-fold.processor.js';
import { runOrganizationScopedWorkerJob } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  readStagedAuditRows,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  CONTACT_BULK_ACTIONS_PATH,
  CONTACT_TAGS_PATH,
  CONTACTS_PATH,
  contactPath,
  foldPendingTagCountDeltas,
  insertContact,
  insertInstagramAccount,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';

/** The routes as registered (route coverage reads these literals). */
const CONTACT_TAG_ROUTE = '/contact-tags/:contact_tag_id';
const CONTACT_TAG_MERGE_ROUTE = '/contact-tags/merge';

/** `PATCH`, `DELETE /app/contact-tags/{contact_tag_id}` (routes 3, 5). */
function contactTagPath(contactTagPublicId: string): string {
  return testApiPath(`/app${CONTACT_TAG_ROUTE.replace(':contact_tag_id', contactTagPublicId)}`);
}

/** `POST /app/contact-tags/merge` (route 4). */
const CONTACT_TAG_MERGE_PATH = testApiPath(`/app${CONTACT_TAG_MERGE_ROUTE}`);

type TagEntry = {
  id: string;
  name: string;
  tag: string;
  color: string;
  contact_count: number;
  updated_at: string;
  used_by: { automation_count: number; segment_count: number };
};

/**
 * The tag screen (feat-notifications-links-tags-and-inbox routes-final § 2 — routes 2–5, ROUTE row
 * R5) over HTTP: the list's new fields and on-demand rows, rename / recolour, merge and delete with
 * their background jobs run as the worker runs them, the running-job 409, the stale 409, the
 * account mismatch 422, the gates and another organization's tags; and feat-launch-ui-api-gaps
 * § 9 (ROUTE row R9): the create route, one tag per name in any case (9-D1, 9-D5, 9-D6 — this
 * replaced L-D42's "case kept") and every tag listed, empty ones last (9-D4); and
 * fix-lane-three-and-five-edge-cases routes-final § 4 (ROUTE row R4, CT1–CT2): two spellings of a
 * new tag — in one save or two saves at once — end as one tag, and a remove takes the tag off
 * whatever capitals a contact holds it in, single and bulk; and its ROUTE row R9 (CT3–CT4): a typed
 * tag name over 50 characters, or of only invisible characters, answers 400 on every route that
 * takes one and nothing is saved. The database, auth, permissions, queue and audit are real.
 */
describe('Contact tag routes (list rows, rename, merge, delete)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let account: { id: number; public_id: string; channel_account_id: number };
  let tasks: Queue;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    tasks = new Queue(INSTAGRAM_DATABASE_TASKS_QUEUE_NAME, {
      connection: getBullMQConnectionOptions(),
      prefix: getBullMQKeyPrefix(),
    });
  });

  afterAll(async () => {
    await tasks.obliterate({ force: true });
    await tasks.close();
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    await tasks.obliterate({ force: true });
    team = await createInstagramTeam();
    account = await insertInstagramAccount({ organizationId: team.organization.id });
  });

  afterEach(async () => {
    await tasks.obliterate({ force: true });
  });

  /** A contact holding `tags` (on the team's account unless `onAccount` is given), with its tag counts recorded the way the contact routes record them. */
  async function contactOfTeam(tags: string[], onAccount: typeof account = account) {
    const contact = await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: onAccount.id,
      tags,
    });
    if (tags.length > 0) {
      await getOperatorDatabase()
        .insert(contact_tag_count_deltas)
        .values(
          tags.map((tag) => ({
            organization_id: team.organization.id,
            channel_account_id: onAccount.channel_account_id,
            tag,
            change: 1,
          })),
        );
      await foldPendingTagCountDeltas(team.organization.id);
    }
    return contact;
  }

  async function tagList(token = team.ownerToken): Promise<TagEntry[]> {
    const response = await injectAuthenticated(app, {
      method: 'GET',
      url: `${CONTACT_TAGS_PATH}?channel_account_id=${account.public_id}`,
      token,
    });
    expect(response.statusCode, response.body).toBe(200);
    return (response.json() as { data: TagEntry[] }).data;
  }

  async function tagNamed(name: string): Promise<TagEntry> {
    const entry = (await tagList()).find((each) => each.name === name);
    if (entry === undefined) throw new Error(`no tag ${name}`);
    return entry;
  }

  function patchTag({
    contactTagPublicId,
    payload,
    token = team.ownerToken,
  }: {
    contactTagPublicId: string;
    payload: Record<string, unknown>;
    token?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'PATCH',
      url: contactTagPath(contactTagPublicId),
      token,
      payload,
    });
  }

  function mergeTags({
    payload,
    token = team.ownerToken,
    idempotencyKey = randomUUID(),
  }: {
    payload: Record<string, unknown>;
    token?: string;
    idempotencyKey?: string | null;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: CONTACT_TAG_MERGE_PATH,
      token,
      payload,
      headers: idempotencyKey === null ? {} : { 'x-idempotency-key': idempotencyKey },
    });
  }

  /** `POST /app/contact-tags` (9-R1) with a fresh `X-Idempotency-Key` unless one is given (`null`: none). */
  function createTag({
    payload,
    token = team.ownerToken,
    idempotencyKey = randomUUID(),
  }: {
    payload: Record<string, unknown>;
    token?: string;
    idempotencyKey?: string | null;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: CONTACT_TAGS_PATH,
      token,
      payload,
      headers: idempotencyKey === null ? {} : { 'x-idempotency-key': idempotencyKey },
    });
  }

  /** Route 20 (`PATCH /app/contacts/{contact_id}`) as the owner. */
  function patchContact({
    contactPublicId,
    payload,
  }: {
    contactPublicId: string;
    payload: Record<string, unknown>;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'PATCH',
      url: contactPath(contactPublicId),
      token: team.ownerToken,
      payload,
    });
  }

  /** Route 21 (`POST /app/contacts/bulk-actions`) on the team's account, as the owner. */
  function startBulkAction(payload: Record<string, unknown>): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: CONTACT_BULK_ACTIONS_PATH,
      token: team.ownerToken,
      payload: { channel_account_id: account.public_id, ...payload },
      headers: { 'x-idempotency-key': `bulk-${randomUUID()}` },
    });
  }

  function deleteTag(contactTagPublicId: string, token = team.ownerToken) {
    return injectAuthenticated(app, {
      method: 'DELETE',
      url: contactTagPath(contactTagPublicId),
      token,
    });
  }

  /** Runs every queued bulk piece as the database-heavy task worker runs it, until none is left. */
  async function runQueuedPieces(): Promise<number> {
    const handler = app.appDomain.instagramSendWork.taskHandlers[CONTACT_BULK_ACTION_JOB_NAME];
    let ran = 0;
    for (let round = 0; round < 20; round += 1) {
      const jobs = await tasks.getJobs(['waiting', 'prioritized', 'delayed']);
      if (jobs.length === 0) return ran;
      for (const job of jobs) {
        const context: InstagramSendTicketContext = {
          jobId: String(job.id),
          runInDatabaseSlot: (callback) => callback(),
          returnTicket: async () => {
            throw new Error('not returned');
          },
        };
        await job.remove();
        await handler?.run({
          organizationPublicId: job.data.organizationPublicId,
          taskInput: handler.inputSchema.parse(job.data.taskInput),
          context,
        });
        ran += 1;
      }
    }
    throw new Error('pieces did not end');
  }

  function errorOf(response: InjectHttpResult): {
    reason?: string;
    detail?: string;
    errors?: Array<{ field: string; message?: string }>;
  } {
    return (response.json() as { error: Record<string, never> }).error;
  }

  async function tagEventsOf(contactId: number) {
    return getOperatorDatabase()
      .select({ tag: contact_tag_events.tag, kind: contact_tag_events.kind })
      .from(contact_tag_events)
      .where(eq(contact_tag_events.contact_id, contactId));
  }

  async function tagRowNames(): Promise<string[]> {
    const rows = await getOperatorDatabase()
      .select({ name: contact_tags.name })
      .from(contact_tags)
      .where(eq(contact_tags.organization_id, team.organization.id));
    return rows.map((row) => row.name).sort();
  }

  describe('GET /app/contact-tags (route 2, changed)', () => {
    it('makes a gray row on demand and answers id, name, color, updated_at and used_by — tag kept as an alias', async () => {
      await contactOfTeam(['vip']);
      await contactOfTeam(['vip', 'lead']);

      const tags = await tagList(team.viewerToken);

      expect(tags).toHaveLength(2);
      expect(tags[0]).toMatchObject({
        name: 'vip',
        tag: 'vip',
        color: 'gray',
        contact_count: 2,
        used_by: { automation_count: 0, segment_count: 0 },
      });
      expect(tags[0]?.id).toMatch(/^ctag_[a-z0-9]{21}$/);
      expect(Number.isNaN(Date.parse(tags[0]?.updated_at ?? ''))).toBe(false);
      // A second read keeps the same rows.
      expect((await tagList()).map((each) => each.id)).toEqual(tags.map((each) => each.id));
    });

    it("adding a tag in another case stores the account's spelling: 'vip' joins \"VIP\" — one tag (9-D5, 9-Q2, replaces L-D42)", async () => {
      await contactOfTeam(['VIP']);
      const vip = await tagNamed('VIP');
      const contact = await contactOfTeam([]);

      const response = await injectAuthenticated(app, {
        method: 'PATCH',
        url: contactPath(contact.public_id),
        token: team.ownerToken,
        payload: { add_tags: ['vip', 'VIP'] },
      });

      expect(response.statusCode, response.body).toBe(200);
      expect((await readContactRow(contact.id))?.tags).toEqual(['VIP']);
      expect(await tagEventsOf(contact.id)).toEqual([{ tag: 'VIP', kind: 'added' }]);
      const tags = await tagList();
      expect(tags.map((each) => each.name)).toEqual(['VIP']);
      expect(tags[0]).toMatchObject({ id: vip.id, contact_count: 2 });
    });

    it("the bulk add_tag stores the account's spelling too (9-D5)", async () => {
      await contactOfTeam(['VIP']);
      const contact = await contactOfTeam([]);

      const started = await injectAuthenticated(app, {
        method: 'POST',
        url: CONTACT_BULK_ACTIONS_PATH,
        token: team.ownerToken,
        payload: {
          channel_account_id: account.public_id,
          action: 'add_tag',
          tag: 'vip',
          contact_ids: [contact.public_id],
        },
        headers: { 'x-idempotency-key': `bulk-${randomUUID()}` },
      });

      expect(started.statusCode, started.body).toBe(200);
      await runQueuedPieces();
      expect((await readContactRow(contact.id))?.tags).toEqual(['VIP']);
      expect((await tagList()).map((each) => each.name)).toEqual(['VIP']);
    });
  });

  describe('PATCH /app/contact-tags/{contact_tag_id} (route 3)', () => {
    it('recolours without a job', async () => {
      await contactOfTeam(['vip']);
      const vip = await tagNamed('vip');

      const response = await patchTag({ contactTagPublicId: vip.id, payload: { color: 'teal' } });

      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        data: { id: vip.id, name: 'vip', color: 'teal', contact_count: 1, job: null },
        meta: { warnings: [] },
      });
      expect(await tasks.getJobs(['waiting', 'prioritized'])).toHaveLength(0);
    });

    it('renames now and swaps the name on its contacts through the job — counts moved, no tag events (CG1, CG3)', async () => {
      const jordan = await contactOfTeam(['vip', 'lead']);
      const avery = await contactOfTeam(['vip']);
      const vip = await tagNamed('vip');

      const response = await patchTag({
        contactTagPublicId: vip.id,
        payload: { name: '  Gold, members ' },
        token: team.editorToken,
      });

      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        data: { id: vip.id, name: 'Gold members', job: { is_queued: true, matched_count: 2 } },
      });
      expect(await runQueuedPieces()).toBe(1);
      expect((await readContactRow(jordan.id))?.tags).toEqual(['Gold members', 'lead']);
      expect((await readContactRow(avery.id))?.tags).toEqual(['Gold members']);
      expect(await tagEventsOf(jordan.id)).toEqual([]);
      expect(await tagNamed('Gold members')).toMatchObject({ id: vip.id, contact_count: 2 });
      expect((await tagList()).some((each) => each.name === 'vip')).toBe(false);
      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.contact_tag.update',
      });
      expect(audit).toHaveLength(1);
      expect(JSON.stringify(audit)).not.toContain('Gold');
    });

    it('a name another tag holds merges into it: held once, the source row goes at the last piece (CG3, L-D32)', async () => {
      const both = await contactOfTeam(['vip', 'gold']);
      const vipOnly = await contactOfTeam(['vip']);
      const vip = await tagNamed('vip');
      const gold = await tagNamed('gold');
      await patchTag({ contactTagPublicId: gold.id, payload: { color: 'yellow' } });

      const response = await patchTag({ contactTagPublicId: vip.id, payload: { name: 'gold' } });

      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        data: { id: gold.id, color: 'yellow', job: { matched_count: 2 } },
      });
      await runQueuedPieces();
      expect((await readContactRow(both.id))?.tags).toEqual(['gold']);
      expect((await readContactRow(vipOnly.id))?.tags).toEqual(['gold']);
      expect(await tagRowNames()).toEqual(['gold']);
      expect(await tagNamed('gold')).toMatchObject({ id: gold.id, contact_count: 2 });
    });

    it('a name another tag holds in another case merges into it, spelled its way; its own name in a new case is a plain rename (9-D6)', async () => {
      const both = await contactOfTeam(['vip', 'Gold']);
      const lead = await contactOfTeam(['lead']);
      const [vip, gold, leadTag] = await Promise.all([
        tagNamed('vip'),
        tagNamed('Gold'),
        tagNamed('lead'),
      ]);

      const merged = await patchTag({ contactTagPublicId: vip.id, payload: { name: 'gold' } });

      expect(merged.statusCode, merged.body).toBe(200);
      expect(merged.json()).toMatchObject({ data: { id: gold.id, name: 'Gold' } });
      await runQueuedPieces();
      expect((await readContactRow(both.id))?.tags).toEqual(['Gold']);
      expect(await tagRowNames()).toEqual(['Gold', 'lead']);

      const recased = await patchTag({ contactTagPublicId: leadTag.id, payload: { name: 'Lead' } });

      expect(recased.statusCode, recased.body).toBe(200);
      expect(recased.json()).toMatchObject({ data: { id: leadTag.id, name: 'Lead' } });
      await runQueuedPieces();
      expect((await readContactRow(lead.id))?.tags).toEqual(['Lead']);
      expect(await tagRowNames()).toEqual(['Gold', 'Lead']);
      expect(await tagNamed('Lead')).toMatchObject({ id: leadTag.id, contact_count: 1 });
    });

    it('answers 409 contact_tag_change_running while its job runs, and 409 contact_tag_changed on a stale expected_updated_at (CG7)', async () => {
      await contactOfTeam(['vip']);
      const vip = await tagNamed('vip');

      const stale = await patchTag({
        contactTagPublicId: vip.id,
        payload: { color: 'red', expected_updated_at: '2020-01-01T00:00:00.000Z' },
      });
      expect(stale.statusCode).toBe(409);
      expect(errorOf(stale).reason).toBe('contact_tag_changed');

      const started = await patchTag({ contactTagPublicId: vip.id, payload: { name: 'gold' } });
      expect(started.statusCode).toBe(200);
      const again = await patchTag({ contactTagPublicId: vip.id, payload: { name: 'silver' } });
      expect(again.statusCode).toBe(409);
      expect(errorOf(again).reason).toBe('contact_tag_change_running');

      await runQueuedPieces();
      const rows = await getOperatorDatabase()
        .select({
          status: contact_bulk_actions.status,
          target_tag: contact_bulk_actions.target_tag,
        })
        .from(contact_bulk_actions)
        .where(eq(contact_bulk_actions.organization_id, team.organization.id));
      expect(rows).toEqual([{ status: 'done', target_tag: 'gold' }]);
      const after = await patchTag({ contactTagPublicId: vip.id, payload: { name: 'silver' } });
      expect(after.statusCode, after.body).toBe(200);
    });

    it('refuses a blank name, an unknown colour, an empty body and an unknown field with 400', async () => {
      await contactOfTeam(['vip']);
      const vip = await tagNamed('vip');
      for (const payload of [{ name: ' , ' }, { color: '#ff0000' }, {}, { name: 'a', extra: 1 }]) {
        const response = await patchTag({ contactTagPublicId: vip.id, payload });
        expect(response.statusCode, JSON.stringify(payload)).toBe(400);
      }
    });

    it("refuses a Viewer with 403, and answers 404 for another organization's tag or a malformed id with 400", async () => {
      await contactOfTeam(['vip']);
      const vip = await tagNamed('vip');
      const viewer = await patchTag({
        contactTagPublicId: vip.id,
        payload: { color: 'red' },
        token: team.viewerToken,
      });
      expect(viewer.statusCode).toBe(403);

      const otherTeam = await createInstagramTeam();
      const foreign = await patchTag({
        contactTagPublicId: vip.id,
        payload: { color: 'red' },
        token: otherTeam.ownerToken,
      });
      expect(foreign.statusCode).toBe(404);
      expect(errorOf(foreign).reason).toBe('contact_tag_not_found');
      // Bug #27: the noun is translated, not "resources.Contact tag not found".
      expect(errorOf(foreign).detail).toBe('Contact tag not found');
      const foreignDelete = await deleteTag(vip.id, otherTeam.ownerToken);
      expect(foreignDelete.statusCode).toBe(404);
      expect(errorOf(foreignDelete).reason).toBe('contact_tag_not_found');
      expect(await tagNamed('vip')).toMatchObject({ id: vip.id, color: 'gray' });

      const malformed = await patchTag({ contactTagPublicId: 'nope', payload: { color: 'red' } });
      expect(malformed.statusCode).toBe(400);
    });
  });

  describe('POST /app/contact-tags (feat-launch-ui-api-gaps 9-R1, new)', () => {
    it('creates a tag with no contacts: the list item with contact_count 0, listed at once after the counted tags, audited without its name (A-4)', async () => {
      await contactOfTeam(['lead']);

      const response = await createTag({
        payload: { channel_account_id: account.public_id, name: '  Spring, sale ', color: 'teal' },
        token: team.editorToken,
      });

      expect(response.statusCode, response.body).toBe(200);
      const created = (response.json() as { data: TagEntry }).data;
      expect(created).toMatchObject({
        name: 'Spring sale',
        tag: 'Spring sale',
        color: 'teal',
        contact_count: 0,
        used_by: { automation_count: 0, segment_count: 0 },
      });
      expect(created.id).toMatch(/^ctag_[a-z0-9]{21}$/);
      expect(Number.isNaN(Date.parse(created.updated_at))).toBe(false);
      const tags = await tagList(team.viewerToken);
      expect(tags.map((each) => [each.name, each.contact_count])).toEqual([
        ['lead', 1],
        ['Spring sale', 0],
      ]);
      expect(tags[1]).toMatchObject({ id: created.id, color: 'teal' });
      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.contact_tag.create',
      });
      expect(audit).toHaveLength(1);
      expect(audit[0]?.metadata).toMatchObject({
        contact_tag_public_id: created.id,
        channel_account_public_id: account.public_id,
      });
      expect(JSON.stringify(audit)).not.toContain('Spring');
    });

    it('refuses a name the account already has, in any case, with 409 contact_tag_name_taken on field name (A-4, 9-D1)', async () => {
      const first = await createTag({
        payload: { channel_account_id: account.public_id, name: 'VIP', color: 'red' },
      });
      expect(first.statusCode, first.body).toBe(200);

      for (const name of ['VIP', 'vip', ' Vip ']) {
        const response = await createTag({
          payload: { channel_account_id: account.public_id, name, color: 'blue' },
        });
        expect(response.statusCode, name).toBe(409);
        expect(errorOf(response).reason).toBe('contact_tag_name_taken');
        expect(errorOf(response).errors?.map((item) => item.field)).toEqual(['name']);
      }
      expect(await tagRowNames()).toEqual(['VIP']);

      // Another account of the organization may hold the same name.
      const otherAccount = await insertInstagramAccount({ organizationId: team.organization.id });
      const elsewhere = await createTag({
        payload: { channel_account_id: otherAccount.public_id, name: 'vip', color: 'blue' },
      });
      expect(elsewhere.statusCode, elsewhere.body).toBe(200);
    });

    it('a name contacts already hold without a row: the same spelling makes its row with their count, another case is taken (9-D3)', async () => {
      await contactOfTeam(['vip']);
      await contactOfTeam(['vip']);

      const otherCase = await createTag({
        payload: { channel_account_id: account.public_id, name: 'VIP', color: 'red' },
      });
      expect(otherCase.statusCode).toBe(409);
      expect(errorOf(otherCase).reason).toBe('contact_tag_name_taken');

      const sameSpelling = await createTag({
        payload: { channel_account_id: account.public_id, name: 'vip', color: 'red' },
      });
      expect(sameSpelling.statusCode, sameSpelling.body).toBe(200);
      expect(sameSpelling.json()).toMatchObject({
        data: { name: 'vip', color: 'red', contact_count: 2 },
      });
      expect(await tagNamed('vip')).toMatchObject({ color: 'red', contact_count: 2 });
    });

    it('refuses an unknown colour, a blank or missing name, a malformed account id and an unknown field with 400', async () => {
      const valid = { channel_account_id: account.public_id, name: 'vip', color: 'teal' };
      const cases: Array<[Record<string, unknown>, string]> = [
        [{ ...valid, color: '#ff0000' }, 'color'],
        [{ ...valid, color: 'Teal' }, 'color'],
        [{ ...valid, name: ' , ' }, 'name'],
        [{ channel_account_id: account.public_id, color: 'teal' }, 'name'],
        [{ ...valid, channel_account_id: 'nope' }, 'channel_account_id'],
        [{ ...valid, extra: 1 }, ''],
      ];
      for (const [payload, field] of cases) {
        const response = await createTag({ payload });
        expect(response.statusCode, JSON.stringify(payload)).toBe(400);
        if (field !== '') {
          expect(
            errorOf(response).errors?.some((item) => item.field.endsWith(field)),
            JSON.stringify(payload),
          ).toBe(true);
        }
      }
      expect(await tagRowNames()).toEqual([]);
    });

    it('needs X-Idempotency-Key (422), refuses a Viewer with 403, and answers 404 for another organization account', async () => {
      const payload = { channel_account_id: account.public_id, name: 'vip', color: 'teal' };

      const withoutKey = await createTag({ payload, idempotencyKey: null });
      expect(withoutKey.statusCode).toBe(422);
      const viewer = await createTag({ payload, token: team.viewerToken });
      expect(viewer.statusCode).toBe(403);
      const otherTeam = await createInstagramTeam();
      const foreign = await createTag({ payload, token: otherTeam.ownerToken });
      expect(foreign.statusCode).toBe(404);
      expect(errorOf(foreign).reason).toBe('channel_account_not_found');
      expect(await tagRowNames()).toEqual([]);
    });

    it('refuses a tag past the account cap with 409 resource_limit_reached (9-D7)', async () => {
      await getOperatorDatabase()
        .insert(contact_tags)
        .values(
          Array.from({ length: CONTACT_TAG_LIST_MAX_COUNT }, (_, index) => ({
            public_id: generatePublicId('contactTag'),
            organization_id: team.organization.id,
            channel_account_id: account.channel_account_id,
            name: `tag ${index}`,
          })),
        );

      const response = await createTag({
        payload: { channel_account_id: account.public_id, name: 'one more', color: 'teal' },
      });

      expect(response.statusCode).toBe(409);
      expect(errorOf(response).reason).toBe('resource_limit_reached');
    });
  });

  describe('POST /app/contact-tags/merge (route 4)', () => {
    it('merges sources into the target, which keeps its id; sources go when their jobs end (CG4)', async () => {
      const one = await contactOfTeam(['a', 'b']);
      const two = await contactOfTeam(['b', 'target']);
      const [a, b, target] = await Promise.all([tagNamed('a'), tagNamed('b'), tagNamed('target')]);

      const response = await mergeTags({
        payload: { source_tag_ids: [a.id, b.id], target_tag_id: target.id },
      });

      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        data: { id: target.id, name: 'target', job: { is_queued: true, matched_count: 3 } },
      });
      await runQueuedPieces();
      expect((await readContactRow(one.id))?.tags).toEqual(['target']);
      expect((await readContactRow(two.id))?.tags).toEqual(['target']);
      expect(await tagRowNames()).toEqual(['target']);
      expect(await tagNamed('target')).toMatchObject({ id: target.id, contact_count: 2 });
      // A merge records no tag events, so no `tag_added` automation starts (CG1, L-D34).
      expect(await tagEventsOf(one.id)).toEqual([]);
      expect(await tagEventsOf(two.id)).toEqual([]);
    });

    it('needs X-Idempotency-Key (422 idempotency_key_required), refuses the target among the sources with 400, and tags of two accounts with 422', async () => {
      await contactOfTeam(['a', 'target']);
      const [a, target] = await Promise.all([tagNamed('a'), tagNamed('target')]);

      const withoutKey = await mergeTags({
        payload: { source_tag_ids: [a.id], target_tag_id: target.id },
        idempotencyKey: null,
      });
      expect(withoutKey.statusCode).toBe(422);
      const selfMerge = await mergeTags({
        payload: { source_tag_ids: [target.id], target_tag_id: target.id },
      });
      expect(selfMerge.statusCode).toBe(400);

      const otherAccount = await insertInstagramAccount({ organizationId: team.organization.id });
      await contactOfTeam(['elsewhere'], otherAccount);
      const listed = await injectAuthenticated(app, {
        method: 'GET',
        url: `${CONTACT_TAGS_PATH}?channel_account_id=${otherAccount.public_id}`,
        token: team.ownerToken,
      });
      const elsewhere = (listed.json() as { data: TagEntry[] }).data[0];
      const mismatch = await mergeTags({
        payload: { source_tag_ids: [elsewhere?.id], target_tag_id: target.id },
      });
      expect(mismatch.statusCode).toBe(422);
      expect(errorOf(mismatch).reason).toBe('contact_tag_account_mismatch');
    });
  });

  describe('DELETE /app/contact-tags/{contact_tag_id} (route 5)', () => {
    it('deletes the row now, removes the tag from its contacts with removed events, and a repeat answers 404 (CG5)', async () => {
      const contact = await contactOfTeam(['vip', 'lead']);
      const vip = await tagNamed('vip');

      const response = await deleteTag(vip.id, team.editorToken);

      expect(response.statusCode).toBe(204);
      expect(await tagRowNames()).toEqual(['lead']);
      await runQueuedPieces();
      expect((await readContactRow(contact.id))?.tags).toEqual(['lead']);
      expect(await tagEventsOf(contact.id)).toEqual([{ tag: 'vip', kind: 'removed' }]);
      expect((await tagList()).map((each) => each.name)).toEqual(['lead']);
      expect((await deleteTag(vip.id)).statusCode).toBe(404);
    });

    it('refuses a Viewer with 403 and keeps the row', async () => {
      await contactOfTeam(['vip']);
      const vip = await tagNamed('vip');

      expect((await deleteTag(vip.id, team.viewerToken)).statusCode).toBe(403);
      expect(await tagRowNames()).toEqual(['vip']);
    });
  });

  describe('Tag spellings (fix-lane-three-and-five-edge-cases routes-final § 4, CT1–CT2, ROUTE row R4)', () => {
    /** The contacts route 18's `tags` filter finds for one tag, sorted. */
    async function contactIdsTagged(tag: string): Promise<string[]> {
      const response = await injectAuthenticated(app, {
        method: 'GET',
        url: `${CONTACTS_PATH}?channel_account_id=${account.public_id}&tags=${encodeURIComponent(tag)}&limit=100`,
        token: team.ownerToken,
      });
      expect(response.statusCode, response.body).toBe(200);
      return (response.json() as { data: Array<{ id: string }> }).data
        .map((each) => each.id)
        .sort();
    }

    /** The tag list as `[name, contact_count]` pairs. */
    async function tagCounts(): Promise<Array<[string, number]>> {
      return (await tagList()).map((each) => [each.name, each.contact_count]);
    }

    it("one save adding 'Sale' and 'SALE' leaves one tag on the contact and one in the catalog, counted once (CT1, #36, AC6)", async () => {
      const contact = await contactOfTeam([]);

      const response = await patchContact({
        contactPublicId: contact.public_id,
        payload: { add_tags: ['Sale', 'SALE'] },
      });

      expect(response.statusCode, response.body).toBe(200);
      expect((await readContactRow(contact.id))?.tags).toEqual(['Sale']);
      expect(await tagEventsOf(contact.id)).toEqual([{ tag: 'Sale', kind: 'added' }]);
      expect(await tagCounts()).toEqual([['Sale', 1]]);
      expect(await tagRowNames()).toEqual(['Sale']);
      expect(await contactIdsTagged('Sale')).toEqual([contact.public_id]);
    });

    it("two saves at once of 'Sale' and 'SALE' on two contacts store one spelling: one catalog row counting both, and the filter finds both (CT1, D11, #36, AC6)", async () => {
      const first = await contactOfTeam([]);
      const second = await contactOfTeam([]);

      const [firstResponse, secondResponse] = await Promise.all([
        patchContact({ contactPublicId: first.public_id, payload: { add_tags: ['Sale'] } }),
        patchContact({ contactPublicId: second.public_id, payload: { add_tags: ['SALE'] } }),
      ]);

      expect(firstResponse.statusCode, firstResponse.body).toBe(200);
      expect(secondResponse.statusCode, secondResponse.body).toBe(200);
      const firstTags = (await readContactRow(first.id))?.tags ?? [];
      const spelling = firstTags[0] ?? '';
      // Whichever save took the account's tag lock first chose the spelling; the other read it.
      expect(firstTags).toHaveLength(1);
      expect(['Sale', 'SALE']).toContain(spelling);
      expect((await readContactRow(second.id))?.tags).toEqual([spelling]);
      expect(await tagCounts()).toEqual([[spelling, 2]]);
      expect(await tagRowNames()).toEqual([spelling]);
      expect(await contactIdsTagged(spelling)).toEqual([first.public_id, second.public_id].sort());
    });

    it("a name the catalog already has keeps the account's spelling, whatever the save typed first (CT1, #36)", async () => {
      const created = await injectAuthenticated(app, {
        method: 'POST',
        url: CONTACT_TAGS_PATH,
        token: team.ownerToken,
        payload: { channel_account_id: account.public_id, name: 'SALE', color: 'gray' },
        headers: { 'x-idempotency-key': randomUUID() },
      });
      expect(created.statusCode, created.body).toBe(200);
      const contact = await contactOfTeam([]);

      const response = await patchContact({
        contactPublicId: contact.public_id,
        payload: { add_tags: ['sale', 'Sale'] },
      });

      expect(response.statusCode, response.body).toBe(200);
      expect((await readContactRow(contact.id))?.tags).toEqual(['SALE']);
      expect(await tagCounts()).toEqual([['SALE', 1]]);
    });

    it("a bulk add_tag spells its tag again at its piece: a save of 'Sale' made after the click is the spelling the job stores (CT1, #36)", async () => {
      const bulkContact = await contactOfTeam([]);
      const savedContact = await contactOfTeam([]);

      const started = await startBulkAction({
        action: 'add_tag',
        tag: 'SALE',
        contact_ids: [bulkContact.public_id],
      });
      expect(started.statusCode, started.body).toBe(200);
      const saved = await patchContact({
        contactPublicId: savedContact.public_id,
        payload: { add_tags: ['Sale'] },
      });
      expect(saved.statusCode, saved.body).toBe(200);
      await runQueuedPieces();

      expect((await readContactRow(bulkContact.id))?.tags).toEqual(['Sale']);
      expect(await tagEventsOf(bulkContact.id)).toEqual([{ tag: 'Sale', kind: 'added' }]);
      expect(await tagCounts()).toEqual([['Sale', 2]]);
      expect(await contactIdsTagged('Sale')).toEqual(
        [bulkContact.public_id, savedContact.public_id].sort(),
      );
    });

    it("removing 'vip' removes 'VIP': the tag goes, its count drops and a removed event is written (CT2, D12, #37, AC7)", async () => {
      const contact = await contactOfTeam(['VIP', 'lead']);

      const response = await patchContact({
        contactPublicId: contact.public_id,
        payload: { remove_tags: ['vip'] },
      });

      expect(response.statusCode, response.body).toBe(200);
      expect((await readContactRow(contact.id))?.tags).toEqual(['lead']);
      expect(await tagEventsOf(contact.id)).toEqual([{ tag: 'VIP', kind: 'removed' }]);
      expect(await contactIdsTagged('VIP')).toEqual([]);
      expect(await tagCounts()).toEqual([['lead', 1]]);
    });

    it("the bulk remove_tag of 'vip' removes 'VIP' and 'Vip' from the selected contacts, each counted down as held (CT2, D12, #37, AC7)", async () => {
      const upper = await contactOfTeam(['VIP', 'lead']);
      const mixed = await contactOfTeam(['Vip']);
      const untagged = await contactOfTeam(['lead']);

      const started = await startBulkAction({
        action: 'remove_tag',
        tag: 'vip',
        contact_ids: [upper.public_id, mixed.public_id, untagged.public_id],
      });
      expect(started.statusCode, started.body).toBe(200);
      await runQueuedPieces();

      expect((await readContactRow(upper.id))?.tags).toEqual(['lead']);
      expect((await readContactRow(mixed.id))?.tags).toEqual([]);
      expect((await readContactRow(untagged.id))?.tags).toEqual(['lead']);
      expect(await tagEventsOf(upper.id)).toEqual([{ tag: 'VIP', kind: 'removed' }]);
      expect(await tagEventsOf(mixed.id)).toEqual([{ tag: 'Vip', kind: 'removed' }]);
      expect(await tagEventsOf(untagged.id)).toEqual([]);
      expect(await tagCounts()).toEqual([['lead', 2]]);
    });
  });

  describe('Tag name checks (fix-lane-three-and-five-edge-cases routes-final § 4, CT3–CT4, ROUTE row R9)', () => {
    const TAG_NAME_MESSAGE = 'Write a tag name of 1 to 50 characters';
    const SEVENTY_LETTERS = 'x'.repeat(70);
    const FIFTY_LETTERS = 'y'.repeat(50);
    const ZERO_WIDTH_SPACES = '\u200B\u200B';

    /** The one `errors[]` item of a 400, its field named without the route schema's `body.` and index. */
    function onlyFieldError(response: InjectHttpResult): {
      field: string;
      message: string | undefined;
    } {
      expect(response.statusCode, response.body).toBe(400);
      const errors = errorOf(response).errors ?? [];
      expect(errors, response.body).toHaveLength(1);
      const [item] = errors;
      return {
        field: (item?.field ?? '').replace(/^body\./, '').split(/[./]/)[0] ?? '',
        message: item?.message,
      };
    }

    /** How many bulk action rows (tag jobs included) the team's organization has. */
    async function bulkActionCount(): Promise<number> {
      const rows = await getOperatorDatabase()
        .select({ id: contact_bulk_actions.id })
        .from(contact_bulk_actions)
        .where(eq(contact_bulk_actions.organization_id, team.organization.id));
      return rows.length;
    }

    it('a 70-letter or zero-width new tag answers 400 "1 to 50 characters" at name and creates nothing; 50 letters are created whole (CT3, CT4, #38, #39, AC12, AC13)', async () => {
      for (const name of [
        SEVENTY_LETTERS,
        ZERO_WIDTH_SPACES,
        `${'x'.repeat(30)},${'x'.repeat(30)}`,
      ]) {
        const response = await createTag({
          payload: { channel_account_id: account.public_id, name, color: 'teal' },
        });
        expect(onlyFieldError(response), name).toEqual({
          field: 'name',
          message: TAG_NAME_MESSAGE,
        });
      }
      expect(await tagRowNames()).toEqual([]);

      const fifty = await createTag({
        payload: { channel_account_id: account.public_id, name: FIFTY_LETTERS, color: 'teal' },
      });
      expect(fifty.statusCode, fifty.body).toBe(200);
      expect(await tagRowNames()).toEqual([FIFTY_LETTERS]);
    });

    it('a rename to a 70-letter or zero-width name answers 400 at name and the tag keeps its name, no job started (CT3, CT4, #38, #39)', async () => {
      await contactOfTeam(['vip']);
      const vip = await tagNamed('vip');

      for (const name of [SEVENTY_LETTERS, ZERO_WIDTH_SPACES]) {
        const response = await patchTag({ contactTagPublicId: vip.id, payload: { name } });
        expect(onlyFieldError(response), name).toEqual({
          field: 'name',
          message: TAG_NAME_MESSAGE,
        });
      }
      expect(await tagNamed('vip')).toMatchObject({ id: vip.id, contact_count: 1 });
      expect(await tagRowNames()).toEqual(['vip']);
      expect(await bulkActionCount()).toBe(0);
    });

    it('adding a 70-letter or zero-width tag to a contact answers 400 at add_tags and saves nothing — no tag, no event, no catalog row (CT3, CT4, #38, #39, AC12, AC13)', async () => {
      const contact = await contactOfTeam(['lead']);

      for (const tag of [SEVENTY_LETTERS, ZERO_WIDTH_SPACES]) {
        const response = await patchContact({
          contactPublicId: contact.public_id,
          payload: { add_tags: ['vip', tag] },
        });
        expect(onlyFieldError(response), tag).toEqual({
          field: 'add_tags',
          message: TAG_NAME_MESSAGE,
        });
      }
      expect((await readContactRow(contact.id))?.tags).toEqual(['lead']);
      expect(await tagEventsOf(contact.id)).toEqual([]);
      expect(await tagList()).toEqual([
        expect.objectContaining({ name: 'lead', contact_count: 1 }),
      ]);

      const fifty = await patchContact({
        contactPublicId: contact.public_id,
        payload: { add_tags: [FIFTY_LETTERS] },
      });
      expect(fifty.statusCode, fifty.body).toBe(200);
      expect((await readContactRow(contact.id))?.tags).toEqual(['lead', FIFTY_LETTERS]);
    });

    it('a bulk add_tag of a 70-letter or zero-width tag answers 400 at tag and queues nothing (CT3, CT4, #38, #39)', async () => {
      const contact = await contactOfTeam([]);

      for (const tag of [SEVENTY_LETTERS, ZERO_WIDTH_SPACES]) {
        const response = await startBulkAction({
          action: 'add_tag',
          tag,
          contact_ids: [contact.public_id],
        });
        expect(onlyFieldError(response), tag).toEqual({ field: 'tag', message: TAG_NAME_MESSAGE });
      }
      expect(await bulkActionCount()).toBe(0);
      expect(await tasks.getJobs(['waiting', 'prioritized', 'delayed'])).toEqual([]);
      expect((await readContactRow(contact.id))?.tags).toEqual([]);
    });
  });
  describe('One space in a tag name (fix-lane-nine-edge-cases routes-final § 1, C4, ROUTE row R2, #56)', () => {
    it('takes a name that differs only in its white space as the same name: 409 contact_tag_name_taken', async () => {
      const first = await createTag({
        payload: { channel_account_id: account.public_id, name: 'Sale  2026', color: 'red' },
      });
      expect(first.statusCode, first.body).toBe(200);
      expect(first.json()).toMatchObject({ data: { name: 'Sale 2026' } });

      for (const name of ['sale\t2026', 'sale 2026', ' sale \n\u00A0 2026 ']) {
        const response = await createTag({
          payload: { channel_account_id: account.public_id, name, color: 'blue' },
        });
        expect(response.statusCode, JSON.stringify(name)).toBe(409);
        expect(errorOf(response).reason).toBe('contact_tag_name_taken');
      }
      expect(await tagRowNames()).toEqual(['Sale 2026']);
    });

    it('lists a look-alike her contacts hold from before the rule, so its owners can merge it (D13)', async () => {
      await contactOfTeam(['sale  2026']);
      await contactOfTeam(['sale 2026']);

      const tags = await tagList();

      expect(tags.map((each) => [each.name, each.contact_count]).sort()).toEqual([
        ['sale  2026', 1],
        ['sale 2026', 1],
      ]);
    });

    it('deleting a look-alike strips only that name: the holders of `sale 2026` keep it and get no removed event (D13, #56)', async () => {
      const legacy = await contactOfTeam(['sale  2026', 'lead']);
      const spaced = await contactOfTeam(['sale 2026']);
      const both = await contactOfTeam(['sale  2026', 'sale 2026']);
      const lookAlike = await tagNamed('sale  2026');

      const response = await deleteTag(lookAlike.id);

      expect(response.statusCode, response.body).toBe(204);
      await runQueuedPieces();
      expect((await readContactRow(legacy.id))?.tags).toEqual(['lead']);
      expect((await readContactRow(both.id))?.tags).toEqual(['sale 2026']);
      expect((await readContactRow(spaced.id))?.tags).toEqual(['sale 2026']);
      expect(await tagEventsOf(spaced.id)).toEqual([]);
      expect(await tagEventsOf(legacy.id)).toEqual([{ tag: 'sale  2026', kind: 'removed' }]);
      expect(await tagEventsOf(both.id)).toEqual([{ tag: 'sale  2026', kind: 'removed' }]);
      expect(await tagNamed('sale 2026')).toMatchObject({ contact_count: 2 });
    });

    it('renaming a look-alike counts and renames its holders only — the `sale 2026` holders stay as they are (D13, #56)', async () => {
      const legacy = await contactOfTeam(['sale  2026']);
      const spaced = await contactOfTeam(['sale 2026', 'lead']);
      const lookAlike = await tagNamed('sale  2026');

      const response = await patchTag({
        contactTagPublicId: lookAlike.id,
        payload: { name: 'Spring sale' },
      });

      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        data: { id: lookAlike.id, name: 'Spring sale', job: { is_queued: true, matched_count: 1 } },
      });
      await runQueuedPieces();
      expect((await readContactRow(legacy.id))?.tags).toEqual(['Spring sale']);
      expect((await readContactRow(spaced.id))?.tags).toEqual(['sale 2026', 'lead']);
      expect(await tagNamed('sale 2026')).toMatchObject({ contact_count: 1 });
    });

    it('deleting `sale 2026` strips only that name: a held look-alike `sale  2026` stays, with no removed event, and keeps its row (D13, #56)', async () => {
      const both = await contactOfTeam(['sale 2026', 'sale  2026', 'lead']);
      const legacy = await contactOfTeam(['sale  2026']);
      const spaced = await contactOfTeam(['sale 2026']);
      const canonical = await tagNamed('sale 2026');
      expect(await tagRowNames()).toEqual(['lead', 'sale  2026', 'sale 2026']);

      const response = await deleteTag(canonical.id);

      expect(response.statusCode, response.body).toBe(204);
      await runQueuedPieces();
      expect((await readContactRow(both.id))?.tags).toEqual(['sale  2026', 'lead']);
      expect((await readContactRow(legacy.id))?.tags).toEqual(['sale  2026']);
      expect((await readContactRow(spaced.id))?.tags).toEqual([]);
      expect(await tagEventsOf(both.id)).toEqual([{ tag: 'sale 2026', kind: 'removed' }]);
      expect(await tagEventsOf(spaced.id)).toEqual([{ tag: 'sale 2026', kind: 'removed' }]);
      expect(await tagEventsOf(legacy.id)).toEqual([]);
      expect(await tagRowNames()).toEqual(['lead', 'sale  2026']);
      expect(await tagNamed('sale  2026')).toMatchObject({ contact_count: 2 });
    });

    it('renaming `sale 2026` counts and renames its holders only — a held look-alike `sale  2026` stays as it is (D13, #56)', async () => {
      const both = await contactOfTeam(['sale 2026', 'sale  2026']);
      const legacy = await contactOfTeam(['sale  2026', 'lead']);
      const spaced = await contactOfTeam(['sale 2026']);
      const canonical = await tagNamed('sale 2026');

      const response = await patchTag({
        contactTagPublicId: canonical.id,
        payload: { name: 'Spring sale' },
      });

      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        data: { id: canonical.id, name: 'Spring sale', job: { is_queued: true, matched_count: 2 } },
      });
      await runQueuedPieces();
      expect((await readContactRow(both.id))?.tags).toEqual(['Spring sale', 'sale  2026']);
      expect((await readContactRow(spaced.id))?.tags).toEqual(['Spring sale']);
      expect((await readContactRow(legacy.id))?.tags).toEqual(['sale  2026', 'lead']);
      expect(await tagNamed('sale  2026')).toMatchObject({ contact_count: 2 });
    });
  });

  describe('Inner spaces in a tag name (fix-tag-inner-spaces routes-final § 1, TS1–TS3, bug 56)', () => {
    it("'Sale, 2026' on one contact and 'Sale 2026' on another are one tag 'Sale 2026' counting 2 (TS1, AC1)", async () => {
      const first = await contactOfTeam([]);
      const second = await contactOfTeam([]);

      const firstResponse = await patchContact({
        contactPublicId: first.public_id,
        payload: { add_tags: ['Sale, 2026'] },
      });
      const secondResponse = await patchContact({
        contactPublicId: second.public_id,
        payload: { add_tags: ['Sale 2026'] },
      });

      expect(firstResponse.statusCode, firstResponse.body).toBe(200);
      expect(secondResponse.statusCode, secondResponse.body).toBe(200);
      expect((await readContactRow(first.id))?.tags).toEqual(['Sale 2026']);
      expect((await readContactRow(second.id))?.tags).toEqual(['Sale 2026']);
      expect((await tagList()).map((each) => [each.name, each.contact_count])).toEqual([
        ['Sale 2026', 2],
      ]);
    });

    it('a new tag and a rename save the name with its inner spaces, tabs and no-break spaces squeezed (TS1, AC2)', async () => {
      const created = await createTag({
        payload: { channel_account_id: account.public_id, name: 'Sale  2026', color: 'teal' },
      });
      expect(created.statusCode, created.body).toBe(200);
      expect(await tagRowNames()).toEqual(['Sale 2026']);

      const renamed = await patchTag({
        contactTagPublicId: (await tagNamed('Sale 2026')).id,
        payload: { name: 'Big\t\u00A0deal' },
      });
      expect(renamed.statusCode, renamed.body).toBe(200);
      expect(await tagRowNames()).toEqual(['Big deal']);
    });

    it("a contact holding an old 'Sale  2026' loses it when that chip is removed, and gets no second copy when 'Sale 2026' is added (TS3, D6, AC4)", async () => {
      const removing = await contactOfTeam(['Sale  2026']);
      const adding = await contactOfTeam(['Sale  2026']);

      const removed = await patchContact({
        contactPublicId: removing.public_id,
        payload: { remove_tags: ['Sale  2026'] },
      });
      const added = await patchContact({
        contactPublicId: adding.public_id,
        payload: { add_tags: ['Sale 2026'] },
      });

      expect(removed.statusCode, removed.body).toBe(200);
      expect(added.statusCode, added.body).toBe(200);
      expect((await readContactRow(removing.id))?.tags).toEqual([]);
      expect(await tagEventsOf(removing.id)).toEqual([{ tag: 'Sale  2026', kind: 'removed' }]);
      expect((await readContactRow(adding.id))?.tags).toEqual(['Sale  2026']);
      expect(await tagEventsOf(adding.id)).toEqual([]);
    });

    it("an old 'Sale  2026' held by a contact with no tag row yet still lists, as saved (D5)", async () => {
      await contactOfTeam(['Sale  2026']);

      expect((await tagList()).map((each) => [each.name, each.contact_count])).toEqual([
        ['Sale  2026', 1],
      ]);
      expect(await tagRowNames()).toEqual(['Sale  2026']);
    });
  });

  describe('One tag per word whatever its Unicode form (fix-audience-tags-notes-and-filters TG1, bug 9)', () => {
    const composed = 'caf\u00E9 lover';
    const decomposed = 'cafe\u0301 lover';

    async function addTags(contactPublicId: string, tags: string[]): Promise<void> {
      const response = await patchContact({ contactPublicId, payload: { add_tags: tags } });
      expect(response.statusCode, response.body).toBe(200);
    }

    it('one person given both forms holds one tag, listed once (AC1)', async () => {
      for (const [first, second] of [
        [composed, decomposed],
        ['nai\u0308ve fan', 'na\u00EFve fan'],
        ['\u095B\u0930\u0942\u0930\u0940', '\u091C\u093C\u0930\u0942\u0930\u0940'],
      ] as const) {
        const contact = await contactOfTeam([]);
        await addTags(contact.public_id, [first]);
        await addTags(contact.public_id, [second]);
        const saved = first.normalize('NFC');
        expect((await readContactRow(contact.id))?.tags).toEqual([saved]);
        expect(await tagNamed(saved)).toMatchObject({ contact_count: 1 });
      }
      expect(await tagList()).toHaveLength(3);
    });

    it('a tag stored in the other form is reused by a save, a bulk add and its remove, and refuses a create', async () => {
      const stored = await contactOfTeam([decomposed]);
      const row = await tagNamed(decomposed);
      const saved = await contactOfTeam([]);
      const bulk = await contactOfTeam([]);

      await addTags(saved.public_id, [composed]);
      await addTags(stored.public_id, [composed]);
      const started = await startBulkAction({
        contact_ids: [bulk.public_id, stored.public_id],
        action: 'add_tag',
        tag: composed,
      });
      expect(started.statusCode, started.body).toBe(200);
      await runQueuedPieces();
      const created = await createTag({
        payload: { channel_account_id: account.public_id, name: composed, color: 'blue' },
      });

      for (const contact of [stored, saved, bulk]) {
        expect((await readContactRow(contact.id))?.tags).toEqual([decomposed]);
      }
      expect(created.statusCode).toBe(409);
      expect(errorOf(created).reason).toBe('contact_tag_name_taken');
      expect((await tagList()).map((each) => [each.id, each.contact_count])).toEqual([[row.id, 3]]);

      const removed = await patchContact({
        contactPublicId: saved.public_id,
        payload: { remove_tags: [composed] },
      });
      expect(removed.statusCode, removed.body).toBe(200);
      expect((await readContactRow(saved.id))?.tags).toEqual([]);
    });

    it('a name contacts hold in the other form without a row yet refuses a create too', async () => {
      await contactOfTeam([decomposed]);

      const created = await createTag({
        payload: { channel_account_id: account.public_id, name: composed, color: 'blue' },
      });

      expect(created.statusCode).toBe(409);
      expect(errorOf(created).reason).toBe('contact_tag_name_taken');
      expect((await tagList()).map((each) => each.name)).toEqual([decomposed]);
    });

    it('renaming another tag to the name merges into the row stored in the other form', async () => {
      const both = await contactOfTeam([decomposed, 'coffee']);
      const coffeeOnly = await contactOfTeam(['coffee']);
      const [target, source] = [await tagNamed(decomposed), await tagNamed('coffee')];

      const response = await patchTag({
        contactTagPublicId: source.id,
        payload: { name: composed },
      });

      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({ data: { id: target.id, name: decomposed } });
      await runQueuedPieces();
      expect((await readContactRow(both.id))?.tags).toEqual([decomposed]);
      expect((await readContactRow(coffeeOnly.id))?.tags).toEqual([decomposed]);
      expect(await tagRowNames()).toEqual([decomposed]);
    });

    it('renaming a stored tag to its own composed form keeps its row and every contact, held once', async () => {
      const stored = await contactOfTeam([decomposed, 'lead']);
      const second = await contactOfTeam([decomposed]);
      const row = await tagNamed(decomposed);

      const response = await patchTag({
        contactTagPublicId: row.id,
        payload: { name: decomposed, color: 'teal' },
      });

      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        data: { id: row.id, name: composed, color: 'teal', job: { matched_count: 2 } },
      });
      await runQueuedPieces();
      expect((await readContactRow(stored.id))?.tags).toEqual([composed, 'lead']);
      expect((await readContactRow(second.id))?.tags).toEqual([composed]);
      expect(await tagRowNames()).toEqual([composed, 'lead'].sort());
      expect(await tagNamed(composed)).toMatchObject({ id: row.id, contact_count: 2 });
    });

    it('renaming one stored form to the other, which contacts hold too, joins the two tags', async () => {
      const both = await contactOfTeam([decomposed, composed]);
      const one = await contactOfTeam([decomposed]);
      const composedTag = await tagNamed(composed);

      const response = await patchTag({
        contactTagPublicId: (await tagNamed(decomposed)).id,
        payload: { name: composed },
      });

      expect(response.statusCode, response.body).toBe(200);
      await runQueuedPieces();
      expect((await readContactRow(both.id))?.tags).toEqual([composed]);
      expect((await readContactRow(one.id))?.tags).toEqual([composed]);
      expect(await tagRowNames()).toEqual([composed]);
      expect(await tagNamed(composed)).toMatchObject({ id: composedTag.id, contact_count: 2 });
    });

    /** An account that stored both forms as two tags before the fix (D5). */
    async function storedTwins() {
      const contacts = {
        composedOnly: await contactOfTeam([composed]),
        decomposedOnly: await contactOfTeam([decomposed]),
        both: await contactOfTeam([decomposed, composed]),
      };
      await getOperatorDatabase()
        .insert(contact_tags)
        .values(
          [composed, decomposed].map((name) => ({
            public_id: generatePublicId('contactTag'),
            organization_id: team.organization.id,
            channel_account_id: account.channel_account_id,
            name,
          })),
        );
      return {
        ...contacts,
        composedTag: await tagNamed(composed),
        decomposedTag: await tagNamed(decomposed),
      };
    }

    it.each([
      ['no row yet', []],
      ['a row for the composed form only', ['composed']],
      ['a row for the decomposed form only', ['decomposed']],
    ])(
      'contacts holding both forms, %s: both are listed, then merge into one (D5)',
      async (_case, rows) => {
        await contactOfTeam([composed]);
        await contactOfTeam([decomposed]);
        await contactOfTeam([decomposed]);
        if (rows.length > 0) {
          await getOperatorDatabase()
            .insert(contact_tags)
            .values({
              public_id: generatePublicId('contactTag'),
              organization_id: team.organization.id,
              channel_account_id: account.channel_account_id,
              name: rows.includes('composed') ? composed : decomposed,
            });
        }
        expect(await tagNamed(composed)).toMatchObject({ contact_count: 1 });
        expect(await tagNamed(decomposed)).toMatchObject({ contact_count: 2 });

        const response = await mergeTags({
          payload: {
            source_tag_ids: [(await tagNamed(decomposed)).id],
            target_tag_id: (await tagNamed(composed)).id,
          },
        });

        expect(response.statusCode, response.body).toBe(200);
        await runQueuedPieces();
        expect(await tagRowNames()).toEqual([composed]);
        expect(await tagNamed(composed)).toMatchObject({ contact_count: 3 });
      },
    );

    it('two rows stored before the fix merge into one, held once by everyone (D5)', async () => {
      const twins = await storedTwins();
      expect([twins.composedTag.contact_count, twins.decomposedTag.contact_count]).toEqual([2, 2]);

      const response = await mergeTags({
        payload: {
          source_tag_ids: [twins.decomposedTag.id],
          target_tag_id: twins.composedTag.id,
        },
      });

      expect(response.statusCode, response.body).toBe(200);
      await runQueuedPieces();
      for (const contact of [twins.composedOnly, twins.decomposedOnly, twins.both]) {
        expect((await readContactRow(contact.id))?.tags).toEqual([composed]);
      }
      expect(await tagRowNames()).toEqual([composed]);
      expect(await tagNamed(composed)).toMatchObject({ contact_count: 3 });
    });

    it('deleting one stored twin strips exactly that name; the other form stays on its people', async () => {
      const twins = await storedTwins();

      const response = await deleteTag(twins.decomposedTag.id);

      expect(response.statusCode, response.body).toBe(204);
      await runQueuedPieces();
      expect((await readContactRow(twins.composedOnly.id))?.tags).toEqual([composed]);
      expect((await readContactRow(twins.decomposedOnly.id))?.tags).toEqual([]);
      expect((await readContactRow(twins.both.id))?.tags).toEqual([composed]);
      expect(await tagEventsOf(twins.composedOnly.id)).toEqual([]);
      expect(await tagRowNames()).toEqual([composed]);
    });

    describe('after the migration that joins the stored pairs (Round 5 bug 9)', () => {
      /** Who the contact list answers for a query, by public id. */
      async function peopleBy(query: string): Promise<string[]> {
        const response = await injectAuthenticated(app, {
          method: 'GET',
          url: `${CONTACTS_PATH}?channel_account_id=${account.public_id}&${query}`,
          token: team.ownerToken,
        });
        expect(response.statusCode, response.body).toBe(200);
        return (response.json() as { data: { id: string }[] }).data.map((each) => each.id).sort();
      }

      /** The list's `tags` filter and a saved group's `tags` condition, by one spelling. */
      async function peopleTagged(name: string): Promise<string[][]> {
        const tree = { op: 'and', items: [{ field: 'tags', match: 'any', values: [name] }] };
        return [
          await peopleBy(`tags=${encodeURIComponent(name)}`),
          await peopleBy(`conditions=${encodeURIComponent(JSON.stringify(tree))}`),
        ];
      }

      it.each([
        ['café', composed, decomposed],
        ['naïve', 'na\u00EFve fan', 'nai\u0308ve fan'],
        [
          'the Hindi word',
          '\u091C\u093C\u0930\u0942\u0930\u0940',
          '\u095B\u0930\u0942\u0930\u0940',
        ],
      ])(
        '%s: Manage tags shows one row with its people, and either spelling finds the same people as before',
        async (_word, kept, other) => {
          const people = [
            await contactOfTeam([kept, other]),
            await contactOfTeam([other]),
            await contactOfTeam([kept]),
          ];
          await contactOfTeam(['vip']);
          expect(await tagList()).toHaveLength(3);
          const before = [...(await peopleTagged(kept)), ...(await peopleTagged(other))];
          expect(before[0]).toEqual(people.map((person) => person.public_id).sort());

          await applyOneSpellingMigration();

          expect([...(await peopleTagged(kept)), ...(await peopleTagged(other))]).toEqual(before);
          expect((await tagList()).map((each) => [each.name, each.contact_count])).toEqual([
            [kept, 3],
            ['vip', 1],
          ]);
          for (const person of people) {
            expect((await readContactRow(person.id))?.tags).toEqual([kept]);
          }
        },
      );

      it('an automation adding the other form keeps one tag', async () => {
        const holder = await contactOfTeam([decomposed]);
        const newcomer = await contactOfTeam([]);
        await applyOneSpellingMigration();

        for (const contact of [holder, newcomer]) {
          await runOrganizationScopedWorkerJob({
            job: { organizationPublicId: team.organization.public_id },
            processor: (databaseHandle) =>
              app.appDomain.contactService.addContactTags({
                databaseHandle,
                organizationId: team.organization.id,
                contactId: contact.id,
                tags: [decomposed],
              }),
          });
        }

        expect((await readContactRow(holder.id))?.tags).toEqual([composed]);
        expect((await readContactRow(newcomer.id))?.tags).toEqual([composed]);
        expect((await tagList()).map((each) => [each.name, each.contact_count])).toEqual([
          [composed, 2],
        ]);
      });

      it("the minute's fold joins a pair saved after it, on the worker's own connection", async () => {
        await storedTwins();
        await getOperatorDatabase().insert(contact_tag_count_deltas).values({
          organization_id: team.organization.id,
          channel_account_id: account.channel_account_id,
          tag: decomposed,
          change: 1,
        });

        await runContactTagCountFoldDuty({
          context: { now: new Date(), isBudgetSpent: () => false },
          runInDatabaseSlot: (callback) => callback(),
        });

        expect((await tagList()).map((each) => [each.name, each.contact_count])).toEqual([
          [composed, 3],
        ]);
      });
    });
  });
});
