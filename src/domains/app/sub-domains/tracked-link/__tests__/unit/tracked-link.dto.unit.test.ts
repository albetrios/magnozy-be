import { describe, expect, it } from 'vitest';
import { MAX_PATH_PARAMETER_LENGTH } from '@/shared/constants/limits.constants.js';
import { trackedLinkCodeParamsDto } from '@/domains/app/sub-domains/tracked-link/tracked-link.dto.js';

/**
 * The redirect's path schema (fix-lane-three-and-five-edge-cases routes-final § 7, TL1, #28): it takes
 * any string, so the route never answers 400 for a code — the service's shape check answers the
 * unknown code's 404 instead.
 */
describe('trackedLinkCodeParamsDto', () => {
  it.each([
    ['a real code', 'k3x9m2p7q4w8'],
    ['65 letters', 'a'.repeat(65)],
    ['the router limit', 'a'.repeat(MAX_PATH_PARAMETER_LENGTH)],
    ['5,000 letters', 'a'.repeat(5_000)],
    ['uppercase', 'K3X9M2P7Q4W8'],
    ['symbols and spaces', 'k3x9 m2p7-q4w!'],
    ['a non-ASCII letter', 'k3x9m2p7q4wñ'],
    ['empty', ''],
  ])('accepts %s unchanged', (_label, code) => {
    expect(trackedLinkCodeParamsDto.parse({ tracked_link_code: code })).toEqual({
      tracked_link_code: code,
    });
  });
});
