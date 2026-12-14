import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import type { OnboardingChecklistService } from './onboarding-checklist.service.js';
import { createOnboardingChecklistController } from './onboarding-checklist.controller.js';

/**
 * Returns the Fastify plugin that registers the onboarding checklist (feat-launch-ui-api-remainder
 * routes-final § 6 — route 13), mounted under `/api/v1/app`: `GET /onboarding/checklist`.
 *
 * @remarks
 * Gate: `automation:read` (6-D2) — the checklist sits on the automations home, so it has the
 * automation list's gate; team organizations only. No request input: the organization comes from
 * the token. A plain authed read — the global limiter only, like the automation suggestions.
 */
export function onboardingChecklistRoutes(service: OnboardingChecklistService): FastifyPluginAsync {
  const controller = createOnboardingChecklistController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get(
      '/onboarding/checklist',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_READ)],
        schema: {
          summary: 'Get the onboarding checklist',
          description:
            "Returns whether the organization has done each first step — { account_connected, first_automation_live, first_inbox_reply, first_broadcast_sent }: a channel account connected now; an automation (deleted or not) that has ever gone live; a team member's reply in the inbox; a broadcast that has reached sending, waiting_for_chats or done. Computed on each request from the organization's own rows (no cache, nothing stored); another organization's rows never count. No query or body. Team organizations only (404 team_organization_required). Requires AUTOMATION_READ permission.",
          tags: ['Automation'],
        },
      },
      controller.readChecklist,
    );
  };
}
