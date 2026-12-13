import { beforeEach, describe, expect, it, vi } from 'vitest';

// The unit lane has no Postgres: the context wrapper runs its callback directly.
vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    withAppDatabaseContext: vi.fn(
      async ({ callback }: { scope: unknown; callback: () => Promise<unknown> }) => callback(),
    ),
  };
});

import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import type { TrackedLinkRepository } from '@/domains/app/sub-domains/tracked-link/tracked-link.repository.js';
import {
  classifyTrackedLinkClient,
  TrackedLinkService,
} from '@/domains/app/sub-domains/tracked-link/tracked-link.service.js';

const LINK = {
  id: 7,
  organizationId: 3,
  targetUrl: 'https://shop.example.com/a',
  contactId: 11,
  broadcastId: null as number | null,
};
const OPEN = {
  code: 'k3x9m2p7q4w8',
  isHeadRequest: false,
  userAgent: 'Mozilla/5.0 Instagram',
  ipAddress: '203.0.113.9',
};

/** A repository whose three calls the test sets. */
function repositoryStub() {
  return {
    resolveOrganizationPublicIdForCode: vi.fn(async () => 'org_aaaaaaaaaaaaaaaaaaaaa'),
    findLinkForOpen: vi.fn(async () => LINK),
    recordClick: vi.fn(async () => ({ isCounted: true })),
  };
}

/**
 * The tracked-link open (routes-final § 1, TL1–TL8): a malformed code never reaches the database,
 * the soft limit skips the record but not the redirect (TL7), a failing record still redirects
 * (fail-open, TL8), a failing read is the 503, and the crawler rule (TL6).
 */
describe('TrackedLinkService.openTrackedLink', () => {
  let repository: ReturnType<typeof repositoryStub>;
  let mayRecord: ReturnType<typeof vi.fn<(ipAddress: string) => Promise<boolean>>>;
  let service: TrackedLinkService;

  beforeEach(() => {
    vi.mocked(withAppDatabaseContext).mockClear();
    repository = repositoryStub();
    mayRecord = vi.fn(async () => true);
    service = new TrackedLinkService(repository as unknown as TrackedLinkRepository, {
      mayRecord,
    });
  });

  it('redirects to the stored URL and records a person’s counted open', async () => {
    await expect(service.openTrackedLink(OPEN)).resolves.toEqual({
      targetUrl: LINK.targetUrl,
      recorded: { client: 'person', isCounted: true },
    });
    expect(repository.recordClick).toHaveBeenCalledWith({ link: LINK, client: 'person' });
  });

  it('answers 404 for a malformed code without any database call', async () => {
    await expect(service.openTrackedLink({ ...OPEN, code: 'NOT-A-CODE' })).rejects.toMatchObject({
      statusCode: 404,
      reason: 'tracked_link_not_found',
    });
    expect(repository.resolveOrganizationPublicIdForCode).not.toHaveBeenCalled();
  });

  it('answers 404 for a code no organization holds', async () => {
    repository.resolveOrganizationPublicIdForCode.mockResolvedValueOnce(null as never);
    await expect(service.openTrackedLink(OPEN)).rejects.toMatchObject({ statusCode: 404 });
    expect(repository.findLinkForOpen).not.toHaveBeenCalled();
  });

  it('answers 503 tracked_link_unavailable when the link cannot be read', async () => {
    repository.findLinkForOpen.mockRejectedValueOnce(new Error('connection refused'));
    await expect(service.openTrackedLink(OPEN)).rejects.toMatchObject({
      statusCode: 503,
      reason: 'tracked_link_unavailable',
    });
  });

  it('still redirects over the soft limit, storing nothing (TL7)', async () => {
    mayRecord.mockResolvedValueOnce(false);
    await expect(service.openTrackedLink(OPEN)).resolves.toEqual({
      targetUrl: LINK.targetUrl,
      recorded: null,
    });
    expect(repository.recordClick).not.toHaveBeenCalled();
  });

  it('still redirects when the record fails (fail-open, TL8)', async () => {
    repository.recordClick.mockRejectedValueOnce(new Error('lock timeout'));
    await expect(service.openTrackedLink(OPEN)).resolves.toEqual({
      targetUrl: LINK.targetUrl,
      recorded: null,
    });
  });
});

/**
 * A broadcast link's counted click is her tap (feat-launch-ui-api-gaps routes-final § 11.B-D3, D20):
 * the recipient's stamp is called in the click's unit only for a person's counted click on a
 * broadcast's link — never for an automation's link, a repeat open, or a crawler.
 */
describe('TrackedLinkService.openTrackedLink — the broadcast tap', () => {
  const BROADCAST_LINK = { ...LINK, broadcastId: 77 };

  function serviceWith({ link, isCounted }: { link: typeof LINK; isCounted: boolean }): {
    service: TrackedLinkService;
    recordLinkTap: ReturnType<typeof vi.fn>;
  } {
    const repository = {
      ...repositoryStub(),
      findLinkForOpen: vi.fn(async () => link),
      recordClick: vi.fn(async () => ({ isCounted })),
    };
    const recordLinkTap = vi.fn(async () => undefined);
    const service = new TrackedLinkService(
      repository as unknown as TrackedLinkRepository,
      { mayRecord: vi.fn(async () => true) },
      { recordLinkTap },
    );
    return { service, recordLinkTap };
  }

  it('stamps the recipient on a person’s counted click of a broadcast link', async () => {
    const { service, recordLinkTap } = serviceWith({ link: BROADCAST_LINK, isCounted: true });
    await service.openTrackedLink(OPEN);
    expect(recordLinkTap).toHaveBeenCalledWith({
      organizationId: 3,
      broadcastId: 77,
      contactId: 11,
    });
  });

  it('stamps nothing on a repeat open, a crawler or an automation link', async () => {
    const repeat = serviceWith({ link: BROADCAST_LINK, isCounted: false });
    await repeat.service.openTrackedLink(OPEN);
    const crawler = serviceWith({ link: BROADCAST_LINK, isCounted: false });
    await crawler.service.openTrackedLink({ ...OPEN, isHeadRequest: true });
    const automation = serviceWith({ link: LINK, isCounted: true });
    await automation.service.openTrackedLink(OPEN);
    for (const { recordLinkTap } of [repeat, crawler, automation]) {
      expect(recordLinkTap).not.toHaveBeenCalled();
    }
  });

  it('still redirects when the stamp fails (fail-open, TL8)', async () => {
    const { service, recordLinkTap } = serviceWith({ link: BROADCAST_LINK, isCounted: true });
    recordLinkTap.mockRejectedValueOnce(new Error('lock timeout'));
    await expect(service.openTrackedLink(OPEN)).resolves.toEqual({
      targetUrl: LINK.targetUrl,
      recorded: null,
    });
  });
});

describe('classifyTrackedLinkClient', () => {
  it('reads HEAD and the preview agents as crawler, anything else as person (TL6)', () => {
    expect(classifyTrackedLinkClient({ isHeadRequest: true, userAgent: 'Mozilla' })).toBe(
      'crawler',
    );
    for (const agent of [
      'facebookexternalhit/1.1',
      'WhatsApp/2.23',
      'Mozilla (compatible; Googlebot/2.1)',
    ]) {
      expect(classifyTrackedLinkClient({ isHeadRequest: false, userAgent: agent }), agent).toBe(
        'crawler',
      );
    }
    expect(classifyTrackedLinkClient({ isHeadRequest: false, userAgent: undefined })).toBe(
      'person',
    );
    expect(
      classifyTrackedLinkClient({ isHeadRequest: false, userAgent: 'Mozilla/5.0 Instagram' }),
    ).toBe('person');
  });
});
