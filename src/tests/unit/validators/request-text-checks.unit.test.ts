import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  createOrganizationDto,
  listOrganizationChooserQueryDto,
  updateOrganizationDto,
} from '@/domains/tenancy/sub-domains/organization/organization.dto.js';
import { updateOrganizationSettingsDto } from '@/domains/tenancy/sub-domains/organization/organization-settings/organization-settings.dto.js';
import {
  createOrganizationApiKeyDto,
  updateOrganizationApiKeyDto,
} from '@/domains/tenancy/sub-domains/organization/organization-api-key/organization-api-key.dto.js';
import { updateAutomationDto } from '@/domains/app/sub-domains/automation/automation.dto.js';
import { UpdateMeDto } from '@/domains/user/user.dto.js';
import { UpdateUserSettingsDto } from '@/domains/user/sub-domains/user-settings/user-settings.dto.js';
import { CreateUserBugReportDto } from '@/domains/user/sub-domains/user-bug-report/user-bug-report.dto.js';
import {
  webauthnAuthenticateVerifyDto,
  webauthnCredentialRenameDto,
} from '@/domains/auth/sub-domains/auth-webauthn/webauthn.dto.js';
import { UpdateInstagramAccountSettingsDto } from '@/domains/app/sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.dto.js';
import {
  createSavedReplyBodyDto,
  listSavedRepliesQueryDto,
} from '@/domains/app/sub-domains/saved-reply/saved-reply.dto.js';
import {
  listContactsQueryDto,
  updateContactBodyDto,
} from '@/domains/app/sub-domains/contact/contact.dto.js';
import { createContactTagBodyDto } from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.dto.js';
import { listInstagramConversationsQueryDto } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.dto.js';
import { sendInstagramTeamReplyBodyDto } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.dto.js';
import { addInstagramConversationNoteBodyDto } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-note/instagram-conversation-note.dto.js';
import { replyToInstagramCommentBodyDto } from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.dto.js';
import { createBroadcastBodyDto } from '@/domains/app/sub-domains/broadcast/broadcast.dto.js';
import { createSegmentBodyDto } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.dto.js';

const NUL = '\u0000';
const THREE_ZERO_WIDTH_SPACES = '\u200b\u200b\u200b';
const ACCOUNT_ID = 'cha_k7x9m2pqr4w8n1v3a1b2c';
const PROPERTY_ID = 'cprop_k7x9m2pqr4w8n1v3a1b2c';
const CHALLENGE_TOKEN = 'c'.repeat(64);

/** One request text from the edge-case run: the schema, a body carrying the bad text, its field. */
interface RequestTextCase {
  name: string;
  schema: z.ZodType;
  data: unknown;
  field: string;
}

/** A passkey sign-in body whose credential `id` is `id`. */
function passkeySignIn(id: string) {
  return {
    challenge_token: CHALLENGE_TOKEN,
    response: {
      id,
      rawId: 'cmF3',
      response: { clientDataJSON: 'Y2xpZW50', authenticatorData: 'YXV0aA', signature: 'c2ln' },
      type: 'public-key',
    },
  };
}

/** A segment tree of one `property` condition whose `value` is `value`. */
function propertyTree(value: string) {
  return {
    op: 'and',
    items: [{ field: 'property', property_id: PROPERTY_ID, operator: 'is', value }],
  };
}

/**
 * Every request text the edge-case run broke with a NUL (U+0000) — a `500` "Something went wrong"
 * once Postgres refused it — is now refused by its schema: the shared `storableString()` /
 * `trimmedString()` / `trimmedStringMinMax()`, named on the field (bugs #6, #13, #17, #33, #35).
 */
const NUL_CASES: RequestTextCase[] = [
  // #6 — teams, API keys, team security settings
  {
    name: 'team create name',
    schema: createOrganizationDto,
    data: { name: `Acme${NUL}` },
    field: 'name',
  },
  {
    name: 'team rename',
    schema: updateOrganizationDto,
    data: { name: `Acme${NUL}` },
    field: 'name',
  },
  {
    name: 'team chooser search',
    schema: listOrganizationChooserQueryDto,
    data: { q: `Ac${NUL}me` },
    field: 'q',
  },
  {
    name: 'API key name',
    schema: createOrganizationApiKeyDto,
    data: { name: `Deploy${NUL}` },
    field: 'name',
  },
  {
    name: 'API key rename',
    schema: updateOrganizationApiKeyDto,
    data: { name: `Deploy${NUL}` },
    field: 'name',
  },
  {
    name: 'security setting value',
    schema: updateOrganizationSettingsDto,
    data: { security_policy: { session_note: `strict${NUL}` } },
    field: 'security_policy',
  },
  {
    name: 'security setting key',
    schema: updateOrganizationSettingsDto,
    data: { security_policy: { [`session${NUL}`]: true } },
    field: 'security_policy',
  },
  // #13 — automations
  {
    name: 'automation name',
    schema: updateAutomationDto,
    data: { name: `Promo${NUL}` },
    field: 'name',
  },
  {
    name: 'automation keyword',
    schema: updateAutomationDto,
    data: { keywords: [`price${NUL}`] },
    field: 'keywords',
  },
  {
    name: 'automation step message',
    schema: updateAutomationDto,
    data: { steps: { messages: [{ kind: 'text', wait_minutes: 0, text: `Hi${NUL}` }] } },
    field: 'steps',
  },
  {
    name: 'automation step link',
    schema: updateAutomationDto,
    data: {
      steps: {
        messages: [
          {
            kind: 'text',
            wait_minutes: 0,
            text: 'Hi',
            buttons: [{ title: 'Shop', url: `https://shop.example${NUL}` }],
          },
        ],
      },
    },
    field: 'steps',
  },
  // #17 — profile, settings, bug report, passkeys
  {
    name: 'first name',
    schema: UpdateMeDto,
    data: { first_name: `Ana${NUL}` },
    field: 'first_name',
  },
  { name: 'last name', schema: UpdateMeDto, data: { last_name: `Lee${NUL}` }, field: 'last_name' },
  {
    name: 'job title',
    schema: UpdateMeDto,
    data: { job_title: `Owner${NUL}` },
    field: 'job_title',
  },
  {
    name: 'language',
    schema: UpdateUserSettingsDto,
    data: { language: `en${NUL}` },
    field: 'language',
  },
  {
    name: 'bug report',
    schema: CreateUserBugReportDto,
    data: { description: `Broken${NUL}`, input_method: 'typed' },
    field: 'description',
  },
  {
    name: 'passkey name',
    schema: webauthnCredentialRenameDto,
    data: { name: `Laptop${NUL}` },
    field: 'name',
  },
  {
    name: 'signed-out passkey sign-in',
    schema: webauthnAuthenticateVerifyDto,
    data: passkeySignIn(`Y3JlZA${NUL}`),
    field: 'response',
  },
  // #33 — Instagram stop words
  {
    name: 'stop word',
    schema: UpdateInstagramAccountSettingsDto,
    data: { extra_stop_words: [`stop${NUL}`] },
    field: 'extra_stop_words',
  },
  // #35 — saved replies, notes, tags, replies, broadcasts, segments, properties, searches
  {
    name: 'saved reply title',
    schema: createSavedReplyBodyDto,
    data: { title: `Hours${NUL}`, text: 'We open at nine.' },
    field: 'title',
  },
  {
    name: 'saved reply text',
    schema: createSavedReplyBodyDto,
    data: { title: 'Hours', text: `We open${NUL}` },
    field: 'text',
  },
  {
    name: 'saved reply search',
    schema: listSavedRepliesQueryDto,
    data: { q: `Ho${NUL}` },
    field: 'q',
  },
  {
    name: 'contact note',
    schema: updateContactBodyDto,
    data: { note: `VIP${NUL}` },
    field: 'note',
  },
  {
    name: 'contact tag add',
    schema: updateContactBodyDto,
    data: { add_tags: [`vip${NUL}`] },
    field: 'add_tags',
  },
  {
    name: 'contact property value',
    schema: updateContactBodyDto,
    data: { properties: { plan: `gold${NUL}` } },
    field: 'properties',
  },
  {
    name: 'contact property key',
    schema: updateContactBodyDto,
    data: { properties: { [`plan${NUL}`]: 'gold' } },
    field: 'properties',
  },
  {
    name: 'contact search',
    schema: listContactsQueryDto,
    data: { channel_account_id: ACCOUNT_ID, q: `ana${NUL}` },
    field: 'q',
  },
  {
    name: 'contact tag filter',
    schema: listContactsQueryDto,
    data: { channel_account_id: ACCOUNT_ID, tags: `vip${NUL}` },
    field: 'tags',
  },
  {
    name: 'contact conditions text',
    schema: listContactsQueryDto,
    data: { channel_account_id: ACCOUNT_ID, conditions: `{}${NUL}` },
    field: 'conditions',
  },
  {
    name: 'tag create',
    schema: createContactTagBodyDto,
    data: { channel_account_id: ACCOUNT_ID, name: `vip${NUL}`, color: 'gray' },
    field: 'name',
  },
  {
    name: 'inbox search',
    schema: listInstagramConversationsQueryDto,
    data: { q: `ana${NUL}` },
    field: 'q',
  },
  {
    name: 'inbox tag filter',
    schema: listInstagramConversationsQueryDto,
    data: { tag: `vip${NUL}` },
    field: 'tag',
  },
  {
    name: 'inbox reply',
    schema: sendInstagramTeamReplyBodyDto,
    data: { text: `Hello${NUL}` },
    field: 'text',
  },
  {
    name: 'inbox note',
    schema: addInstagramConversationNoteBodyDto,
    data: { text: `Call back${NUL}` },
    field: 'text',
  },
  {
    name: 'comment reply',
    schema: replyToInstagramCommentBodyDto,
    data: { text: `Thanks${NUL}` },
    field: 'text',
  },
  {
    name: 'broadcast name',
    schema: createBroadcastBodyDto,
    data: { channel_account_id: ACCOUNT_ID, name: `Spring${NUL}` },
    field: 'name',
  },
  {
    name: 'segment name',
    schema: createSegmentBodyDto,
    data: { channel_account_id: ACCOUNT_ID, name: `VIPs${NUL}`, conditions: propertyTree('gold') },
    field: 'name',
  },
  {
    name: 'segment property condition',
    schema: createSegmentBodyDto,
    data: { channel_account_id: ACCOUNT_ID, name: 'VIPs', conditions: propertyTree(`gold${NUL}`) },
    field: 'conditions',
  },
];

/** The top-level fields of the issues `schema` raises on `data`, or `null` when it accepts. */
function refusedFieldsOf({ schema, data }: { schema: z.ZodType; data: unknown }): string[] | null {
  const result = schema.safeParse(data);
  return result.success ? null : result.error.issues.map((issue) => String(issue.path[0]));
}

describe('request text checks (fix lane: NUL and invisible-only text)', () => {
  it.each(NUL_CASES)('refuses a NUL in the $name on its field', ({ schema, data, field }) => {
    expect(refusedFieldsOf({ schema, data })).toContain(field);
  });

  it('names the NUL message key for a plain text field', () => {
    const result = createOrganizationDto.safeParse({ name: `Acme${NUL}` });
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ['name'], message: 'errors:validation.nulCharacter' }),
    ]);
  });

  it.each([
    {
      name: 'team create name',
      schema: createOrganizationDto,
      data: { name: THREE_ZERO_WIDTH_SPACES },
      field: 'name',
    },
    {
      name: 'team rename',
      schema: updateOrganizationDto,
      data: { name: THREE_ZERO_WIDTH_SPACES },
      field: 'name',
    },
    {
      name: 'tag create',
      schema: createContactTagBodyDto,
      data: { channel_account_id: ACCOUNT_ID, name: THREE_ZERO_WIDTH_SPACES, color: 'gray' },
      field: 'name',
    },
    {
      name: 'saved reply text',
      schema: createSavedReplyBodyDto,
      data: { title: 'Hours', text: THREE_ZERO_WIDTH_SPACES },
      field: 'text',
    },
    {
      name: 'contact note',
      schema: updateContactBodyDto,
      data: { note: THREE_ZERO_WIDTH_SPACES },
      field: 'note',
    },
  ])('refuses the $name made only of invisible characters (bug #7)', ({ schema, data, field }) => {
    expect(refusedFieldsOf({ schema, data })).toContain(field);
  });

  it('still takes real text with an emoji joined by a zero-width joiner', () => {
    const name = 'Dev team 👩\u200d💻';
    expect(createOrganizationDto.parse({ name: `  ${name} ` })).toEqual({ name });
  });
});
