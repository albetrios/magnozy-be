import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { assertTeamOrganization } from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import type { ChannelAccountService } from '@/domains/app/sub-domains/channel-account/channel-account.service.js';
import { NotFoundError } from '@/shared/errors/index.js';
import { getEnv } from '@/shared/config/env.config.js';
import { AI_WRITER_DISABLED_REASON } from './ai-writer.constants.js';
import type { AiWriterPort } from './ai-writer.port.js';
import type {
  AiBroadcastMessageInput,
  AiBroadcastMessageOutput,
  AiSuggestionInput,
  AiSuggestionsOutput,
  AiWriterCaller,
} from './ai-writer.types.js';
import { createLocalAiWriter } from './local-ai-writer.js';

/**
 * `404 ai_writer_disabled` — `AI_WRITER_PROVIDER=off` (8-D3); the frontend hides the AI buttons.
 *
 * @remarks
 * A new error each call (errors carry their stack). The reason is a stable machine code, not
 * translated; the detail is the translated resource noun `AI writer`.
 */
export function aiWriterDisabledError(): NotFoundError {
  return new NotFoundError('AI writer').withReason(AI_WRITER_DISABLED_REASON);
}

/**
 * The writer `AI_WRITER_PROVIDER` names, read at each request (so a test can switch it), or `null`
 * when it is `off`.
 *
 * @remarks
 * Reads the cached env each call, no side effects; `local` is the deterministic template writer,
 * which makes no outside call. A real provider is a later branch here.
 */
export function resolveConfiguredAiWriter(): AiWriterPort | null {
  return getEnv().AI_WRITER_PROVIDER === 'local' ? createLocalAiWriter() : null;
}

/**
 * Throws `404 ai_writer_disabled` while `AI_WRITER_PROVIDER=off` — the AI routes' first check, run
 * before the body is validated or the permission read (8-D3, 8.5).
 *
 * @remarks
 * Failure modes: `404 ai_writer_disabled` while the flag is `off`. No side effects.
 */
export function assertAiWriterEnabled(): void {
  if (resolveConfiguredAiWriter() === null) throw aiWriterDisabledError();
}

/**
 * The channel account read the broadcast writer needs: the organization's live Instagram account.
 *
 * @remarks
 * Narrowed to the one method so the unit tests can stub it; it throws `404
 * channel_account_not_found` for an account that is not the organization's.
 */
export type AiWriterChannelAccountPort = Pick<ChannelAccountService, 'requireLiveInstagramAccount'>;

/**
 * The AI writer (feat-launch-ui-api-remainder § 8, routes 15–16): the builder's suggestions and a
 * broadcast's text, written by the configured {@link AiWriterPort}. Nothing is stored (K4).
 *
 * @remarks
 * Gate `automation:update` on the route (D7); here the organization must be a team organization,
 * and a broadcast's channel account the organization's own. The writer sees only the request's
 * own words — never the account, nor any other organization's data (8.10).
 */
export class AiWriterService {
  constructor(
    private readonly organizationService: OrganizationService,
    private readonly channelAccounts: AiWriterChannelAccountPort,
    private readonly resolveWriter: () => AiWriterPort | null = resolveConfiguredAiWriter,
  ) {}

  /**
   * Suggestions for one target of the builder (route 15).
   *
   * @remarks
   * Algorithm: the writer (`off` → `404 ai_writer_disabled`), the team check, then the writer's
   * answer. Failure modes: `404 ai_writer_disabled`; `422` for a personal organization. Side
   * effects: none.
   */
  async suggest({
    caller,
    input,
  }: {
    caller: AiWriterCaller;
    input: AiSuggestionInput;
  }): Promise<AiSuggestionsOutput> {
    const writer = this.requireWriter();
    await this.assertTeam(caller);
    return { suggestions: await writer.suggest(input) };
  }

  /**
   * A broadcast's text (route 16).
   *
   * @remarks
   * Algorithm: the writer (`off` → `404 ai_writer_disabled`), the team check and the account read
   * back in one unit, then the writer's answer from the name and the current text only.
   * Failure modes: `404 ai_writer_disabled`; `422` for a personal organization;
   * `404 channel_account_not_found` when the account is not the organization's live Instagram
   * account. Side effects: none.
   */
  async writeBroadcastMessage({
    caller,
    input,
  }: {
    caller: AiWriterCaller;
    input: AiBroadcastMessageInput;
  }): Promise<AiBroadcastMessageOutput> {
    const writer = this.requireWriter();
    await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          caller.scope.organizationPublicId,
        );
        assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
        await this.channelAccounts.requireLiveInstagramAccount({
          scope: caller.scope,
          organizationId: organization.id,
          channelAccountPublicId: input.channelAccountPublicId,
        });
      },
    });
    return {
      text: await writer.writeBroadcastMessage({
        broadcastName: input.broadcastName,
        currentText: input.currentText,
      }),
    };
  }

  /** The configured writer, or `404 ai_writer_disabled`. */
  private requireWriter(): AiWriterPort {
    const writer = this.resolveWriter();
    if (writer === null) throw aiWriterDisabledError();
    return writer;
  }

  /** `422` unless the caller's organization is a team organization (the automations' rule). */
  private async assertTeam(caller: AiWriterCaller): Promise<void> {
    await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          caller.scope.organizationPublicId,
        );
        assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
      },
    });
  }
}
