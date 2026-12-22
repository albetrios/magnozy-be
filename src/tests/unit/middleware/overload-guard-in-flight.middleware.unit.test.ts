import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import errorHandlerMiddleware from '@/shared/middlewares/core/error-handler.middleware.js';
import overloadGuardMiddleware from '@/shared/middlewares/core/overload-guard.middleware.js';
import type { EventLoopStallMonitor } from '@/shared/utils/infrastructure/event-loop-stall-monitor.js';

vi.mock('@/infrastructure/observability/sentry/sentry.js', () => ({
  captureException: vi.fn(),
}));

// The harness turns the stall log off (src/tests/setup.ts); this suite drives it on, with the shed
// thresholds far away so no request here is shed.
vi.mock('@/shared/config/env.config.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/shared/config/env.config.js')>();
  return {
    ...original,
    env: {
      ...original.env,
      OVERLOAD_MAX_EVENT_LOOP_DELAY_MS: 60_000,
      OVERLOAD_DB_POOL_SHED_RATIO: 0,
      OVERLOAD_DB_ACQUIRE_WAIT_SHED_MS: 0,
      EVENT_LOOP_STALL_LOG_MS: 200,
    },
  };
});

const createdMonitors = vi.hoisted(() => [] as EventLoopStallMonitor[]);

vi.mock('@/shared/utils/infrastructure/event-loop-stall-monitor.js', async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import('@/shared/utils/infrastructure/event-loop-stall-monitor.js')
    >();
  return {
    ...original,
    createEventLoopStallMonitor: (
      options: Parameters<typeof original.createEventLoopStallMonitor>[0],
    ) => {
      const monitor = original.createEventLoopStallMonitor(options);
      createdMonitors.push(monitor);
      return monitor;
    },
  };
});

/** Builds an app with the guard and returns it with the stall monitor the guard created. */
async function buildApplication() {
  const application = Fastify();
  application.decorateRequest(
    't',
    ((key: string) => key) as unknown as NonNullable<
      Parameters<typeof application.decorateRequest>[1]
    >,
  );
  await application.register(errorHandlerMiddleware);
  await application.register(overloadGuardMiddleware);
  const monitor = createdMonitors.at(-1);
  if (monitor === undefined) throw new Error('the guard created no stall monitor');
  return { application, monitor };
}

describe('overload-guard.middleware in-flight tracking', () => {
  afterEach(() => {
    createdMonitors.length = 0;
  });

  it('tracks a request while it runs and forgets it on response', async () => {
    const { application, monitor } = await buildApplication();
    let countDuringHandler = -1;
    application.get('/x/:item_id', async () => {
      countDuringHandler = monitor.inFlightRequestCount();
      return { ok: true };
    });
    try {
      const response = await application.inject({ method: 'GET', url: '/x/abc?secret=1' });
      expect(response.statusCode).toBe(200);
      expect(countDuringHandler).toBe(1);
      expect(monitor.inFlightRequestCount()).toBe(0);
    } finally {
      await application.close();
    }
  });

  it('forgets a request whose handler threw', async () => {
    const { application, monitor } = await buildApplication();
    application.get('/boom', async () => {
      throw new Error('handler failed');
    });
    try {
      const response = await application.inject({ method: 'GET', url: '/boom' });
      expect(response.statusCode).toBe(500);
      expect(monitor.inFlightRequestCount()).toBe(0);
    } finally {
      await application.close();
    }
  });

  it('never tracks the health and metrics paths', async () => {
    const { application, monitor } = await buildApplication();
    let countDuringHandler = -1;
    application.get('/livez', async () => {
      countDuringHandler = monitor.inFlightRequestCount();
      return { ok: true };
    });
    try {
      await application.inject({ method: 'GET', url: '/livez' });
      expect(countDuringHandler).toBe(0);
    } finally {
      await application.close();
    }
  });

  it('forgets a request the client aborted while it was running', async () => {
    const { application, monitor } = await buildApplication();
    let releaseHandler: () => void = () => undefined;
    const aborted = new Promise<void>((resolveAborted) => {
      application.addHook('onRequestAbort', async (_request) => {
        resolveAborted();
      });
    });
    const handlerStarted = new Promise<void>((resolveStarted) => {
      application.get('/slow', async () => {
        resolveStarted();
        await new Promise<void>((resolveHandler) => {
          releaseHandler = resolveHandler;
        });
        return { ok: true };
      });
    });
    await application.listen({ port: 0, host: '127.0.0.1' });
    try {
      const { port } = application.server.address() as AddressInfo;
      const clientRequest = httpRequest({ host: '127.0.0.1', port, path: '/slow' });
      clientRequest.on('error', () => undefined);
      clientRequest.end();
      await handlerStarted;
      expect(monitor.inFlightRequestCount()).toBe(1);
      clientRequest.destroy();
      await aborted;
      expect(monitor.inFlightRequestCount()).toBe(0);
    } finally {
      releaseHandler();
      await application.close();
    }
  });
});
