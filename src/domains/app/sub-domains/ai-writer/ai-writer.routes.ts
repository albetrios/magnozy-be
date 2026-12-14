import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { createAiWriterController } from './ai-writer.controller.js';
import { aiBroadcastMessageBodyDto, aiSuggestionsBodyDto } from './ai-writer.dto.js';
import { assertAiWriterEnabled, type AiWriterService } from './ai-writer.service.js';

/** The plan gate's reason: the writer writes draft text and stores nothing (K4, 8-Q1). */
const AI_WRITER_PLAN_GATE_OPEN =
  'writes draft text only and stores nothing; the plan is checked when the automation goes live or the broadcast is sent';

/** `onRequest` after sign-in: `404 ai_writer_disabled` while `AI_WRITER_PROVIDER=off` (8-D3). */
async function requireAiWriterEnabled(): Promise<void> {
  assertAiWriterEnabled();
}

/**
 * Returns the Fastify plugin that registers the AI writer routes (feat-launch-ui-api-remainder
 * routes-final § 8, routes 15–16), mounted under `/api/v1/app`: the builder's suggestions and a
 * broadcast's text.
 *
 * @remarks
 * Order (8.5): signed in, then the `off` check (`404 ai_writer_disabled`, before the body is
 * validated), then the body (`400`), then `automation:update` (D7). No `X-Idempotency-Key` —
 * nothing is written (K4). Team organizations only. The organization-scoped rate limit, as the
 * neighbouring writes.
 */
export function aiWriterRoutes(service: AiWriterService): FastifyPluginAsync {
  const controller = createAiWriterController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.post(
      '/ai/suggestions',
      {
        onRequest: [app.authenticate, requireAiWriterEnabled],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_UPDATE)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: AI_WRITER_PLAN_GATE_OPEN },
        },
        schema: {
          summary: 'Suggest automation text',
          description:
            'Writes suggestions for one part of the automation builder: target keywords, replies or tags answers 3–5 suggestions; hello, follow or message answers one. trigger_type is the automation way to start; optional context (at most 500 characters) is folded in. The same input answers the same suggestions. Nothing is stored and no X-Idempotency-Key is taken. 404 ai_writer_disabled when the AI writer is off (checked first — hide the AI buttons). Team organizations only. Requires AUTOMATION_UPDATE permission.',
          tags: ['AI writer'],
          body: aiSuggestionsBodyDto,
        },
      },
      controller.suggest,
    );
    zodApplication.post(
      '/ai/broadcast-message',
      {
        onRequest: [app.authenticate, requireAiWriterEnabled],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_UPDATE)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: AI_WRITER_PLAN_GATE_OPEN },
        },
        schema: {
          summary: 'Write a broadcast message',
          description:
            "Writes a broadcast's text (at most 1,000 characters) from optional broadcast_name (at most 100 characters) and current_text (at most 1,000 — tidied and finished when given). channel_account_id must be this organization's Instagram account, else 404 channel_account_not_found; the writer never sees the account. The same input answers the same text. Nothing is stored and no X-Idempotency-Key is taken. 404 ai_writer_disabled when the AI writer is off (checked first — hide the AI buttons). Team organizations only. Requires AUTOMATION_UPDATE permission.",
          tags: ['AI writer'],
          body: aiBroadcastMessageBodyDto,
        },
      },
      controller.writeBroadcastMessage,
    );
  };
}
