/**
 * A user's status in the app's user menu (`auth.users.presence`) — the single source of
 * truth for the `chk_users_presence` CHECK and the presence DTO.
 *
 * @remarks
 * - **Algorithm:** the object literal is the authority; {@link USER_PRESENCE_VALUES} derives the list
 *   the CHECK and the DTO enum are built from.
 * - **Notes:** one status per user, the same in every organization (launch C8); the lowercase values
 *   are the drop's (`schema-routes.md` › Enum presence).
 */
export const USER_PRESENCE = {
  ONLINE: 'online',
  BUSY: 'busy',
  AWAY: 'away',
} as const;

/** Literal union of {@link USER_PRESENCE} values. */
export type UserPresence = (typeof USER_PRESENCE)[keyof typeof USER_PRESENCE];

/** All presence values, used to derive the CHECK and the DTO enum. */
export const USER_PRESENCE_VALUES = Object.values(USER_PRESENCE) as UserPresence[];

/**
 * Onboarding's goal (`auth.users.goal`, feat-instagram-dm-sending UN3) — what the person wants
 * first: reply to comments, collect emails, sell, or support customers. The single source of truth
 * for the `chk_users_goal` CHECK, the `PATCH /users/me` enum, the faker and the OpenAPI enum.
 *
 * @remarks
 * - **Notes:** `null` means skipped ("Skip for now"). The four values are the launch UI's
 *   (feat-launch-ui-api-gaps B3, routes-final § 1-D1); they replaced `capture_leads` ·
 *   `drive_sales` · `grow_community`, which migration `20261213100100_auth_users_goal_values.sql`
 *   mapped to `email` · `sell` · `comments` (D7) — an old value sent now is a `400` on `body.goal`.
 */
export const USER_GOALS = ['comments', 'email', 'sell', 'support'] as const;

/** A value of {@link USER_GOALS}. */
export type UserGoal = (typeof USER_GOALS)[number];

/** Longest Instagram handle (Instagram's rule): the `auth.users.instagram_handle` width. */
export const USER_INSTAGRAM_HANDLE_MAX_LENGTH = 30;

/**
 * A saved Instagram handle: letters, digits, `.` and `_` in lower case, 1–30 — the
 * `chk_users_instagram_handle` CHECK's pattern (UN3).
 */
export const USER_INSTAGRAM_HANDLE_PATTERN = /^[a-z0-9._]{1,30}$/;

/**
 * The partial unique index on a live user's email (`user.schema.ts`, `idx_users_email_unique`).
 *
 * @remarks
 * The invited-user create race's loser hits it, and `UserService.findOrCreateInvitedByEmail` reads
 * the winner instead of failing (#10). A unit test pins that the schema still names the index so.
 */
export const USER_EMAIL_UNIQUE_INDEX = 'idx_users_email_unique';
