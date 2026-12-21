import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { assertTeamOrganization } from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import { ConflictError, NotFoundError, UnprocessableEntityError } from '@/shared/errors/index.js';
import { channelAccountNotFoundError } from '@/domains/app/sub-domains/channel-account/channel-account-error.util.js';
import { CONTACT_TAG_LIST_MAX_COUNT } from '@/domains/app/sub-domains/contact/contact.constants.js';
import { normalizeContactTag } from '@/domains/app/sub-domains/contact/contact.validator.js';
import { TAG_NAME_WHITE_SPACE_RUN } from '@/domains/app/sub-domains/contact/contact-tag-spelling.util.js';
import {
  type ContactTagRepository,
  createWorkerContactTagRepository,
  isContactTagNameConflict,
} from './contact-tag.repository.js';
import type {
  ContactTagCaller,
  ContactTagChangeResult,
  ContactTagCreateInput,
  ContactTagJobOutput,
  ContactTagRow,
  ContactTagUsage,
  ContactTagWarning,
} from './contact-tag.types.js';
import type { ContactTagColor } from './contact-tag.constants.js';

/**
 * 404 `contact_tag_not_found` — not this organization's tag, or already deleted (§ 2.9).
 *
 * @remarks
 * A tag of another organization reads as not found too (row-level security hides it), so the
 * answer never says whether the id exists elsewhere.
 */
export function contactTagNotFoundError(): NotFoundError {
  return new NotFoundError('Contact tag').withReason('contact_tag_not_found');
}

/** 409 `contact_tag_change_running` — another tag job is changing this tag (CG7). */
function changeRunningError(): ConflictError {
  return new ConflictError('errors:contactTagChangeRunning').withReason(
    'contact_tag_change_running',
  );
}

/** 409 `contact_tag_changed` — `expected_updated_at` is not the tag's `updated_at` (§ 2.5). */
function tagChangedError(): ConflictError {
  return new ConflictError('errors:contactTagChanged').withReason('contact_tag_changed');
}

/**
 * Whether a name her contacts hold gets its catalog row on demand: when the tag rule
 * ({@link normalizeContactTag}) changes nothing in it but the runs of white space inside — so a
 * look-alike saved before the one-space rule (`sale  2026`) is listed and its owners can merge it
 * (fix-lane-nine-edge-cases C4, D13), while a name over 50 characters, with a comma or with white
 * space at an end stays out, as before.
 */
function getsCatalogRowOnDemand(name: string): boolean {
  return normalizeContactTag(name) === name.replaceAll(TAG_NAME_WHITE_SPACE_RUN, ' ');
}

/**
 * 409 `contact_tag_name_taken` on `name` — the account already has this name in any case
 * (feat-launch-ui-api-gaps 9-D2, 9-E3): a tag row, or a name its contacts hold in another case.
 */
function nameTakenError(): ConflictError {
  return new ConflictError('errors:contactTagNameTaken')
    .withReason('contact_tag_name_taken')
    .withErrorItems([
      {
        field: 'name',
        reason: 'contact_tag_name_taken',
        messageKey: 'errors:validation.contactTagNameTaken',
      },
    ]);
}

/** 409 `resource_limit_reached` — the account has 1,000 tags already (9-D7, 9-E4). */
function limitReachedError(): ConflictError {
  return new ConflictError('errors:contactTagLimitReached', {
    max: CONTACT_TAG_LIST_MAX_COUNT,
  }).withReason('resource_limit_reached');
}

/** 422 `contact_tag_account_mismatch` — a merge's tags belong to different channel accounts. */
function accountMismatchError(): UnprocessableEntityError {
  return new UnprocessableEntityError('errors:contactTagAccountMismatch').withReason(
    'contact_tag_account_mismatch',
  );
}

/**
 * The `rename_tag` / `remove_tag` job a tag change writes in its unit, enqueued after commit.
 *
 * @remarks
 * Its bulk-action row is the outbox (L-D41): a lost enqueue leaves the row `running`, which the
 * resume duty picks up when it is on, and which stops blocking new changes after 10 minutes.
 */
export interface ContactTagPreparedJob {
  organizationPublicId: string;
  channelAccountPublicId: string;
  token: string;
  action: 'rename_tag' | 'remove_tag';
  tag: string;
  targetTag: string | null;
  actorUserPublicId: string;
  matchedCount: number;
}

/**
 * The contact sub-domain's side of a tag change (CG3–CG6): `ContactService` implements it, so the
 * tag service never reads or changes contacts itself.
 *
 * @remarks
 * A port, not a service import, because the contact service already depends on this sub-domain
 * (the list's on-demand rows); the container wires the two after both exist.
 */
export interface ContactTagJobPort {
  /**
   * Inside the caller's unit: counts the account's live contacts holding `tag` and, when any does,
   * writes the job's `app.contact_bulk_actions` row (always row-backed, L-D41); `null` for none.
   */
  recordTagJob(input: {
    organizationId: number;
    organizationPublicId: string;
    channelAccountId: number;
    channelAccountPublicId: string;
    action: 'rename_tag' | 'remove_tag';
    tag: string;
    targetTag: string | null;
    actorUserPublicId: string;
  }): Promise<ContactTagPreparedJob | null>;
  /** After commit: enqueues the job's first piece; a failure is logged (the row is the outbox). */
  enqueueTagJob(job: ContactTagPreparedJob): Promise<void>;
}

/**
 * The tag list's entry (route 2): the tag row, its count and its use (§ 2.6, § 2.10).
 *
 * @remarks
 * A name that contacts hold but no row has yet gets its row made on read (on-demand rows), so every
 * entry has an id the tag routes accept.
 */
export interface ContactTagListEntry {
  row: ContactTagRow;
  contactCount: number;
  usage: ContactTagUsage;
}

/**
 * The tags screen's changes (feat-notifications-links-tags-and-inbox routes-final § 2.A, CG1–CG10;
 * feat-launch-ui-api-gaps § 9): the list's on-demand rows, create, rename / recolour, merge and
 * delete, and the account's spelling of a name for the contact sub-domain's tag adds.
 *
 * @remarks
 * - **Algorithm:** each change is one unit — the team check, the tags locked `FOR UPDATE`, the
 *   running-job check (CG7), the row writes and the job rows — then, after commit, the jobs'
 *   enqueues. A name is one tag per account in any case (9-D2): a rename into a name another tag
 *   holds in any case is a merge into it (CG3, L-D32, 9-D6); a new case of its own name stays a
 *   rename. Contacts keep holding names: a rename / merge swaps them through `rename_tag` jobs,
 *   which record no tag events (CG1); a delete removes them through a `remove_tag` job. A create
 *   (9-D1) writes one row under the account's add lock and starts no job; the contact
 *   sub-domain's tag adds read the account's spelling under the same lock
 *   (fix-lane-three-and-five-edge-cases CT1), so a new name gets one spelling however many saves
 *   add it at once.
 * - **Rows:** a rename renames the row at once; a merge source's row is deleted when its job's last
 *   piece commits (it lists with its falling count until then), or at once when no contact holds
 *   it; a deleted tag's row is deleted at once.
 * - **Failure modes:** `404 contact_tag_not_found`, `404 channel_account_not_found`,
 *   `409 contact_tag_change_running`, `409 contact_tag_changed`, `409 contact_tag_name_taken`,
 *   `409 resource_limit_reached`, `422 contact_tag_account_mismatch`, the team-only `422`.
 * - **Side effects:** `app.contact_tags`; the job rows and their queued pieces.
 */
export class ContactTagService {
  constructor(
    private readonly options: {
      repository: ContactTagRepository;
      organizationService: Pick<OrganizationService, 'requireOrganizationByPublicId'>;
      /** Resolved at call time: the contact service is built with this service as its list port. */
      jobPort: () => ContactTagJobPort;
    },
  ) {}

  /**
   * The list's tags (route 2, CG2), inside the caller's unit: every listed name gets its row —
   * made gray on demand — except a name a tag job is removing or renaming away now, which is left
   * out until its job ends; each with how many automations and segments name it.
   */
  async describeTagCounts({
    organizationId,
    channelAccountId,
    counts,
  }: {
    organizationId: number;
    channelAccountId: number;
    counts: readonly { tag: string; contact_count: number }[];
  }): Promise<ContactTagListEntry[]> {
    const { repository } = this.options;
    const names = counts.map((count) => count.tag);
    const key = { organizationId, channelAccountId };
    let rows = await repository.listByNames({ ...key, names });
    const held = new Set(rows.map((row) => row.name));
    const missing = names.filter((name) => !held.has(name) && getsCatalogRowOnDemand(name));
    if (missing.length > 0) {
      const running = await repository.findNamesWithRunningChange({ ...key, names: missing });
      const toMake = missing.filter((name) => !running.has(name));
      if (toMake.length > 0) {
        await repository.insertMissing({ ...key, names: toMake });
        rows = await repository.listByNames({ ...key, names });
      }
    }
    const rowByName = new Map(rows.map((row) => [row.name, row]));
    const usage = await repository.countUsage({ ...key, names: [...rowByName.keys()] });
    const entries: ContactTagListEntry[] = [];
    for (const count of counts) {
      const row = rowByName.get(count.tag);
      if (row === undefined) continue;
      entries.push({
        row,
        contactCount: count.contact_count,
        usage: usage.get(count.tag) ?? { automation_count: 0, segment_count: 0 },
      });
    }
    return entries;
  }

  /**
   * The account's own spelling of each name (feat-launch-ui-api-gaps 9-D5, 9-Q2), inside the
   * caller's unit — the contact sub-domain's three tag adds (route 20's `add_tags`, the bulk
   * `add_tag`, the run's tag step) store "vip" as "VIP" when the account has "VIP", so no count
   * hides behind a name with no row. Keyed by the name as given; a name the account does not hold
   * in any case maps to itself.
   *
   * @remarks
   * - **Algorithm:** the account's add lock first ({@link ContactTagRepository.lockAccountAdds} —
   *   the lock the create takes, fix-lane-three-and-five-edge-cases CT1, D11), then one read
   *   ({@link ContactTagRepository.findSpellings}) under it — the tag row equal to the name ignoring
   *   case, else the spelling the account's live contacts hold most, else the name as given. Two
   *   adds at once of "Sale" and "SALE" therefore take turns: the second reads the spelling the
   *   first committed and stores it. On a worker's `databaseHandle` (the run's tag step) both run
   *   on it.
   * - **Failure modes:** database errors propagate (the caller's unit rolls back); the lock waits
   *   for an add or create of the same account to commit.
   * - **Side effects:** the transaction-scoped advisory lock, held to the caller's unit's end; the
   *   read writes nothing.
   * - **Notes:** `lockAdds: false` reads without the lock — for a read whose spelling is only a
   *   preview and is read again under the lock before anything is stored (the bulk `add_tag`'s
   *   click, whose pieces re-spell the tag; hardening review of CT1), so a click never waits on, or
   *   holds up, the account's tag adds across its count and insert.
   */
  async resolveTagSpellings({
    organizationId,
    channelAccountId,
    names,
    databaseHandle,
    lockAdds = true,
  }: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
    databaseHandle?: WorkerDatabaseHandle;
    lockAdds?: boolean;
  }): Promise<Map<string, string>> {
    if (names.length === 0) return new Map();
    const repository =
      databaseHandle === undefined
        ? this.options.repository
        : createWorkerContactTagRepository(databaseHandle);
    if (lockAdds) await repository.lockAccountAdds({ organizationId, channelAccountId });
    return repository.findSpellings({ organizationId, channelAccountId, names });
  }

  /**
   * Creates one tag on a channel account (`POST /app/contact-tags`, feat-launch-ui-api-gaps
   * routes-final § 9, 9-D1, 9-D3, 9-D7) and answers it as the list lists it: its count of live
   * contacts (0 for a name nobody holds) and its use by automations and segments.
   *
   * @remarks
   * - **Algorithm:** one unit — the team check (`422`); the account read back inside the
   *   organization (`404 channel_account_not_found`); the account's add lock; the cap — 1,000 rows
   *   (`409 resource_limit_reached`, 9-D7); a row of the name in any case (`409
   *   contact_tag_name_taken`, 9-D2); a name the account's contacts hold in another case and no row
   *   has yet (the same `409` — the list would show it under that spelling); a tag job changing the
   *   name now (`409 contact_tag_change_running`, so its last piece cannot delete the new row);
   *   then the insert — a lost race on the name index answers the same `409`. When contacts hold
   *   the name exactly (its row simply not made yet) the row takes the given colour and answers
   *   their count (9-D3).
   * - **Failure modes:** as listed.
   * - **Side effects:** one `app.contact_tags` row. No job, no tag event, no contact changed.
   */
  async createTag({
    caller,
    input,
  }: {
    caller: ContactTagCaller;
    input: ContactTagCreateInput;
  }): Promise<ContactTagListEntry> {
    const { repository } = this.options;
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organization = await this.requireTeamOrganization(caller);
        const channelAccountId = await repository.findChannelAccountId({
          organizationId: organization.id,
          channelAccountPublicId: input.channelAccountPublicId,
        });
        if (channelAccountId === null) throw channelAccountNotFoundError();
        const key = { organizationId: organization.id, channelAccountId };
        await repository.lockAccountAdds(key);
        const held = await repository.countForAccount(key);
        if (held >= CONTACT_TAG_LIST_MAX_COUNT) throw limitReachedError();
        if ((await repository.lockByName({ ...key, name: input.name })) !== null) {
          throw nameTakenError();
        }
        const heldSpellings = await repository.findHeldSpellings({ ...key, name: input.name });
        if (heldSpellings.some((spelling) => spelling !== input.name)) throw nameTakenError();
        await this.assertNoRunningChange({ ...key, names: [input.name] });
        let row: ContactTagRow;
        try {
          row = await repository.insert({
            ...key,
            channelAccountPublicId: input.channelAccountPublicId,
            name: input.name,
            color: input.color,
          });
        } catch (error) {
          if (isContactTagNameConflict(error)) throw nameTakenError();
          throw error;
        }
        const counts =
          heldSpellings.length === 0
            ? new Map<string, number>()
            : await repository.readContactCounts({ ...key, names: [row.name] });
        const usage = await repository.countUsage({ ...key, names: [row.name] });
        return {
          row,
          contactCount: counts.get(row.name) ?? 0,
          usage: usage.get(row.name) ?? { automation_count: 0, segment_count: 0 },
        };
      },
    });
  }

  /**
   * Inside the last piece's unit of a `rename_tag` job (§ 2.10): deletes the source name's row — a
   * merge source, or a rename-into-existing — so it leaves the list in the same commit its last
   * contact moved. A plain rename already renamed its row, so nothing matches.
   */
  async deleteRenamedSourceRow(input: {
    organizationId: number;
    channelAccountId: number;
    name: string;
  }): Promise<void> {
    await this.options.repository.deleteByName(input);
  }

  /**
   * Renames and / or recolours one tag (route 3, CG3, CG9): a colour alone starts no job; a new
   * name nobody holds renames the row and swaps the name on its contacts (`rename_tag`) — a new
   * case of its own name too; a name another tag holds in any case (feat-launch-ui-api-gaps 9-D6)
   * merges this tag into that one (the target keeps its id, name and colour).
   */
  async changeTag({
    caller,
    contactTagPublicId,
    input,
  }: {
    caller: ContactTagCaller;
    contactTagPublicId: string;
    input: {
      name?: string | undefined;
      color?: ContactTagColor | undefined;
      expectedUpdatedAt?: Date | undefined;
    };
  }): Promise<ContactTagChangeResult> {
    const { repository } = this.options;
    const outcome = await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organization = await this.requireTeamOrganization(caller);
        const [tag] = await repository.lockByPublicIds({
          organizationId: organization.id,
          publicIds: [contactTagPublicId],
        });
        if (tag === undefined) throw contactTagNotFoundError();
        if (
          input.expectedUpdatedAt !== undefined &&
          input.expectedUpdatedAt.getTime() !== tag.updated_at.getTime()
        ) {
          throw tagChangedError();
        }
        const key = { organizationId: organization.id, channelAccountId: tag.channel_account_id };
        const newName = input.name;
        if (newName === undefined || newName === tag.name) {
          if (input.color !== undefined && input.color !== tag.color) {
            await repository.update({
              organizationId: organization.id,
              contactTagId: tag.id,
              values: { color: input.color },
            });
          }
          return { targetPublicId: tag.public_id, jobs: [], warnings: [] };
        }
        await this.assertNoRunningChange({ ...key, names: [tag.name, newName] });
        // 9-D6: a name another tag holds in any case is a merge; a new case of its own name is not.
        const clash = await repository.lockByName({
          ...key,
          name: newName,
          exceptContactTagId: tag.id,
        });
        if (clash !== null) {
          return this.mergeLocked({
            caller,
            organizationId: organization.id,
            sources: [tag],
            target: clash,
          });
        }
        await repository.update({
          organizationId: organization.id,
          contactTagId: tag.id,
          values: { name: newName, ...(input.color === undefined ? {} : { color: input.color }) },
        });
        const job = await this.options.jobPort().recordTagJob({
          organizationId: organization.id,
          organizationPublicId: caller.scope.organizationPublicId,
          channelAccountId: tag.channel_account_id,
          channelAccountPublicId: tag.channel_account_public_id,
          action: 'rename_tag',
          tag: tag.name,
          targetTag: newName,
          actorUserPublicId: caller.userPublicId,
        });
        return {
          targetPublicId: tag.public_id,
          jobs: job === null ? [] : [job],
          warnings: await this.warningsFor({ ...key, names: [tag.name] }),
        };
      },
    });
    return this.finish({ caller, outcome });
  }

  /**
   * Merges 1–20 tags into one (route 4, CG4): every source's contacts get the target (held once),
   * through one `rename_tag` job per source that any contact holds; the sources' rows go when their
   * jobs end.
   */
  async mergeTags({
    caller,
    sourcePublicIds,
    targetPublicId,
  }: {
    caller: ContactTagCaller;
    sourcePublicIds: readonly string[];
    targetPublicId: string;
  }): Promise<ContactTagChangeResult> {
    const { repository } = this.options;
    const outcome = await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organization = await this.requireTeamOrganization(caller);
        const tags = await repository.lockByPublicIds({
          organizationId: organization.id,
          publicIds: [...sourcePublicIds, targetPublicId],
        });
        const target = tags.find((tag) => tag.public_id === targetPublicId);
        const sources = tags.filter((tag) => tag.public_id !== targetPublicId);
        if (target === undefined || sources.length !== new Set(sourcePublicIds).size) {
          throw contactTagNotFoundError();
        }
        if (sources.some((source) => source.channel_account_id !== target.channel_account_id)) {
          throw accountMismatchError();
        }
        await this.assertNoRunningChange({
          organizationId: organization.id,
          channelAccountId: target.channel_account_id,
          names: tags.map((tag) => tag.name),
        });
        return this.mergeLocked({ caller, organizationId: organization.id, sources, target });
      },
    });
    return this.finish({ caller, outcome });
  }

  /**
   * Deletes one tag (route 5, CG5): its row now, and — when any contact holds it — a `remove_tag`
   * job over every contact holding it (no 100,000 cap, L-D27), which records `removed` events as
   * route 21 does.
   */
  async deleteTag({
    caller,
    contactTagPublicId,
  }: {
    caller: ContactTagCaller;
    contactTagPublicId: string;
  }): Promise<void> {
    const { repository } = this.options;
    const jobs = await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organization = await this.requireTeamOrganization(caller);
        const [tag] = await repository.lockByPublicIds({
          organizationId: organization.id,
          publicIds: [contactTagPublicId],
        });
        if (tag === undefined) throw contactTagNotFoundError();
        await this.assertNoRunningChange({
          organizationId: organization.id,
          channelAccountId: tag.channel_account_id,
          names: [tag.name],
        });
        await repository.delete({ organizationId: organization.id, contactTagId: tag.id });
        const job = await this.options.jobPort().recordTagJob({
          organizationId: organization.id,
          organizationPublicId: caller.scope.organizationPublicId,
          channelAccountId: tag.channel_account_id,
          channelAccountPublicId: tag.channel_account_public_id,
          action: 'remove_tag',
          tag: tag.name,
          targetTag: null,
          actorUserPublicId: caller.userPublicId,
        });
        return job === null ? [] : [job];
      },
    });
    for (const job of jobs) await this.options.jobPort().enqueueTagJob(job);
  }

  /** The organization, read back and checked to be a team (writes, `422` otherwise). */
  private async requireTeamOrganization(caller: ContactTagCaller) {
    const organization = await this.options.organizationService.requireOrganizationByPublicId(
      caller.scope.organizationPublicId,
    );
    assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
    return organization;
  }

  /** `409 contact_tag_change_running` when a tag job is changing any of these names (CG7). */
  private async assertNoRunningChange(input: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
  }): Promise<void> {
    const running = await this.options.repository.findNamesWithRunningChange(input);
    if (running.size > 0) throw changeRunningError();
  }

  /** The merge inside its unit (the tags locked): one job per held source; empty sources go now. */
  private async mergeLocked({
    caller,
    organizationId,
    sources,
    target,
  }: {
    caller: ContactTagCaller;
    organizationId: number;
    sources: readonly ContactTagRow[];
    target: ContactTagRow;
  }): Promise<{
    targetPublicId: string;
    jobs: ContactTagPreparedJob[];
    warnings: ContactTagWarning[];
  }> {
    const jobs: ContactTagPreparedJob[] = [];
    for (const source of sources) {
      const job = await this.options.jobPort().recordTagJob({
        organizationId,
        organizationPublicId: caller.scope.organizationPublicId,
        channelAccountId: target.channel_account_id,
        channelAccountPublicId: target.channel_account_public_id,
        action: 'rename_tag',
        tag: source.name,
        targetTag: target.name,
        actorUserPublicId: caller.userPublicId,
      });
      if (job === null) {
        await this.options.repository.delete({ organizationId, contactTagId: source.id });
      } else {
        jobs.push(job);
      }
    }
    await this.options.repository.update({ organizationId, contactTagId: target.id, values: {} });
    return {
      targetPublicId: target.public_id,
      jobs,
      warnings: await this.warningsFor({
        organizationId,
        channelAccountId: target.channel_account_id,
        names: sources.map((source) => source.name),
      }),
    };
  }

  /** CG8: per old name still named by a live automation or segment, those that name it. */
  private async warningsFor({
    organizationId,
    channelAccountId,
    names,
  }: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
  }): Promise<ContactTagWarning[]> {
    const warnings: ContactTagWarning[] = [];
    for (const name of names) {
      const users = await this.options.repository.listUsers({
        organizationId,
        channelAccountId,
        name,
      });
      if (users.automations.length > 0 || users.segments.length > 0) {
        warnings.push({ code: 'contact_tag_in_use', tag: name, ...users });
      }
    }
    return warnings;
  }

  /** After commit: the jobs enqueued, then the target tag read back with its count. */
  private async finish({
    caller,
    outcome,
  }: {
    caller: ContactTagCaller;
    outcome: {
      targetPublicId: string;
      jobs: ContactTagPreparedJob[];
      warnings: ContactTagWarning[];
    };
  }): Promise<ContactTagChangeResult> {
    for (const job of outcome.jobs) await this.options.jobPort().enqueueTagJob(job);
    const job: ContactTagJobOutput | null =
      outcome.jobs.length === 0
        ? null
        : {
            is_queued: true,
            matched_count: outcome.jobs.reduce((sum, each) => sum + each.matchedCount, 0),
          };
    const read = await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organization = await this.options.organizationService.requireOrganizationByPublicId(
          caller.scope.organizationPublicId,
        );
        const [tag] = await this.options.repository.lockByPublicIds({
          organizationId: organization.id,
          publicIds: [outcome.targetPublicId],
        });
        if (tag === undefined) throw contactTagNotFoundError();
        const counts = await this.options.repository.readContactCounts({
          organizationId: organization.id,
          channelAccountId: tag.channel_account_id,
          names: [tag.name],
        });
        return { tag, contactCount: counts.get(tag.name) ?? 0 };
      },
    });
    return { ...read, job, warnings: outcome.warnings };
  }
}
