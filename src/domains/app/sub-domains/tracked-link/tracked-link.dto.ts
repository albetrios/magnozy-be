import { z } from 'zod';

/**
 * `GET /l/{tracked_link_code}` path: any string, with no length or character check, so this schema
 * never answers 400 — the service answers the unknown code's 404 for anything that is not 12 of
 * `[a-z0-9]` without a database read, so an impossible code reads exactly like an unknown one
 * (fix-lane-three-and-five-edge-cases routes-final § 7, TL1, #28). Past the router's
 * `MAX_PATH_PARAMETER_LENGTH` the router answers its own 404 before the route runs (FE2).
 */
export const trackedLinkCodeParamsDto = z.object({
  tracked_link_code: z.string(),
});

/** The validated path of the redirect. */
export type TrackedLinkCodeParams = z.infer<typeof trackedLinkCodeParamsDto>;
