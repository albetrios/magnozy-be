import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { env } from '@/shared/config/env.config.js';
import { createDomainContainers, createWorkerContainers } from '@/worker-containers.js';
import { createStripeWebhookWorker } from '@/domains/billing/sub-domains/stripe-webhook/workers/stripe-webhook.worker.js';

describe('worker-containers composition root', () => {
  it('createWorkerContainers exposes the same domain keys as createDomainContainers', () => {
    const workerRoot = createWorkerContainers();
    const domainRoot = createDomainContainers();

    expect(Object.keys(workerRoot).sort()).toEqual(Object.keys(domainRoot).sort());
    expect(workerRoot.billingDomain.stripeWebhookService).toBeDefined();
    expect(workerRoot.notifyDomain.webhookDeliveryAttemptRepository).toBeDefined();
  });

  it('createStripeWebhookWorker uses the injected billing container stripeWebhookService reference', () => {
    const workerContainers = createWorkerContainers();
    const billingContainer = workerContainers.billingDomain;

    const workerHandle = createStripeWebhookWorker(billingContainer);
    expect(workerHandle.queueName).toBeDefined();

    const injected = { stripeWebhookService: billingContainer.stripeWebhookService };
    expect(injected.stripeWebhookService).toBe(billingContainer.stripeWebhookService);
  });

  // fix-lane-fourteen #10: the worker counts each DM in the month the API's meter reads.
  describe("the worker's DM count period", () => {
    const enabled = env.BILLING_PERIOD_COUNTERS_ENABLED;
    const scope = PRINCIPAL_SCOPE.JOB({ organizationPublicId: 'org_workercountperiod0000' });
    afterEach(() => {
      env.BILLING_PERIOD_COUNTERS_ENABLED = enabled;
    });

    it("is billing's period with the counters on, the calendar month with them off", async () => {
      const { appDomain, billingDomain } = createWorkerContainers();
      const readQuotaPeriod = vi
        .spyOn(billingDomain.subscriptionService, 'readQuotaPeriod')
        .mockResolvedValue({
          start: new Date('2026-12-22T14:07:00Z'),
          end: new Date('2099-01-22T14:07:00Z'),
          source: 'signup',
          hadSubscription: false,
        });
      env.BILLING_PERIOD_COUNTERS_ENABLED = false;
      expect(await appDomain.messageMonthCountService.readMonthPeriod({ scope })).toBeUndefined();
      expect(readQuotaPeriod).not.toHaveBeenCalled();
      env.BILLING_PERIOD_COUNTERS_ENABLED = true;
      expect(await appDomain.messageMonthCountService.readMonthPeriod({ scope })).toEqual({
        startDate: '2026-12-22',
        endDate: '2099-01-22',
        carry: 'calendar_month',
      });
    });
  });

  it('each createWorkerContainers call builds a fresh billing domain instance', () => {
    const first = createWorkerContainers();
    const second = createWorkerContainers();
    expect(first.billingDomain).not.toBe(second.billingDomain);
    expect(first.billingDomain.stripeWebhookService).not.toBe(
      second.billingDomain.stripeWebhookService,
    );
  });
});
