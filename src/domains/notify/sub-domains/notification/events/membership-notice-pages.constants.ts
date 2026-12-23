/**
 * The website page the team notices link their managers to: Settings › Members over the automations
 * list — the form every settings link of a notice has (contract C1). `buildNotificationActionUrl`
 * makes it absolute with the team's slug.
 *
 * @remarks
 * Only for a reader who holds the members permissions (Owner, Admin): for anyone else the website
 * hides Members and opens Settings on another section.
 */
export const MEMBERS_FRONTEND_PATH = '/automations#settings/organization/members';
