import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { ValidationError } from '@/shared/errors/index.js';
import { CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT } from '@/domains/app/sub-domains/contact/contact-property/contact-property.constants.js';
import type {
  ContactPropertyReadRow,
  ContactPropertyRepository,
  ContactPropertyRow,
  ContactPropertyValueReadRow,
} from '@/domains/app/sub-domains/contact/contact-property/contact-property.repository.js';
import { ContactPropertyService } from '@/domains/app/sub-domains/contact/contact-property/contact-property.service.js';
import type {
  ContactPropertyCaller,
  ContactPropertyUsage,
} from '@/domains/app/sub-domains/contact/contact-property/contact-property.types.js';

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    // The unit lane has no Postgres: the unit of work runs the callback directly.
    withAppDatabaseContext: vi.fn(
      async ({ callback }: { callback: (databaseHandle: unknown) => Promise<unknown> }) =>
        callback({}),
    ),
  };
});

const ORGANIZATION_PUBLIC_ID = 'org_aaaaaaaaaaaaaaaaaaaaa';
const USER_PUBLIC_ID = 'usr_aaaaaaaaaaaaaaaaaaaaa';
const CHANNEL_ACCOUNT_PUBLIC_ID = 'cha_aaaaaaaaaaaaaaaaaaaaa';
const CONTACT_PROPERTY_PUBLIC_ID = 'cprop_aaaaaaaaaaaaaaaaaaaaa';
const ORGANIZATION_ID = 7;
const CHANNEL_ACCOUNT_ID = 11;
const CONTACT_PROPERTY_ID = 41;
const USER_ID = 5;
const CONTACT_ID = 9;

const GOLD = { value: 'gold', label: 'Gold' };
const SILVER = { value: 'silver', label: 'Silver' };
const BRONZE = { value: 'bronze', label: 'Bronze' };

/** One `app.contact_properties` row as the repository writes it back. */
function storedRow(overrides: Partial<ContactPropertyRow> = {}): ContactPropertyRow {
  return {
    id: CONTACT_PROPERTY_ID,
    public_id: CONTACT_PROPERTY_PUBLIC_ID,
    organization_id: ORGANIZATION_ID,
    channel_account_id: CHANNEL_ACCOUNT_ID,
    property_key: 'tier',
    label: 'Tier',
    property_type: 'one_of',
    options: [GOLD, SILVER, BRONZE],
    created_by_user_id: USER_ID,
    updated_by_user_id: USER_ID,
    created_at: new Date('2026-12-01T00:00:00.000Z'),
    updated_at: new Date('2026-12-10T09:00:00.000Z'),
    ...overrides,
  };
}

/** One property row as the repository reads it — with its account's public id. */
function propertyRow(overrides: Partial<ContactPropertyRow> = {}): ContactPropertyReadRow {
  return { ...storedRow(overrides), channel_account_public_id: CHANNEL_ACCOUNT_PUBLIC_ID };
}

/** One stored value of {@link CONTACT_ID}, every value column empty unless overridden. */
function valueRow(overrides: Partial<ContactPropertyValueReadRow>): ContactPropertyValueReadRow {
  return {
    contact_id: CONTACT_ID,
    contact_property_id: CONTACT_PROPERTY_ID,
    property_key: 'tier',
    property_type: 'one_of',
    value_text: null,
    value_number: null,
    is_yes: null,
    value_date: null,
    value_option: null,
    ...overrides,
  };
}

/** A repository whose calls the test sets: a team organization's account with one `one_of` property. */
function repositoryStub() {
  return {
    findChannelAccountId: vi.fn(async (): Promise<number | null> => CHANNEL_ACCOUNT_ID),
    listForAccount: vi.fn(async (): Promise<ContactPropertyReadRow[]> => [propertyRow()]),
    findByPublicId: vi.fn(async (): Promise<ContactPropertyReadRow | null> => propertyRow()),
    lockAccountAdds: vi.fn(async () => undefined),
    countForAccount: vi.fn(async () => 3),
    isKeyTaken: vi.fn(async () => false),
    isLabelTaken: vi.fn(async () => false),
    insert: vi.fn(async (): Promise<ContactPropertyRow> => storedRow()),
    update: vi.fn(async (): Promise<ContactPropertyRow | null> => storedRow()),
    delete: vi.fn(async () => true),
    deleteValuesOfOptions: vi.fn(async () => undefined),
    lockByKeys: vi.fn(async (): Promise<ContactPropertyRow[]> => [storedRow()]),
    listValuesForContacts: vi.fn(async (): Promise<ContactPropertyValueReadRow[]> => []),
    upsertValues: vi.fn(async () => undefined),
    deleteValues: vi.fn(async () => undefined),
  };
}

/**
 * The contact property service (feat-audience routes-final § 1.B, RC-1 … RC-5, CP1–CP11, CT16)
 * with the repository, the organization reads and the usage reader mocked: team organizations only
 * (`404` on a read, `422` on a write), the account read back inside the organization, the add cap
 * and the key and label rules (a lost race answers the same `409`), the stale-save check, an
 * option removal or a delete refused while a saved tree names it, and a contact's values checked
 * against their definitions and written only when they change.
 */
describe('ContactPropertyService', () => {
  let repository: ReturnType<typeof repositoryStub>;
  let organizationService: {
    requireOrganizationByPublicId: ReturnType<typeof vi.fn>;
    resolveUserInternalIdByPublicId: ReturnType<typeof vi.fn>;
    resolveUserPublicIdByInternalId: ReturnType<typeof vi.fn>;
  };
  let findPropertyUsage: ReturnType<
    typeof vi.fn<(input: unknown) => Promise<ContactPropertyUsage>>
  >;
  let service: ContactPropertyService;
  const scope = {
    organizationPublicId: ORGANIZATION_PUBLIC_ID,
  } as OrganizationPrincipalDatabaseScope;
  const caller: ContactPropertyCaller = { scope, userPublicId: USER_PUBLIC_ID };

  beforeEach(() => {
    repository = repositoryStub();
    organizationService = {
      requireOrganizationByPublicId: vi.fn(async () => ({ id: ORGANIZATION_ID, type: 'TEAM' })),
      resolveUserInternalIdByPublicId: vi.fn(async () => USER_ID),
      resolveUserPublicIdByInternalId: vi.fn(async () => USER_PUBLIC_ID),
    };
    findPropertyUsage = vi.fn(async () => ({ isNamed: false, namedOptionValues: [] }));
    service = new ContactPropertyService(
      repository as unknown as ContactPropertyRepository,
      organizationService as unknown as OrganizationService,
      { usageReader: { findPropertyUsage } },
    );
  });

  describe('reads', () => {
    it("lists the account's properties as Contact property objects, never the internal ids", async () => {
      await expect(
        service.listContactProperties({
          scope,
          channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID,
        }),
      ).resolves.toEqual([
        {
          id: CONTACT_PROPERTY_PUBLIC_ID,
          channel_account_id: CHANNEL_ACCOUNT_PUBLIC_ID,
          key: 'tier',
          label: 'Tier',
          type: 'one_of',
          options: [GOLD, SILVER, BRONZE],
          created_at: '2026-12-01T00:00:00.000Z',
          updated_at: '2026-12-10T09:00:00.000Z',
        },
      ]);
      expect(repository.findChannelAccountId).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID,
      });
      expect(repository.listForAccount).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        channelAccountId: CHANNEL_ACCOUNT_ID,
      });
    });

    it('answers 404 channel_account_not_found for an account outside the organization, before listing', async () => {
      repository.findChannelAccountId.mockResolvedValueOnce(null);
      await expect(
        service.listContactProperties({
          scope,
          channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID,
        }),
      ).rejects.toMatchObject({ statusCode: 404, reason: 'channel_account_not_found' });
      expect(repository.listForAccount).not.toHaveBeenCalled();
    });

    it('answers 404 for a property the organization does not hold, and 404 team_organization_required on a personal organization before any read', async () => {
      repository.findByPublicId.mockResolvedValueOnce(null);
      await expect(
        service.getContactProperty({
          scope,
          contactPropertyPublicId: CONTACT_PROPERTY_PUBLIC_ID,
        }),
      ).rejects.toMatchObject({ statusCode: 404, reason: 'contact_property_not_found' });

      repository.findByPublicId.mockClear();
      organizationService.requireOrganizationByPublicId.mockResolvedValueOnce({
        id: ORGANIZATION_ID,
        type: 'PERSONAL',
      });
      await expect(
        service.getContactProperty({
          scope,
          contactPropertyPublicId: CONTACT_PROPERTY_PUBLIC_ID,
        }),
      ).rejects.toMatchObject({ statusCode: 404, reason: 'team_organization_required' });
      expect(repository.findByPublicId).not.toHaveBeenCalled();
    });
  });

  describe('createContactProperty', () => {
    const input = {
      channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID,
      key: 'tier',
      label: 'Tier',
      type: 'one_of' as const,
      options: [GOLD, SILVER, BRONZE],
    };

    it("takes the account's add lock, checks the cap, the key and the label, then inserts with the creator", async () => {
      const created = await service.createContactProperty({ caller, input });

      expect(repository.lockAccountAdds).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        channelAccountId: CHANNEL_ACCOUNT_ID,
      });
      expect(repository.lockAccountAdds.mock.invocationCallOrder[0]).toBeLessThan(
        repository.countForAccount.mock.invocationCallOrder[0] ?? 0,
      );
      expect(repository.insert).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        channelAccountId: CHANNEL_ACCOUNT_ID,
        key: 'tier',
        label: 'Tier',
        propertyType: 'one_of',
        options: [GOLD, SILVER, BRONZE],
        createdByUserId: USER_ID,
      });
      expect(created).toMatchObject({
        id: CONTACT_PROPERTY_PUBLIC_ID,
        channel_account_id: CHANNEL_ACCOUNT_PUBLIC_ID,
        key: 'tier',
        type: 'one_of',
      });
    });

    it.each([
      [
        'the account is at the cap (CP1)',
        'resource_limit_reached',
        (stub: ReturnType<typeof repositoryStub>) =>
          stub.countForAccount.mockResolvedValueOnce(CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT),
      ],
      [
        'the key is taken (CP2)',
        'contact_property_key_taken',
        (stub: ReturnType<typeof repositoryStub>) => stub.isKeyTaken.mockResolvedValueOnce(true),
      ],
      [
        'the label is taken in any case (CP3)',
        'contact_property_label_taken',
        (stub: ReturnType<typeof repositoryStub>) => stub.isLabelTaken.mockResolvedValueOnce(true),
      ],
    ])('answers 409 when %s, and inserts nothing', async (_case, reason, arrange) => {
      arrange(repository);
      await expect(service.createContactProperty({ caller, input })).rejects.toMatchObject({
        statusCode: 409,
        reason,
      });
      expect(repository.insert).not.toHaveBeenCalled();
    });

    it("reads a lost race on the label's unique index as 409 contact_property_label_taken", async () => {
      repository.insert.mockRejectedValueOnce(
        Object.assign(new Error('duplicate key value'), {
          constraint: 'idx_contact_properties_account_label_lower',
        }),
      );
      await expect(service.createContactProperty({ caller, input })).rejects.toMatchObject({
        statusCode: 409,
        reason: 'contact_property_label_taken',
      });
    });

    it('answers 422 on a personal organization before reading the account', async () => {
      organizationService.requireOrganizationByPublicId.mockResolvedValueOnce({
        id: ORGANIZATION_ID,
        type: 'PERSONAL',
      });
      await expect(service.createContactProperty({ caller, input })).rejects.toMatchObject({
        statusCode: 422,
      });
      expect(repository.findChannelAccountId).not.toHaveBeenCalled();
      expect(repository.insert).not.toHaveBeenCalled();
    });
  });

  describe('updateContactProperty', () => {
    it('answers 409 record_changed, naming who changed it, when the version read is older than the row (CP11)', async () => {
      await expect(
        service.updateContactProperty({
          caller,
          contactPropertyPublicId: CONTACT_PROPERTY_PUBLIC_ID,
          input: {
            label: 'Loyalty tier',
            options: undefined,
            expectedUpdatedAt: '2026-12-09T09:00:00.000Z',
          },
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        reason: 'record_changed',
        messageParams: { updated_at: '2026-12-10T09:00:00.000Z', updated_by: USER_PUBLIC_ID },
      });
      expect(repository.findByPublicId).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        contactPropertyPublicId: CONTACT_PROPERTY_PUBLIC_ID,
        lock: true,
      });
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('refuses options on a property that is not one_of with 400 at options', async () => {
      repository.findByPublicId.mockResolvedValueOnce(
        propertyRow({ property_type: 'number', options: null }),
      );
      const refusal = service.updateContactProperty({
        caller,
        contactPropertyPublicId: CONTACT_PROPERTY_PUBLIC_ID,
        input: { label: undefined, options: [GOLD], expectedUpdatedAt: undefined },
      });
      await expect(refusal).rejects.toBeInstanceOf(ValidationError);
      await expect(refusal).rejects.toMatchObject({ errors: [{ field: 'options' }] });
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('relabels and adds an option without reading usage, checking the label against the other properties only', async () => {
      const options = [GOLD, SILVER, BRONZE, { value: 'platinum', label: 'Platinum' }];
      repository.update.mockResolvedValueOnce(storedRow({ label: 'Loyalty tier', options }));

      const changed = await service.updateContactProperty({
        caller,
        contactPropertyPublicId: CONTACT_PROPERTY_PUBLIC_ID,
        input: { label: 'Loyalty tier', options, expectedUpdatedAt: undefined },
      });

      expect(repository.isLabelTaken).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        channelAccountId: CHANNEL_ACCOUNT_ID,
        label: 'Loyalty tier',
        exceptContactPropertyId: CONTACT_PROPERTY_ID,
      });
      expect(findPropertyUsage).not.toHaveBeenCalled();
      expect(repository.deleteValuesOfOptions).not.toHaveBeenCalled();
      expect(repository.update).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        contactPropertyId: CONTACT_PROPERTY_ID,
        values: { label: 'Loyalty tier', options },
        updatedByUserId: USER_ID,
      });
      expect(changed).toMatchObject({
        label: 'Loyalty tier',
        options,
        channel_account_id: CHANNEL_ACCOUNT_PUBLIC_ID,
      });
    });

    it('answers 409 contact_property_in_use when a saved tree names a removed option, and changes nothing (CP9)', async () => {
      findPropertyUsage.mockResolvedValueOnce({ isNamed: true, namedOptionValues: ['bronze'] });
      await expect(
        service.updateContactProperty({
          caller,
          contactPropertyPublicId: CONTACT_PROPERTY_PUBLIC_ID,
          input: { label: undefined, options: [GOLD, SILVER], expectedUpdatedAt: undefined },
        }),
      ).rejects.toMatchObject({ statusCode: 409, reason: 'contact_property_in_use' });
      expect(findPropertyUsage).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        channelAccountId: CHANNEL_ACCOUNT_ID,
        contactPropertyPublicId: CONTACT_PROPERTY_PUBLIC_ID,
      });
      expect(repository.deleteValuesOfOptions).not.toHaveBeenCalled();
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("deletes a removed option's values in the same unit when no saved tree names it, then writes the new list", async () => {
      findPropertyUsage.mockResolvedValueOnce({ isNamed: true, namedOptionValues: ['gold'] });
      await service.updateContactProperty({
        caller,
        contactPropertyPublicId: CONTACT_PROPERTY_PUBLIC_ID,
        input: { label: undefined, options: [GOLD, SILVER], expectedUpdatedAt: undefined },
      });
      expect(repository.deleteValuesOfOptions).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        contactPropertyId: CONTACT_PROPERTY_ID,
        optionValues: ['bronze'],
      });
      expect(repository.update).toHaveBeenCalledWith(
        expect.objectContaining({ values: { options: [GOLD, SILVER] } }),
      );
    });
  });

  describe('deleteContactProperty', () => {
    it('answers 409 contact_property_in_use while a saved segment or a live broadcast names it (CP8)', async () => {
      findPropertyUsage.mockResolvedValueOnce({ isNamed: true, namedOptionValues: [] });
      await expect(
        service.deleteContactProperty({
          caller,
          contactPropertyPublicId: CONTACT_PROPERTY_PUBLIC_ID,
        }),
      ).rejects.toMatchObject({ statusCode: 409, reason: 'contact_property_in_use' });
      expect(repository.delete).not.toHaveBeenCalled();
    });

    it('deletes an unused property it holds locked, and answers 404 for one it does not hold', async () => {
      await service.deleteContactProperty({
        caller,
        contactPropertyPublicId: CONTACT_PROPERTY_PUBLIC_ID,
      });
      expect(repository.delete).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        contactPropertyId: CONTACT_PROPERTY_ID,
      });

      repository.findByPublicId.mockResolvedValueOnce(null);
      await expect(
        service.deleteContactProperty({
          caller,
          contactPropertyPublicId: CONTACT_PROPERTY_PUBLIC_ID,
        }),
      ).rejects.toMatchObject({ statusCode: 404, reason: 'contact_property_not_found' });
      expect(repository.delete).toHaveBeenCalledTimes(1);
    });
  });

  describe('setContactValues', () => {
    const write = {
      organizationId: ORGANIZATION_ID,
      channelAccountId: CHANNEL_ACCOUNT_ID,
      contactId: CONTACT_ID,
      updatedByUserId: USER_ID,
    };

    it('answers 422 contact_property_not_found at body.properties.<key> for a key the account does not define', async () => {
      repository.lockByKeys.mockResolvedValueOnce([]);
      await expect(
        service.setContactValues({ ...write, values: { favourite_colour: 'red' } }),
      ).rejects.toMatchObject({
        statusCode: 422,
        reason: 'contact_property_not_found',
        errorItems: [
          {
            field: 'body.properties.favourite_colour',
            reason: 'contact_property_not_found',
          },
        ],
      });
      expect(repository.upsertValues).not.toHaveBeenCalled();
    });

    it('answers 422 contact_property_value_invalid listing every value that does not fit (CP6)', async () => {
      repository.lockByKeys.mockResolvedValueOnce([
        storedRow(),
        storedRow({ id: 42, property_key: 'shoe_size', property_type: 'number', options: null }),
      ]);
      await expect(
        service.setContactValues({ ...write, values: { tier: 'platinum', shoe_size: 'big' } }),
      ).rejects.toMatchObject({
        statusCode: 422,
        reason: 'contact_property_value_invalid',
        errorItems: [
          { field: 'body.properties.tier', reason: 'contact_property_value_invalid' },
          { field: 'body.properties.shoe_size', reason: 'contact_property_value_invalid' },
        ],
      });
      expect(repository.upsertValues).not.toHaveBeenCalled();
      expect(repository.deleteValues).not.toHaveBeenCalled();
    });

    it('writes only the values that differ from the stored ones and clears only the ones she holds', async () => {
      repository.lockByKeys.mockResolvedValueOnce([
        storedRow(),
        storedRow({ id: 42, property_key: 'shoe_size', property_type: 'number', options: null }),
        storedRow({ id: 43, property_key: 'note', property_type: 'text', options: null }),
        storedRow({ id: 44, property_key: 'birthday', property_type: 'date', options: null }),
      ]);
      repository.listValuesForContacts.mockResolvedValueOnce([
        valueRow({ value_option: 'silver' }),
        valueRow({
          contact_property_id: 42,
          property_key: 'shoe_size',
          property_type: 'number',
          value_number: '42.0000',
        }),
        valueRow({
          contact_property_id: 43,
          property_key: 'note',
          property_type: 'text',
          value_text: 'met at the fair',
        }),
      ]);

      const result = await service.setContactValues({
        ...write,
        values: { tier: 'gold', shoe_size: 42, note: null, birthday: null },
      });

      expect(repository.upsertValues).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        contactId: CONTACT_ID,
        values: [
          {
            key: 'tier',
            contactPropertyId: CONTACT_PROPERTY_ID,
            propertyType: 'one_of',
            value: 'gold',
          },
        ],
        updatedByUserId: USER_ID,
      });
      expect(repository.deleteValues).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        contactId: CONTACT_ID,
        contactPropertyIds: [43],
      });
      expect(result).toEqual({ changedKeys: ['tier', 'note'] });
    });
  });
});
