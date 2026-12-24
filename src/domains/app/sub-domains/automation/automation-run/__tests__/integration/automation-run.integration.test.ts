import { organizationChannelAccountPath } from '@/domains/app/sub-domains/channel-account/__tests__/factories/channel-account.factory.js';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { instagram_account_settings } from '@/domains/app/sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.schema.js';
import { automation_runs } from '@/domains/app/sub-domains/automation/automation-run/automation-run.schema.js';
import { RecordingSendingPort } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/recording-sending-port.factory.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { automations } from '@/domains/app/sub-domains/automation/automation.schema.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  getOperatorDatabase,
  operatorQuery,
  withOperatorTransaction,
} from '@/tests/helpers/operator-database.js';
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
  CONTACTS_PATH,
  type ContactFixtureRow,
  contactPath,
  insertContact,
  insertInstagramAccount,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  type AutomationFixtureRow,
  automationActionPath,
  automationPath,
  completeAutomationSteps,
  insertAutomation,
} from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import type { AutomationSteps } from '@/domains/app/sub-domains/automation/automation-steps.dto.js';
import {
  insertInstagramOutgoingMessage,
  readInstagramOutgoingMessages,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import {
  type AutomationRunFixtureRow,
  insertAutomationCommentLog,
  insertAutomationRun,
  readCommentLogRows,
  nextInstagramObjectId,
  readOpenRunKeys,
  readRunEventTrail,
  readRunRow,
  readRunRows,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';

/**
 * The run sub-domain where the routes reach it (routes-final § 3.B — AUC13, AU12, AU26, IQ1) over
 * HTTP: the contacts list's `automation_id` filter (CT5 — deleted automations included, an unknown
 * id an empty page), an automation delete cancelling its open runs in the same transaction (route
 * 15, the audit's `cancelled_run_count`), a contact delete erasing the run and comment-log copies
 * (route 10, CT8), and a disconnect cancelling nothing (route 4, IQ1). The database, auth,
 * permissions and audit are real.
 */
describe('Automation runs through the routes', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let account: { id: number; public_id: string; channel_account_id: number };
  let automation: AutomationFixtureRow;
  let otherAutomation: AutomationFixtureRow;
  let contact: ContactFixtureRow;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
    account = await insertInstagramAccount({ organizationId: team.organization.id });
    automation = await insertAutomation({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
      name: 'Spring giveaway',
      status: 'live',
    });
    otherAutomation = await insertAutomation({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
      name: 'Catalog',
      status: 'live',
    });
    contact = await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
      username: 'jordan.lee',
    });
  });

  function contactOfTeam(username: string): Promise<ContactFixtureRow> {
    return insertContact({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
      username,
    });
  }

  async function listedContactIds(query: string): Promise<string[]> {
    const response = await injectAuthenticated(app, {
      method: 'GET',
      url: `${CONTACTS_PATH}?channel_account_id=${account.public_id}&${query}&limit=100`,
      token: team.ownerToken,
    });
    expect(response.statusCode).toBe(200);
    return (response.json() as { data: Array<{ id: string }> }).data.map((row) => row.id).sort();
  }

  /** A broadcast (to the leads by default) that waits a day for their chats; answers its id. */
  async function waitingBroadcast(
    conditions: (typeof broadcasts.$inferInsert)['conditions'] = {
      op: 'and',
      items: [{ field: 'tags', match: 'any', values: ['lead'] }],
    },
  ): Promise<number> {
    const [row] = await getOperatorDatabase()
      .insert(broadcasts)
      .values({
        public_id: generatePublicId('broadcast'),
        organization_id: team.organization.id,
        channel_account_id: account.channel_account_id,
        name: 'Drop',
        status: 'waiting_for_chats',
        mode: 'when_chat_opens',
        conditions,
        messages: [{ kind: 'text', wait_minutes: 0, text: 'New drop' }],
        started_at: new Date(),
        ends_at: new Date(Date.now() + 86_400_000),
      })
      .returning();
    if (row === undefined) throw new Error('broadcast insert returned no row');
    return row.id;
  }

  /** A waiting broadcast whose conditions name an automation purged since the send (B-08). */
  function broadcastOfGoneAutomation(): Promise<number> {
    return waitingBroadcast({
      op: 'and',
      items: [
        { field: 'automation', automation_id: generatePublicId('automation'), state: 'never' },
      ],
    });
  }

  /** The broadcast's status and the most notices of a stopped one that anybody got. */
  async function broadcastOutcome(broadcastId: number) {
    const [row] = await operatorQuery<
      Array<{ status: string; cancel_reason: string | null; notices: number }>
    >`
      SELECT status, cancel_reason,
             (SELECT coalesce(max(count), 0)::int FROM (
                SELECT count(*) FROM notify.notifications
                 WHERE type = 'broadcast.stopped' GROUP BY user_id) AS told) AS notices
        FROM app.broadcasts WHERE id = ${broadcastId}`;
    return row;
  }

  const STOPPED_AND_TOLD = { status: 'cancelled', cancel_reason: 'automation_gone', notices: 1 };
  const STILL_WAITING = { status: 'waiting_for_chats', cancel_reason: null, notices: 0 };

  function deleteAutomation(automationPublicId: string): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'DELETE',
      url: `${automationPath(automationPublicId)}?reason=not_needed`,
      token: team.ownerToken,
    });
  }

  describe('GET /app/contacts?automation_id= (CT5, AUC13)', () => {
    it('lists the contacts that had a run of the automation — in any status', async () => {
      const finished = await contactOfTeam('finished.contact');
      const otherOnly = await contactOfTeam('other.only');
      await contactOfTeam('no.runs');
      await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });
      await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: finished.id,
        status: 'completed',
        waiting_for: null,
        waiting_since_at: null,
        completed_at: new Date(),
      });
      await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: otherAutomation.id,
        contactId: otherOnly.id,
      });

      expect(await listedContactIds(`automation_id=${automation.public_id}`)).toEqual(
        [contact.public_id, finished.public_id].sort(),
      );
      expect(await listedContactIds(`automation_id=${otherAutomation.public_id}`)).toEqual([
        otherOnly.public_id,
      ]);
    });

    it("keeps a deleted automation's contacts, and answers an empty page for an unknown or another organization's automation", async () => {
      await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });
      await getOperatorDatabase()
        .update(automations)
        .set({ deleted_at: new Date(), delete_reason: 'mistake' })
        .where(eq(automations.id, automation.id));

      expect(await listedContactIds(`automation_id=${automation.public_id}`)).toEqual([
        contact.public_id,
      ]);
      expect(await listedContactIds('automation_id=aut_a1b2c3d4e5f6g7h8i9j0k')).toEqual([]);

      const otherTeam = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({
        organizationId: otherTeam.organization.id,
      });
      const foreign = await insertAutomation({
        organizationId: otherTeam.organization.id,
        instagramAccountId: otherAccount.id,
      });
      expect(await listedContactIds(`automation_id=${foreign.public_id}`)).toEqual([]);
    });

    it('pages a filtered list and combines it with the other filters', async () => {
      const second = await contactOfTeam('second.contact');
      for (const row of [contact, second]) {
        await insertAutomationRun({
          organizationId: team.organization.id,
          automationId: automation.id,
          contactId: row.id,
        });
      }

      const firstPage = await injectAuthenticated(app, {
        method: 'GET',
        url: `${CONTACTS_PATH}?channel_account_id=${account.public_id}&automation_id=${automation.public_id}&limit=1`,
        token: team.ownerToken,
      });
      const body = firstPage.json() as {
        data: Array<{ id: string }>;
        meta: { pagination: { next: string | null; has_more: boolean; estimated_total?: number } };
      };
      expect(body.data).toHaveLength(1);
      expect(body.meta.pagination).toMatchObject({ has_more: true, estimated_total: 2 });
      const secondPage = await injectAuthenticated(app, {
        method: 'GET',
        url: `${CONTACTS_PATH}?channel_account_id=${account.public_id}&automation_id=${automation.public_id}&limit=1&after=${encodeURIComponent(body.meta.pagination.next ?? '')}`,
        token: team.ownerToken,
      });
      expect(secondPage.statusCode).toBe(200);
      expect(
        [...body.data, ...(secondPage.json() as { data: Array<{ id: string }> }).data]
          .map((row) => row.id)
          .sort(),
      ).toEqual([contact.public_id, second.public_id].sort());
      expect(await listedContactIds(`automation_id=${automation.public_id}&q=second`)).toEqual([
        second.public_id,
      ]);
    });
  });

  describe('DELETE /app/automations/{automation_id} cancels its open runs (AU12, AUC7)', () => {
    it('cancels the open runs in the same transaction, counts them in the audit and keeps the final ones', async () => {
      const finished = await contactOfTeam('finished.contact');
      const waiting = await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });
      const completed = await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: finished.id,
        status: 'completed',
        waiting_for: null,
        waiting_since_at: null,
        completed_at: new Date(),
      });
      const othersRun = await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: otherAutomation.id,
        contactId: finished.id,
      });
      await insertAutomationCommentLog({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: contact.id,
        run: waiting,
        overall_status: 'waiting',
        waiting_for: 'email',
      });

      const response = await deleteAutomation(automation.public_id);

      expect(response.statusCode).toBe(204);
      expect(await readRunRow(waiting.id)).toMatchObject({
        status: 'cancelled',
        cancel_reason: 'automation_deleted',
      });
      expect(await readRunEventTrail(waiting.id)).toEqual(['status_changed:cancelled']);
      expect((await readRunRow(completed.id))?.status).toBe('completed');
      expect((await readRunRow(othersRun.id))?.status).toBe('waiting');
      expect((await readCommentLogRows(team.organization.id))[0]?.overall_status).toBe('cancelled');
      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.automation.delete',
      });
      expect(audit).toEqual([
        expect.objectContaining({
          metadata: expect.objectContaining({
            automation_public_id: automation.public_id,
            cancelled_run_count: 1,
          }),
        }),
      ]);
    });
  });

  // B-08 at a bulk end (fix-automation-delivery-and-builder #21): the ended people's chats are closed.
  describe('a bulk end and a waiting broadcast whose automation is gone', () => {
    const ends = {
      delete: () => deleteAutomation(automation.public_id),
      'pause with cancel': () =>
        injectAuthenticated(app, {
          method: 'POST',
          url: automationActionPath({
            automationPublicId: automation.public_id,
            action: 'pause',
          }),
          token: team.ownerToken,
          payload: { mode: 'cancel' },
        }),
    };
    const endings = Object.keys(ends) as Array<keyof typeof ends>;

    async function openRunOf(person: ContactFixtureRow, of = automation) {
      return insertAutomationRun({
        organizationId: team.organization.id,
        automationId: of.id,
        contactId: person.id,
      });
    }

    it.each(endings)('%s: the broadcast is cancelled, its owner told once', async (ending) => {
      const gone = await broadcastOfGoneAutomation();
      const healthy = await waitingBroadcast();
      const runs = [await openRunOf(contact), await openRunOf(await contactOfTeam('second'))];
      expect((await ends[ending]()).statusCode).toBeLessThan(300);
      for (const run of runs) expect((await readRunRow(run.id))?.status).toBe('cancelled');
      expect(await broadcastOutcome(gone)).toEqual(STOPPED_AND_TOLD);
      expect(await broadcastOutcome(healthy)).toMatchObject({ status: 'waiting_for_chats' });
      expect(await operatorQuery`SELECT id FROM app.broadcast_recipients`).toEqual([]);
    });

    it.each(endings)(
      '%s: nothing is checked while each ended person has another open run or a waiting broadcast message',
      async (ending) => {
        const gone = await broadcastOfGoneAutomation();
        const sending = await waitingBroadcast();
        const awaited = await contactOfTeam('has.a.recipient');
        await operatorQuery`
          INSERT INTO app.broadcast_recipients
            (public_id, organization_id, channel_account_id, broadcast_id, broadcast_started_at,
             contact_id, status)
          VALUES (${generatePublicId('broadcastRecipient')}, ${team.organization.id},
                  ${account.channel_account_id}, ${sending}, now(), ${awaited.id}, 'waiting')`;
        await openRunOf(contact);
        await openRunOf(contact, otherAutomation);
        await openRunOf(awaited);
        expect((await ends[ending]()).statusCode).toBeLessThan(300);
        expect(await broadcastOutcome(gone)).toEqual(STILL_WAITING);
      },
    );
  });

  // fix-automation-delivery-and-builder #21 (D8, D9): the waiting messages of what the edit removed
  // are cancelled, and the runs held at them end in the same commit; nobody else is touched.
  describe('PATCH /app/automations/{automation_id} ends the runs held at what it removed (#21)', () => {
    const text = (body: string) => ({ kind: 'text', wait_minutes: 0, text: body }) as const;
    const question = { on: true, wordings: ['What is it?'] };
    const follow = {
      on: true,
      versions: [
        {
          text: 'Follow us',
          profile_button_title: 'Profile',
          following_button_title: "I'm following",
        },
      ],
    };
    const everything = () =>
      completeAutomationSteps({
        follow,
        email: question,
        phone: question,
        messages: [text('One'), text('Two'), text('Three')],
      });

    async function editedAutomation(status: 'live' | 'paused' = 'live') {
      return insertAutomation({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
        name: 'Edited',
        status,
        steps: everything(),
      });
    }

    /** Someone whose run is held `running` at a step, with that step's message. */
    async function heldRun({
      edited,
      username,
      isChatOpen = false,
      run = {},
      message = {},
    }: {
      edited: AutomationFixtureRow;
      username: string;
      /** A lead who wrote just now: a waiting broadcast to leads may take her. */
      isChatOpen?: boolean;
      run?: Partial<AutomationRunFixtureRow>;
      message?: Partial<Parameters<typeof insertInstagramOutgoingMessage>[0]>;
    }): Promise<AutomationRunFixtureRow> {
      const person = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
        username,
        ...(isChatOpen ? { tags: ['lead'], last_direct_message_received_at: new Date() } : {}),
      });
      const row = await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: edited.id,
        contactId: person.id,
        status: 'running',
        current_step: 'messages',
        waiting_for: null,
        waiting_since_at: null,
        direct_message_sent_at: new Date(),
        ...run,
      });
      await insertInstagramOutgoingMessage({
        run: row,
        channelAccountId: account.channel_account_id,
        status: 'waiting',
        reason: null,
        ...message,
      });
      return row;
    }

    async function editSteps(edited: AutomationFixtureRow, steps: AutomationSteps) {
      const response = await injectAuthenticated(app, {
        method: 'PATCH',
        url: automationPath(edited.public_id),
        token: team.ownerToken,
        payload: { steps },
      });
      expect(response.json()).toMatchObject({ data: { id: edited.public_id } });
    }

    async function messagesOfRun(run: AutomationRunFixtureRow) {
      return (await readInstagramOutgoingMessages(team.organization.id))
        .filter((row) => row.automation_run_id === run.id)
        .map((row) => [row.message_type, row.message_number, row.status, row.reason]);
    }

    const CANCELLED = { status: 'cancelled', cancel_reason: 'cancelled_by_owner' };

    it.each(['live', 'paused'] as const)(
      'fewer messages on a %s one: who waited for a removed message is ended; who waits for a kept one, or whose message is being sent, goes on',
      async (status) => {
        const edited = await editedAutomation(status);
        const removed = await heldRun({
          edited,
          username: 'waits.for.third',
          run: { last_message_number: 2 },
          message: { message_number: 3 },
        });
        const kept = await heldRun({
          edited,
          username: 'waits.for.second',
          run: { last_message_number: 1 },
          message: { message_number: 2 },
        });
        const sending = await heldRun({
          edited,
          username: 'third.going.out',
          run: { last_message_number: 2 },
          message: { message_number: 3, status: 'sending', sending_at: new Date() },
        });

        await editSteps(edited, { ...everything(), messages: [text('One'), text('Two')] });

        expect(await readRunRow(removed.id)).toMatchObject(CANCELLED);
        expect(await messagesOfRun(removed)).toEqual([
          ['message', 3, 'cancelled', 'cancelled_by_owner'],
        ]);
        expect(await readRunEventTrail(removed.id)).toEqual(['status_changed:cancelled']);
        expect((await readRunRow(kept.id))?.status).toBe('running');
        expect(await messagesOfRun(kept)).toEqual([['message', 2, 'waiting', null]]);
        expect((await readRunRow(sending.id))?.status).toBe('running');
        expect(await messagesOfRun(sending)).toEqual([['message', 3, 'sending', null]]);
        expect((await readOpenRunKeys(team.organization.id)).sort()).toEqual(
          [kept, sending].map((run) => `${edited.id}:${run.contact_id}:${run.id}`).sort(),
        );
      },
    );

    // fix-lane-thirteen-edge-cases #2 (R4, D21–D23): a message taken out before others.
    describe('a middle message removed: everyone waiting for a later one still gets it', () => {
      /** Someone who got messages 1 to `next - 1` and waits for message `next`. */
      async function waitingFor({
        edited,
        username,
        next,
        status = 'waiting',
        isChatOpen = false,
        run = {},
      }: {
        edited: AutomationFixtureRow;
        username: string;
        next: number;
        status?: 'waiting' | 'sending';
        /** Her window is open, so a message saved after an earlier one's result may go. */
        isChatOpen?: boolean;
        run?: Partial<AutomationRunFixtureRow>;
      }) {
        const held = await heldRun({
          edited,
          username,
          isChatOpen,
          run: { last_message_number: next === 1 ? null : next - 1, ...run },
          message: {
            message_number: next,
            status,
            ...(status === 'sending' ? { sending_at: new Date() } : {}),
          },
        });
        for (let number = 1; number < next; number += 1) {
          await insertInstagramOutgoingMessage({
            run: held,
            channelAccountId: account.channel_account_id,
            status: 'sent',
            reason: null,
            sent_at: new Date(),
            message_number: number,
          });
        }
        return held;
      }

      const placeOf = async (run: AutomationRunFixtureRow) => {
        const row = await readRunRow(run.id);
        const open = (await messagesOfRun(run)).filter(
          ([, , status]) => status === 'waiting' || status === 'sending',
        );
        return { status: row?.status, last: row?.last_message_number, open };
      };

      it.each(['live', 'paused'] as const)(
        'on a %s one: she who waits for the third waits for it at its new place; she who waits for the first is untouched',
        async (status) => {
          const edited = await editedAutomation(status);
          const third = await waitingFor({ edited, username: 'waits.for.third', next: 3 });
          const going = await waitingFor({
            edited,
            username: 'third.going.out',
            next: 3,
            status: 'sending',
          });
          const first = await waitingFor({ edited, username: 'waits.for.first', next: 1 });

          await editSteps(edited, { ...everything(), messages: [text('One'), text('Three')] });

          expect(await placeOf(third)).toEqual({
            status: 'running',
            last: 1,
            open: [['message', 2, 'waiting', null]],
          });
          expect(await placeOf(going)).toEqual({
            status: 'running',
            last: 1,
            open: [['message', 2, 'sending', null]],
          });
          expect(await placeOf(first)).toEqual({
            status: 'running',
            last: null,
            open: [['message', 1, 'waiting', null]],
          });
          // What she already got keeps its row, out of the way of the messages still to come.
          expect((await messagesOfRun(third)).map((row) => row[2]).sort()).toEqual([
            'sent',
            'sent',
            'waiting',
          ]);
        },
      );

      it('she who waited for the removed one goes on with the next message, never the removed one', async () => {
        const edited = await editedAutomation();
        const second = await waitingFor({ edited, username: 'waits.for.second', next: 2 });

        await editSteps(edited, { ...everything(), messages: [text('One'), text('Three')] });

        expect(await placeOf(second)).toEqual({
          status: 'running',
          last: 1,
          open: [['message', 2, 'waiting', null]],
        });
      });

      it('the first one removed, a kept one edited in the same save: both still find their message', async () => {
        const edited = await editedAutomation();
        const third = await waitingFor({ edited, username: 'waits.for.third', next: 3 });
        const second = await waitingFor({ edited, username: 'waits.for.second', next: 2 });

        await editSteps(edited, {
          ...everything(),
          messages: [text('Two'), text('Three, new words')],
        });

        expect(await placeOf(third)).toMatchObject({
          last: 1,
          open: [['message', 2, 'waiting', null]],
        });
        expect(await placeOf(second)).toMatchObject({
          last: null,
          open: [['message', 1, 'waiting', null]],
        });
      });

      it('two removals one after the other: she still finds her message', async () => {
        const edited = await editedAutomation();
        const four = {
          ...everything(),
          messages: [text('One'), text('Two'), text('Three'), text('Four')],
        };
        await editSteps(edited, four);
        const fourth = await waitingFor({ edited, username: 'waits.for.fourth', next: 4 });

        await editSteps(edited, { ...four, messages: [text('One'), text('Three'), text('Four')] });
        expect(await placeOf(fourth)).toMatchObject({
          last: 2,
          open: [['message', 3, 'waiting', null]],
        });

        await editSteps(edited, { ...four, messages: [text('Three'), text('Four')] });
        expect(await placeOf(fourth)).toMatchObject({
          last: 1,
          open: [['message', 2, 'waiting', null]],
        });
      });

      it('the removed one had a picture and the next is of another kind: she gets the next one, whole', async () => {
        const choices = {
          kind: 'quick_replies' as const,
          wait_minutes: 0,
          text: 'Pick one',
          replies: ['Yes', 'No'],
        };
        const edited = await editedAutomation();
        const steps = { ...everything(), messages: [text('One'), text('Two'), choices] };
        await editSteps(edited, steps);
        const second = await waitingFor({ edited, username: 'waits.for.second', next: 2 });
        await insertInstagramOutgoingMessage({
          run: second,
          channelAccountId: account.channel_account_id,
          status: 'waiting',
          reason: null,
          message_number: 2,
          message_kind: 'image',
        });

        await editSteps(edited, { ...steps, messages: [text('One'), choices] });

        expect(await placeOf(second)).toEqual({
          status: 'running',
          last: 1,
          open: [['message', 2, 'waiting', null]],
        });
        const kinds = await operatorQuery<Array<{ message_kind: string; status: string }>>`
          SELECT message_kind, status FROM app.instagram_outgoing_messages
          WHERE automation_run_id = ${second.id} AND status <> 'sent' ORDER BY status`;
        expect(kinds).toEqual([
          { message_kind: 'image', status: 'cancelled' },
          { message_kind: 'quick_replies', status: 'waiting' },
        ]);
      });

      const numbered = (count: number) =>
        Array.from({ length: count }, (_value, index) =>
          text(`Message ${index + 1}, about ${'abcdefghij'[index]?.repeat(12)}`),
        );
      /** The list without one message (1 is the first). */
      const without = <Message>({ list, number }: { list: Message[]; number: number }): Message[] =>
        list.filter((_message, index) => index !== number - 1);
      const saveList = (edited: AutomationFixtureRow, messages: AutomationSteps['messages']) =>
        editSteps(edited, { ...everything(), messages });
      /** Every list message of the run as she gets them: number, kind, status and time. */
      const listOf = async (run: AutomationRunFixtureRow) =>
        (await readInstagramOutgoingMessages(team.organization.id))
          .filter((row) => row.automation_run_id === run.id)
          .map((row) => ({
            number: row.message_number,
            kind: row.message_kind,
            status: row.status,
            at: row.not_before?.toISOString(),
            row,
          }));
      const waitingOf = async (run: AutomationRunFixtureRow) =>
        (await listOf(run)).filter(({ status }) => status === 'waiting');

      /** The result of the message she waits for, or of the one named. */
      async function settle({
        run,
        status = 'sent',
        reason = null,
        message,
      }: {
        run: AutomationRunFixtureRow;
        status?: 'sent' | 'skipped' | 'unknown';
        reason?: string | null;
        message?: Awaited<ReturnType<typeof listOf>>[number] | undefined;
      }) {
        const row = (message ?? (await waitingOf(run)).at(-1))?.row;
        if (row === undefined) throw new Error('nothing waits');
        await operatorQuery`
          UPDATE app.instagram_outgoing_messages
          SET status = ${status}, reason = ${reason}, sending_at = NULL,
              sent_at = ${status === 'sent' ? new Date().toISOString() : null}
          WHERE id = ${row.id}`;
        await app.appDomain.automationRunService.recordMessageResult({
          scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: team.organization.public_id }),
          databaseHandle: undefined as never,
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          automationRunId: run.id,
          automationRunStartedAt: run.started_at,
          messagePublicId: row.public_id,
          step: 'messages',
          messageNumber: row.message_number,
          result: status,
          reason,
          occurredAt: new Date(),
        });
      }

      // R4 #2 a).
      it('a message removed and the next one’s typo fixed in the same save: she still gets the next one', async () => {
        const edited = await editedAutomation();
        const guide = text('Here is your free gudie to baking bread at home.');
        const offer = text('Our course starts on Monday, use the code BREAD.');
        await saveList(edited, [text('One'), guide, offer]);
        const waitsForOffer = await waitingFor({ edited, username: 'waits.for.offer', next: 3 });
        const waitsForGuide = await waitingFor({ edited, username: 'waits.for.guide', next: 2 });

        await saveList(edited, [text('One'), { ...offer, text: `${offer.text} Bye!` }]);

        for (const run of [waitsForOffer, waitsForGuide]) {
          expect(await placeOf(run)).toEqual({
            status: 'running',
            last: 1,
            open: [['message', 2, 'waiting', null]],
          });
        }
        await settle({ run: waitsForOffer });
        expect((await readRunRow(waitsForOffer.id))?.status).toBe('completed');
      });

      it.each([
        [
          'its link',
          'Here is your guide: https://example.com/a',
          'Here is your course',
          'Here is your course: https://example.com/a',
        ],
        ['its words', 'Download the guide here.', 'Enjoy!', 'Download the guide here. Enjoy!'],
      ])(
        'a message removed and %s put into the next one in the same save: she still gets the next one',
        async (_case, removed, next, nextEdited) => {
          const edited = await editedAutomation();
          await saveList(edited, [text('One'), text(removed), text(next)]);
          const third = await waitingFor({ edited, username: 'waits.for.third', next: 3 });
          const second = await waitingFor({ edited, username: 'waits.for.second', next: 2 });

          await saveList(edited, [text('One'), text(nextEdited)]);

          for (const run of [third, second]) {
            expect(await placeOf(run)).toEqual({
              status: 'running',
              last: 1,
              open: [['message', 2, 'waiting', null]],
            });
          }
        },
      );

      // R4 #2 b).
      describe('the next message is a text with a picture', () => {
        const PICTURE = 'upl_a1b2c3d4e5f6g7h8i9j0k';
        const OTHER_PICTURE = 'upl_k1b2c3d4e5f6g7h8i9j0a';
        const at = new Date(Date.now() + 3_600_000);

        /** Seeds the stored list: an upload's own checks are the save's, not this move's. */
        async function automationOf(messages: AutomationSteps['messages']) {
          return insertAutomation({
            organizationId: team.organization.id,
            instagramAccountId: account.id,
            name: 'With pictures',
            status: 'paused',
            steps: { ...everything(), messages },
          });
        }

        async function waitsForSecond(
          edited: AutomationFixtureRow,
          columns: Partial<Parameters<typeof insertInstagramOutgoingMessage>[0]> = {},
        ) {
          return heldRun({
            edited,
            username: 'waits.for.second',
            run: { last_message_number: 1 },
            message: { message_number: 2, not_before: at, ...columns },
          });
        }

        const withPicture = { ...text('Three'), image_upload_id: PICTURE };

        it('she who waited for the removed one gets both, the picture first, at the same time', async () => {
          const edited = await automationOf([text('One'), text('Two'), withPicture]);
          const second = await waitsForSecond(edited);
          const [removed] = await waitingOf(second);

          await saveList(edited, [text('One'), withPicture]);

          const waiting = await waitingOf(second);
          expect(waiting.map(({ number, kind, at: time }) => [number, kind, time])).toEqual([
            [2, 'image', at.toISOString()],
            [2, 'text', at.toISOString()],
          ]);
          for (const { row } of waiting) {
            expect(row).toMatchObject({
              lane: 'fast',
              channel: 'direct',
              version_number: 1,
              is_counted_as_direct_message: true,
              created_at: removed?.row.created_at,
              trigger_occurred_at: removed?.row.trigger_occurred_at,
            });
          }
          expect((await listOf(second)).filter(({ status }) => status !== 'waiting')).toMatchObject(
            [{ number: 11, kind: 'text', status: 'cancelled' }],
          );
          // The pair's text moves the run on, as any does.
          await settle({ run: second });
          expect((await readRunRow(second.id))?.status).toBe('completed');
        });

        it('the removed one was a picture alone: she gets the next one’s text and picture', async () => {
          const image = { kind: 'image' as const, wait_minutes: 0, upload_id: OTHER_PICTURE };
          const edited = await automationOf([text('One'), image, withPicture]);
          const second = await waitsForSecond(edited, { message_kind: 'image' });

          await saveList(edited, [text('One'), withPicture]);

          expect((await waitingOf(second)).map(({ number, kind }) => [number, kind])).toEqual([
            [2, 'image'],
            [2, 'text'],
          ]);
        });

        it('the removed one had a picture too: one picture and one text wait', async () => {
          const edited = await automationOf([
            text('One'),
            { ...text('Two'), image_upload_id: OTHER_PICTURE },
            withPicture,
          ]);
          const second = await waitsForSecond(edited, { message_kind: 'image' });
          await insertInstagramOutgoingMessage({
            run: second,
            channelAccountId: account.channel_account_id,
            status: 'waiting',
            reason: null,
            message_number: 2,
            not_before: at,
          });

          await saveList(edited, [text('One'), withPicture]);

          expect(
            (await listOf(second)).map(({ number, kind, status }) => [number, kind, status]),
          ).toEqual([
            [2, 'image', 'waiting'],
            [2, 'text', 'waiting'],
          ]);
        });

        it('the removed one’s picture went already: the next one comes with its own', async () => {
          const edited = await automationOf([
            text('One'),
            { ...text('Two'), image_upload_id: OTHER_PICTURE },
            withPicture,
          ]);
          const second = await waitsForSecond(edited, {
            message_kind: 'image',
            status: 'sent',
            sent_at: new Date(),
          });
          await insertInstagramOutgoingMessage({
            run: second,
            channelAccountId: account.channel_account_id,
            status: 'waiting',
            reason: null,
            message_number: 2,
            not_before: at,
          });

          await saveList(edited, [text('One'), withPicture]);

          expect(
            (await listOf(second)).map(({ number, kind, status }) => [number, kind, status]),
          ).toEqual([
            [11, 'image', 'sent'],
            [11, 'text', 'cancelled'],
            [2, 'image', 'waiting'],
            [2, 'text', 'waiting'],
          ]);
        });

        it('the reverse: the removed one had a picture and the next has none — only the text waits', async () => {
          const edited = await automationOf([text('One'), withPicture, text('Something else')]);
          const second = await waitsForSecond(edited, { message_kind: 'image' });
          await insertInstagramOutgoingMessage({
            run: second,
            channelAccountId: account.channel_account_id,
            status: 'waiting',
            reason: null,
            message_number: 2,
            not_before: at,
          });

          await saveList(edited, [text('One'), text('Something else')]);

          expect(
            (await listOf(second)).map(({ number, kind, status }) => [number, kind, status]),
          ).toEqual([
            [11, 'image', 'cancelled'],
            [2, 'text', 'waiting'],
          ]);
        });

        it('a private reply to her comment takes the text alone', async () => {
          const edited = await automationOf([text('One'), text('Two'), withPicture]);
          const second = await waitsForSecond(edited, { lane: 'slow', channel: 'private_reply' });

          await saveList(edited, [text('One'), withPicture]);

          expect(
            (await listOf(second)).map(({ number, kind, status }) => [number, kind, status]),
          ).toEqual([[2, 'text', 'waiting']]);
        });
      });

      // R4 #2 c).
      describe('a full list of ten', () => {
        it('the ninth removed: she who got it and waits for the tenth still gets it', async () => {
          const edited = await editedAutomation();
          await saveList(edited, numbered(10));
          const tenth = await waitingFor({ edited, username: 'waits.for.tenth', next: 10 });

          await saveList(edited, without({ list: numbered(10), number: 9 }));

          expect(await placeOf(tenth)).toEqual({
            status: 'running',
            last: 8,
            open: [['message', 9, 'waiting', null]],
          });
          // What she got of the removed one stays in the history, out of the list.
          expect((await listOf(tenth)).filter(({ number }) => number === 11)).toMatchObject([
            { status: 'sent' },
          ]);
        });

        it('removed, added, removed again and again: she still gets her message', async () => {
          const edited = await editedAutomation();
          const last = text('The very last words of this whole conversation');
          await saveList(edited, [...numbered(9), last]);
          const tenth = await waitingFor({ edited, username: 'waits.for.tenth', next: 10 });

          for (let round = 0; round < 3; round += 1) {
            await saveList(edited, [...without({ list: numbered(9), number: 4 }), last]);
            expect(await placeOf(tenth)).toMatchObject({
              last: 8,
              open: [['message', 9, 'waiting', null]],
            });
            await saveList(edited, [
              text(`New ${'xyz'[round]?.repeat(9)}`),
              ...without({ list: numbered(9), number: 4 }),
              last,
            ]);
            expect(await placeOf(tenth)).toMatchObject({
              last: 9,
              open: [['message', 10, 'waiting', null]],
            });
          }
          expect((await listOf(tenth)).filter(({ status }) => status === 'sent')).toHaveLength(9);
        });

        it('a contact’s history names no place for a removed message', async () => {
          const edited = await editedAutomation();
          await saveList(edited, numbered(10));
          const tenth = await waitingFor({ edited, username: 'waits.for.tenth', next: 10 });
          await saveList(edited, without({ list: numbered(10), number: 9 }));
          const person = await operatorQuery<Array<{ public_id: string }>>`
            SELECT public_id FROM app.contacts WHERE id = ${tenth.contact_id}`;

          const response = await injectAuthenticated(app, {
            method: 'GET',
            url: `${contactPath(person[0]?.public_id ?? '')}/activity?limit=50`,
            token: team.ownerToken,
          });

          const entries = (response.json() as { data: Array<Record<string, unknown>> }).data;
          const numbers = entries
            .filter((entry) => entry.message_type === 'message')
            .map((entry) => entry.message_number);
          expect(numbers).toHaveLength(10);
          expect(numbers).toContain(null);
          expect(numbers).not.toContain(11);
        });
      });

      it('a new place taken by a row an older edit left at the end: it makes room, she keeps her message', async () => {
        const edited = await editedAutomation();
        await saveList(edited, numbered(9));
        const ninth = await waitingFor({ edited, username: 'waits.for.ninth', next: 9 });
        await insertInstagramOutgoingMessage({
          run: ninth,
          channelAccountId: account.channel_account_id,
          status: 'sent',
          reason: null,
          sent_at: new Date(),
          message_number: 10,
        });

        await saveList(edited, [text('New first'), ...numbered(9)]);

        expect(await placeOf(ninth)).toMatchObject({
          last: 9,
          open: [['message', 10, 'waiting', null]],
        });
      });

      it('one removed and the others swapped: she gets each message she missed once, none twice', async () => {
        const edited = await editedAutomation();
        const [one, two, three, four] = numbered(4) as [
          ReturnType<typeof text>,
          ReturnType<typeof text>,
          ReturnType<typeof text>,
          ReturnType<typeof text>,
        ];
        await saveList(edited, [one, two, three, four]);
        const third = await waitingFor({
          edited,
          username: 'waits.for.third',
          next: 3,
          isChatOpen: true,
        });

        // Three, One, Four: she got One and waits for Three.
        await saveList(edited, [three, one, four]);
        expect(await placeOf(third)).toMatchObject({
          last: null,
          open: [['message', 1, 'waiting', null]],
        });
        await settle({ run: third });
        // Four, never One again.
        expect(await placeOf(third)).toMatchObject({
          last: 2,
          open: [['message', 3, 'waiting', null]],
        });
        await settle({ run: third });
        expect((await readRunRow(third.id))?.status).toBe('completed');
      });

      it('nothing left but what she already got: her run ends, nothing is sent', async () => {
        const edited = await editedAutomation();
        const [one, two, three] = numbered(3) as [
          ReturnType<typeof text>,
          ReturnType<typeof text>,
          ReturnType<typeof text>,
        ];
        await saveList(edited, [one, two, three]);
        const third = await waitingFor({ edited, username: 'waits.for.third', next: 3 });
        await saveList(edited, [three, one]);
        await saveList(edited, [one]);

        expect(await readRunRow(third.id)).toMatchObject(CANCELLED);
        expect(await waitingOf(third)).toEqual([]);
        expect(await readRunEventTrail(third.id)).toEqual(['status_changed:cancelled']);
      });

      it.each([
        ['sent', null],
        ['skipped', 'cancelled_by_owner'],
      ] as const)(
        'the removed one is being sent and comes back %s: she goes on with the next',
        async (status, reason) => {
          const edited = await editedAutomation();
          const four = numbered(4);
          await saveList(edited, four);
          const second = await waitingFor({
            edited,
            username: 'second.going.out',
            next: 2,
            status: 'sending',
            isChatOpen: true,
          });

          await saveList(edited, without({ list: four, number: 2 }));
          expect(await waitingOf(second)).toEqual([]);
          const goingOut = (await listOf(second)).find((row) => row.status === 'sending');
          await settle({ run: second, status, reason, message: goingOut });

          expect(await placeOf(second)).toEqual({
            status: 'running',
            last: 1,
            open: [['message', 2, 'waiting', null]],
          });
        },
      );

      it('whether the removed one went is unclear: its late proof brings the next, once', async () => {
        const edited = await editedAutomation();
        const four = numbered(4);
        await saveList(edited, four);
        const second = await waitingFor({
          edited,
          username: 'second.unclear',
          next: 2,
          isChatOpen: true,
        });
        await settle({ run: second, status: 'unknown' });
        await saveList(edited, without({ list: four, number: 2 }));
        const unclear = (await listOf(second)).find((row) => row.status === 'unknown');

        await settle({ run: second, message: unclear });
        await settle({ run: second, message: unclear });

        expect(await placeOf(second)).toEqual({
          status: 'running',
          last: 1,
          open: [['message', 2, 'waiting', null]],
        });
      });

      it('the version drawn for each message moves with it', async () => {
        const edited = await editedAutomation();
        const third = await waitingFor({
          edited,
          username: 'waits.for.third',
          next: 3,
          run: { version_numbers: { messages: { '1': 2, '2': 3, '3': 4 }, follow_asks: 1 } },
        });

        await editSteps(edited, { ...everything(), messages: [text('One'), text('Three')] });

        expect((await readRunRow(third.id))?.version_numbers).toEqual({
          messages: { '1': 2, '2': 4 },
          follow_asks: 1,
        });
      });
    });

    it('a message and its picture: the pair is cancelled, the run ended once', async () => {
      const edited = await editedAutomation();
      const run = await heldRun({
        edited,
        username: 'picture.beside',
        run: { last_message_number: 2 },
        message: { message_number: 3, message_kind: 'image' },
      });
      await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        status: 'waiting',
        reason: null,
        message_number: 3,
      });
      await editSteps(edited, { ...everything(), messages: [text('One')] });
      expect(await readRunRow(run.id)).toMatchObject(CANCELLED);
      expect((await messagesOfRun(run)).map((row) => row[2])).toEqual(['cancelled', 'cancelled']);
      expect(await readRunEventTrail(run.id)).toEqual(['status_changed:cancelled']);
    });

    it.each([
      [
        'follow',
        'follow_check',
        'follow_check',
        { channel: null, is_counted_as_direct_message: false },
      ],
      ['follow', 'follow_check', 'follow_request', {}],
      ['email', 'email_collect', 'email_question', {}],
      ['phone', 'phone_collect', 'phone_question', {}],
    ] as const)(
      'turning %s off ends the run held at %s by its waiting %s; a run past it goes on',
      async (part, currentStep, messageType, columns) => {
        const edited = await editedAutomation();
        const held = await heldRun({
          edited,
          username: 'held.here',
          run: { current_step: currentStep },
          message: { message_type: messageType, message_number: null, ...columns },
        });
        const past = await heldRun({ edited, username: 'past.it' });
        await editSteps(edited, {
          ...everything(),
          [part]: { ...everything()[part], on: false },
        } as AutomationSteps);
        expect(await readRunRow(held.id)).toMatchObject(CANCELLED);
        expect(await messagesOfRun(held)).toEqual([
          [messageType, null, 'cancelled', 'cancelled_by_owner'],
        ]);
        expect((await readRunRow(past.id))?.status).toBe('running');
        expect(await messagesOfRun(past)).toEqual([['message', 1, 'waiting', null]]);
      },
    );

    it('turning the hello off: a comment whose hello waits is ended with its public reply; a nudge goes, its run stays; a public reply after a DM still goes', async () => {
      const edited = await editedAutomation();
      const commentRun = {
        trigger_type: 'comment' as const,
        trigger_instagram_comment_id: nextInstagramObjectId(),
        trigger_instagram_media_id: nextInstagramObjectId(),
      };
      const publicReply = {
        message_type: 'public_reply' as const,
        message_number: null,
        lane: 'reply' as const,
        channel: 'comment_reply' as const,
        is_counted_as_direct_message: false,
        status: 'waiting' as const,
        reason: null,
      };
      const held = await heldRun({
        edited,
        username: 'hello.waits',
        run: { ...commentRun, current_step: 'comment_reply', direct_message_sent_at: null },
        message: {
          message_type: 'opening_message',
          message_number: null,
          lane: 'slow',
          channel: 'private_reply',
        },
      });
      await insertInstagramOutgoingMessage({
        run: held,
        channelAccountId: account.channel_account_id,
        ...publicReply,
      });
      await insertAutomationCommentLog({
        organizationId: team.organization.id,
        automationId: edited.id,
        contactId: held.contact_id,
        run: held,
        overall_status: 'started',
        public_reply_status: 'waiting',
      });
      const tapping = await heldRun({
        edited,
        username: 'has.the.button',
        run: {
          status: 'waiting',
          current_step: 'comment_reply',
          waiting_for: 'opening_message_button',
          waiting_since_at: new Date(),
        },
        message: { message_type: 'nudge', message_number: null },
      });
      const onMessages = await heldRun({
        edited,
        username: 'on.messages',
        run: { ...commentRun, trigger_instagram_comment_id: nextInstagramObjectId() },
      });
      await insertInstagramOutgoingMessage({
        run: onMessages,
        channelAccountId: account.channel_account_id,
        ...publicReply,
      });

      await editSteps(edited, {
        ...everything(),
        hello: { ...everything().hello, on: false },
      } as AutomationSteps);

      expect(await readRunRow(held.id)).toMatchObject(CANCELLED);
      expect((await messagesOfRun(held)).map((row) => [row[0], row[2]])).toEqual([
        ['opening_message', 'cancelled'],
        ['public_reply', 'cancelled'],
      ]);
      expect((await readCommentLogRows(team.organization.id))[0]).toMatchObject({
        overall_status: 'cancelled',
        public_reply_status: 'skipped',
        public_reply_skip_reason: 'cancelled_by_owner',
      });
      expect((await readRunRow(tapping.id))?.status).toBe('waiting');
      expect(await messagesOfRun(tapping)).toEqual([
        ['nudge', null, 'cancelled', 'cancelled_by_owner'],
      ]);
      expect((await readRunRow(onMessages.id))?.status).toBe('running');
      expect((await messagesOfRun(onMessages)).map((row) => row[2])).toEqual([
        'waiting',
        'waiting',
      ]);
    });

    it('a list run ended after its first DM keeps its waiting public reply', async () => {
      const edited = await editedAutomation();
      const run = await heldRun({
        edited,
        username: 'reply.after.dm',
        run: {
          trigger_type: 'comment',
          trigger_instagram_comment_id: nextInstagramObjectId(),
          trigger_instagram_media_id: nextInstagramObjectId(),
          last_message_number: 2,
        },
        message: { message_number: 3 },
      });
      await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        message_type: 'public_reply',
        message_number: null,
        lane: 'reply',
        channel: 'comment_reply',
        is_counted_as_direct_message: false,
        status: 'waiting',
        reason: null,
      });
      await insertAutomationCommentLog({
        organizationId: team.organization.id,
        automationId: edited.id,
        contactId: run.contact_id,
        run,
        overall_status: 'started',
        public_reply_status: 'waiting',
      });
      await editSteps(edited, { ...everything(), messages: [text('One')] });
      expect(await readRunRow(run.id)).toMatchObject(CANCELLED);
      expect((await messagesOfRun(run)).map((row) => [row[0], row[2]])).toEqual([
        ['message', 'cancelled'],
        ['public_reply', 'waiting'],
      ]);
      expect((await readCommentLogRows(team.organization.id))[0]).toMatchObject({
        overall_status: 'cancelled',
        public_reply_status: 'waiting',
      });
    });

    it('a broadcast that waits for chats takes whom the save freed, when her chat is open', async () => {
      const edited = await editedAutomation();
      const broadcastId = await waitingBroadcast();
      const third = { run: { last_message_number: 2 }, message: { message_number: 3 } };
      const open = await heldRun({ edited, username: 'chat.open', isChatOpen: true, ...third });
      const closed = await heldRun({ edited, username: 'chat.closed', ...third });
      await editSteps(edited, { ...everything(), messages: [text('One')] });
      for (const run of [open, closed]) expect(await readRunRow(run.id)).toMatchObject(CANCELLED);
      expect(
        await operatorQuery`
          SELECT contact_id::int, status FROM app.broadcast_recipients
           WHERE broadcast_id = ${broadcastId}`,
      ).toEqual([{ contact_id: open.contact_id, status: 'waiting' }]);
    });

    it('a waiting broadcast whose automation is gone is cancelled, its owner told once', async () => {
      const edited = await editedAutomation();
      const gone = await broadcastOfGoneAutomation();
      const third = { run: { last_message_number: 2 }, message: { message_number: 3 } };
      for (const username of ['first', 'second']) await heldRun({ edited, username, ...third });
      await editSteps(edited, { ...everything(), messages: [text('One')] });
      expect(await broadcastOutcome(gone)).toEqual(STOPPED_AND_TOLD);
    });

    /**
     * Comment runs held `running` with their open key, comment log and waiting public reply, seeded
     * in one statement: the first `beforeDirectMessage` at their hello, the rest — after their first
     * DM — at message 3 and its picture.
     */
    async function heldCommentRuns({
      edited,
      count,
      beforeDirectMessage,
    }: {
      edited: AutomationFixtureRow;
      count: number;
      beforeDirectMessage: number;
    }): Promise<void> {
      await withOperatorTransaction(async (transaction) => {
        await transaction`SET LOCAL statement_timeout = '60s'`;
        await transaction`
          WITH contacts AS (
            INSERT INTO app.contacts
              (public_id, organization_id, channel_account_id, instagram_user_id, username, first_seen_at)
            SELECT 'con_' || lpad(series::text, 21, '0'), ${team.organization.id}::bigint,
                   ${account.channel_account_id}::bigint, (9100000000000 + series)::text,
                   'held.' || series, now()
              FROM generate_series(1, ${count}::int) AS series
            RETURNING id
          ), people AS (
            SELECT id, row_number() OVER (ORDER BY id) <= ${beforeDirectMessage}::int AS is_at_hello
              FROM contacts
          )
          INSERT INTO app.automation_runs
              (public_id, organization_id, automation_id, contact_id, trigger_type,
               trigger_occurred_at, trigger_instagram_comment_id, trigger_instagram_media_id,
               once_key, status, current_step, last_message_number, direct_message_sent_at,
               last_instagram_event_key)
            SELECT 'run_' || lpad(id::text, 21, '0'), ${team.organization.id}::bigint,
                   ${edited.id}::bigint, id, 'comment', now(), (9200000000000 + id)::text,
                   '17900000000000001', '17900000000000001', 'running',
                   CASE WHEN is_at_hello THEN 'comment_reply' ELSE 'messages' END,
                   CASE WHEN is_at_hello THEN NULL ELSE 2 END,
                   CASE WHEN is_at_hello THEN NULL ELSE now() END, 'comment:held-' || id
              FROM people
        `;
        // As in production: the reference checks of the inserts below need the runs' statistics.
        await transaction`ANALYZE app.automation_runs`;
        await transaction`
          WITH runs AS (
            SELECT * FROM app.automation_runs WHERE automation_id = ${edited.id}::bigint
          ), keys AS (
            INSERT INTO app.automation_run_open_keys
              (organization_id, automation_id, contact_id, automation_run_id, automation_run_started_at)
            SELECT organization_id, automation_id, contact_id, id, started_at FROM runs
          ), logs AS (
            INSERT INTO app.automation_comment_logs
              (public_id, organization_id, automation_id, automation_name, contact_id,
               automation_run_id, automation_run_started_at, instagram_media_id,
               instagram_comment_id, overall_status, public_reply_status)
            SELECT 'log_' || lpad(id::text, 21, '0'), organization_id, automation_id, 'Edited',
                   contact_id, id, started_at, trigger_instagram_media_id,
                   trigger_instagram_comment_id, 'started', 'waiting'
              FROM runs
          )
          INSERT INTO app.instagram_outgoing_messages
            (public_id, organization_id, channel_account_id, automation_id, automation_run_id,
             automation_run_started_at, contact_id, message_type, message_number, message_kind, lane,
             channel, is_counted_as_direct_message, status, not_before, trigger_occurred_at)
          SELECT 'msg_' || part.place || lpad(runs.id::text, 20, '0'), runs.organization_id,
                 ${account.channel_account_id}::bigint, runs.automation_id, runs.id, runs.started_at,
                 runs.contact_id, part.type, part.number, part.kind, part.lane, part.channel,
                 part.lane <> 'reply', 'waiting', now(), now()
            FROM runs
            JOIN (VALUES
              (1, 'comment_reply', 'opening_message', NULL::int, 'text', 'slow', 'private_reply'),
              (2, 'comment_reply', 'public_reply', NULL, 'text', 'reply', 'comment_reply'),
              (3, 'messages', 'message', 3, 'text', 'fast', 'direct'),
              (4, 'messages', 'message', 3, 'image', 'fast', 'direct'),
              (5, 'messages', 'public_reply', NULL, 'text', 'reply', 'comment_reply')
            ) AS part (place, step, type, number, kind, lane, channel)
              ON part.step = runs.current_step`;
      });
    }

    // One statement binds at most 65,535 parameters: five per run event stopped at 13,107 runs.
    it('ends 14,000 held runs in one save, before and after their first DM', async () => {
      const edited = await editedAutomation();
      // The end hook asks for all of them at once, not person by person.
      await waitingBroadcast();
      const beforeDirectMessage = 13_500;
      const afterDirectMessage = 500;
      await heldCommentRuns({
        edited,
        count: beforeDirectMessage + afterDirectMessage,
        beforeDirectMessage,
      });
      const kept = await heldRun({ edited, username: 'waits.for.first' });
      await editSteps(edited, {
        ...everything(),
        hello: { ...everything().hello, on: false },
        messages: [text('One')],
      } as AutomationSteps);

      const organizationId = team.organization.id;
      expect(
        await operatorQuery`
          SELECT current_step, status, cancel_reason, count(*)::int AS count
            FROM app.automation_runs WHERE organization_id = ${organizationId}
           GROUP BY 1, 2, 3 ORDER BY count DESC`,
      ).toEqual([
        { current_step: 'comment_reply', ...CANCELLED, count: beforeDirectMessage },
        { current_step: 'messages', ...CANCELLED, count: afterDirectMessage },
        { current_step: 'messages', status: 'running', cancel_reason: null, count: 1 },
      ]);
      expect(await readOpenRunKeys(organizationId)).toEqual([
        `${edited.id}:${kept.contact_id}:${kept.id}`,
      ]);
      expect(
        await operatorQuery`
          SELECT event.event_type, event.status, count(*)::int AS count,
                 count(DISTINCT run.id)::int AS runs
            FROM app.automation_run_events AS event
            JOIN app.automation_runs AS run ON run.id = event.automation_run_id
             AND run.started_at = event.automation_run_started_at AND run.status = 'cancelled'
           WHERE event.organization_id = ${organizationId} GROUP BY 1, 2`,
      ).toEqual([
        { event_type: 'status_changed', status: 'cancelled', count: 14_000, runs: 14_000 },
      ]);
      expect(
        await operatorQuery`
          SELECT overall_status, public_reply_status, public_reply_skip_reason, count(*)::int AS count
            FROM app.automation_comment_logs WHERE organization_id = ${organizationId}
           GROUP BY 1, 2, 3 ORDER BY count DESC`,
      ).toEqual([
        {
          overall_status: 'cancelled',
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'cancelled_by_owner',
          count: beforeDirectMessage,
        },
        {
          overall_status: 'cancelled',
          public_reply_status: 'waiting',
          public_reply_skip_reason: null,
          count: afterDirectMessage,
        },
      ]);
      expect(
        await operatorQuery`
          SELECT message_type, message_number, status, reason, count(*)::int AS count
            FROM app.instagram_outgoing_messages WHERE organization_id = ${organizationId}
           GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3`,
      ).toEqual([
        {
          message_type: 'message',
          message_number: 1,
          status: 'waiting',
          reason: null,
          count: 1,
        },
        {
          message_type: 'message',
          message_number: 3,
          status: 'cancelled',
          reason: 'cancelled_by_owner',
          count: 2 * afterDirectMessage,
        },
        {
          message_type: 'opening_message',
          message_number: null,
          status: 'cancelled',
          reason: 'cancelled_by_owner',
          count: beforeDirectMessage,
        },
        {
          message_type: 'public_reply',
          message_number: null,
          status: 'cancelled',
          reason: 'cancelled_by_owner',
          count: beforeDirectMessage,
        },
        {
          message_type: 'public_reply',
          message_number: null,
          status: 'waiting',
          reason: null,
          count: afterDirectMessage,
        },
      ]);
    }, 120_000);
  });

  describe('DELETE /app/contacts/{contact_id} erases the run copies (AU26, CT8)', () => {
    it("cancels the contact's open runs, deletes their open keys and clears every comment-log copy", async () => {
      const open = await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });
      const log = await insertAutomationCommentLog({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: contact.id,
        run: open,
        overall_status: 'waiting',
        waiting_for: 'email',
        email_received: 'jordan@example.com',
      });

      const response = await injectAuthenticated(app, {
        method: 'DELETE',
        url: contactPath(contact.public_id),
        token: team.ownerToken,
      });

      expect(response.statusCode).toBe(204);
      expect(await readRunRow(open.id)).toMatchObject({
        status: 'cancelled',
        cancel_reason: 'contact_deleted',
      });
      expect(await readOpenRunKeys(team.organization.id)).toEqual([]);
      const [erasedLog] = await readCommentLogRows(team.organization.id);
      expect(erasedLog).toMatchObject({
        id: log.id,
        overall_status: 'cancelled',
        comment_text: null,
        commenter_username: null,
        commenter_instagram_user_id: null,
        email_received: null,
        phone_received: null,
        instagram_comment_id: log.instagram_comment_id,
      });
    });
  });

  describe('DELETE /app/social/channel-accounts/{channel_account_id} cancels nothing (IQ1, D24)', () => {
    it('leaves the waiting runs waiting', async () => {
      const waiting = await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });

      const response = await injectAuthenticated(app, {
        method: 'DELETE',
        url: await organizationChannelAccountPath(team.organization.id),
        token: team.ownerToken,
      });

      expect(response.statusCode).toBe(204);
      expect(await readRunRow(waiting.id)).toMatchObject({
        status: 'waiting',
        cancel_reason: null,
      });
    });
  });

  describe('the account settings the run engine reads through the channel account (AC-3.6, AC-3.7; R7, R14)', () => {
    let port: RecordingSendingPort;

    beforeEach(async () => {
      port = new RecordingSendingPort();
      app.appDomain.channelSendingPorts.instagram = port;
    });

    afterEach(() => {
      delete app.appDomain.channelSendingPorts.instagram;
    });

    async function saveSettings(values: {
      is_comment_reply_trigger_enabled?: boolean;
      is_once_per_person_per_post_enabled?: boolean;
    }): Promise<void> {
      await getOperatorDatabase()
        .insert(instagram_account_settings)
        .values({
          organization_id: team.organization.id,
          channel_account_id: account.channel_account_id,
          ...values,
        });
    }

    async function commentOnce({
      mediaId = '17900000000000001',
      parentCommentId = null,
    }: {
      mediaId?: string;
      parentCommentId?: string | null;
    } = {}) {
      const commentId = nextInstagramObjectId();
      const fresh = (await readContactRow(contact.id)) as ContactFixtureRow;
      return {
        commentId,
        result: await app.appDomain.automationRunService.startCommentRun({
          scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: team.organization.public_id }),
          channelAccountPublicId: account.public_id,
          contact: fresh,
          event: {
            eventKey: `comment:${commentId}`,
            eventId: commentId,
            occurredAt: new Date(),
            isLastAttempt: false,
          },
          kind: 'comment',
          commentId,
          mediaId,
          parentCommentId,
          text: 'link please',
          commenterUsername: 'jordan.lee',
        }),
      };
    }

    it('with replies under comments OFF, a reply under another comment starts nothing: ignored · thread_reply_off (AC-3.6)', async () => {
      await saveSettings({ is_comment_reply_trigger_enabled: false });
      const { result, commentId } = await commentOnce({ parentCommentId: '17950000000000999' });
      expect(result.outcome).toBe('comment_logged');
      const logs = (await readCommentLogRows(team.organization.id)).filter(
        (log) => log.instagram_comment_id === commentId,
      );
      // The newest go-live answers (change-automation-lifecycle AL5): "Catalog" went live last.
      expect(logs.find((log) => log.automation_id === otherAutomation.id)).toMatchObject({
        overall_status: 'ignored',
        ignored_reason: 'thread_reply_off',
      });
      expect(port.saved).toEqual([]);
      // ON (the default), the same reply starts a run.
      await getOperatorDatabase()
        .update(instagram_account_settings)
        .set({ is_comment_reply_trigger_enabled: true })
        .where(eq(instagram_account_settings.channel_account_id, account.channel_account_id));
      expect((await commentOnce({ parentCommentId: '17950000000000999' })).result.outcome).toBe(
        'run_started',
      );
    });

    it('with once per person per post OFF, a second comment on the same post starts a new run once her earlier run ended (AC-3.7)', async () => {
      await saveSettings({ is_once_per_person_per_post_enabled: false });
      const first = await commentOnce();
      expect(first.result.outcome).toBe('run_started');
      const [firstRun] = await readRunRows(team.organization.id);
      await getOperatorDatabase()
        .update(automation_runs)
        .set({ direct_message_sent_at: new Date() })
        .where(eq(automation_runs.id, firstRun!.id));
      await withAppDatabaseContext({
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: team.organization.public_id }),
        callback: (databaseHandle) =>
          app.appDomain.automationRunService.cancelContactOpenRuns({
            organizationId: team.organization.id,
            contactId: contact.id,
            reason: 'contact_excluded',
            databaseHandle,
          }),
      });
      const second = await commentOnce();
      expect(second.result.outcome).toBe('run_started');
      const runs = await readRunRows(team.organization.id);
      expect(runs.map((run) => run.once_key)).toEqual([
        `17900000000000001:${first.commentId}`,
        `17900000000000001:${second.commentId}`,
      ]);
    });

    it('with once per person per post ON (the default), the same comment again is ignored once_per_post (D13)', async () => {
      await commentOnce();
      const [run] = await readRunRows(team.organization.id);
      await getOperatorDatabase()
        .update(automation_runs)
        .set({ direct_message_sent_at: new Date() })
        .where(eq(automation_runs.id, run!.id));
      expect((await commentOnce()).result.outcome).toBe('comment_logged');
      expect(await readRunRows(team.organization.id)).toHaveLength(1);
    });
  });
});
