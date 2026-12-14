import { describe, expect, it, vi } from 'vitest';

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  withAppDatabaseContext: vi.fn(async ({ callback }: { callback: () => Promise<unknown> }) =>
    callback(),
  ),
}));

import { NotFoundError, UnprocessableEntityError } from '@/shared/errors/index.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  AiWriterService,
  type AiWriterChannelAccountPort,
} from '@/domains/app/sub-domains/ai-writer/ai-writer.service.js';
import type { AiWriterPort } from '@/domains/app/sub-domains/ai-writer/ai-writer.port.js';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';

const scope = {
  organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa',
} as OrganizationPrincipalDatabaseScope;

function build({
  type = 'TEAM',
  writer = {
    suggest: vi.fn(async () => ['one', 'two', 'three']),
    writeBroadcastMessage: vi.fn(async () => 'Text.'),
  },
  isWriterOff = false,
}: {
  type?: 'TEAM' | 'PERSONAL';
  writer?: AiWriterPort;
  isWriterOff?: boolean;
} = {}) {
  const organizationService = {
    requireOrganizationByPublicId: vi.fn(async () => ({ id: 7, type })),
  } as unknown as OrganizationService;
  const channelAccounts = {
    requireLiveInstagramAccount: vi.fn(async () => ({ id: 3 })),
  } as unknown as AiWriterChannelAccountPort;
  const service = new AiWriterService(organizationService, channelAccounts, () =>
    isWriterOff ? null : writer,
  );
  return { service, writer, channelAccounts };
}

describe('AiWriterService', () => {
  it("answers the writer's suggestions for a team organization", async () => {
    const { service, writer } = build();
    const input = { target: 'keywords', triggerType: 'comment', context: null } as const;
    await expect(service.suggest({ caller: { scope }, input })).resolves.toEqual({
      suggestions: ['one', 'two', 'three'],
    });
    expect(writer.suggest).toHaveBeenCalledWith(input);
  });

  it('answers 404 ai_writer_disabled when the writer is off, before any read', async () => {
    const { service, channelAccounts } = build({ isWriterOff: true });
    const suggest = service.suggest({
      caller: { scope },
      input: { target: 'hello', triggerType: 'comment', context: null },
    });
    await expect(suggest).rejects.toBeInstanceOf(NotFoundError);
    await expect(suggest).rejects.toMatchObject({ reason: 'ai_writer_disabled' });
    await expect(
      service.writeBroadcastMessage({
        caller: { scope },
        input: { channelAccountPublicId: 'cha_x', broadcastName: null, currentText: null },
      }),
    ).rejects.toMatchObject({ reason: 'ai_writer_disabled' });
    expect(channelAccounts.requireLiveInstagramAccount).not.toHaveBeenCalled();
  });

  it('refuses a personal organization with 422', async () => {
    const { service, writer } = build({ type: 'PERSONAL' });
    await expect(
      service.suggest({
        caller: { scope },
        input: { target: 'tags', triggerType: 'comment', context: null },
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
    expect(writer.suggest).not.toHaveBeenCalled();
  });

  it("checks the broadcast's account is the organization's, then gives the writer only the words", async () => {
    const { service, writer, channelAccounts } = build();
    const result = await service.writeBroadcastMessage({
      caller: { scope },
      input: { channelAccountPublicId: 'cha_x', broadcastName: 'Drop', currentText: 'hi' },
    });
    expect(result).toEqual({ text: 'Text.' });
    expect(channelAccounts.requireLiveInstagramAccount).toHaveBeenCalledWith({
      scope,
      organizationId: 7,
      channelAccountPublicId: 'cha_x',
    });
    expect(writer.writeBroadcastMessage).toHaveBeenCalledWith({
      broadcastName: 'Drop',
      currentText: 'hi',
    });
  });

  it('writes nothing when the account is not found', async () => {
    const { service, writer, channelAccounts } = build();
    vi.mocked(channelAccounts.requireLiveInstagramAccount).mockRejectedValueOnce(
      new NotFoundError('Channel account').withReason('channel_account_not_found'),
    );
    await expect(
      service.writeBroadcastMessage({
        caller: { scope },
        input: { channelAccountPublicId: 'cha_x', broadcastName: null, currentText: null },
      }),
    ).rejects.toMatchObject({ reason: 'channel_account_not_found' });
    expect(writer.writeBroadcastMessage).not.toHaveBeenCalled();
  });
});
