import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Policy: the deployed API starts Node with a 16 MB semi-space.
 *
 * V8 sizes the space new objects live in from the container's memory: in a 512 MiB container it
 * picked about 1 MB, so a busy API collected garbage every few requests, spent its CPU limit on it
 * and stood still long enough for the overload guard to answer 503. The minimum is set as well:
 * V8 starts at about 1 MB and grows only under load, so a quiet API kept moving short-lived
 * objects to the old space, whose full collection then stalled it. The flags are on the command
 * line, not in `NODE_OPTIONS`, because the platform sets that variable itself
 * (`--max-old-space-size`) and would replace the image's value whole
 * (docs/deployment/runbooks/resource-limits.md).
 */
const API_ENTRY_POINT = 'dist/src/server.js';

describe('the deployed API image gives new objects room', () => {
  it('starts the API with a fixed semi-space', () => {
    const startCommands = readFileSync('Dockerfile', 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('CMD [') && line.includes(API_ENTRY_POINT))
      .map((line) => JSON.parse(line.slice('CMD '.length)) as string[]);
    expect(startCommands).toEqual([
      ['node', '--min-semi-space-size=16', '--max-semi-space-size=16', API_ENTRY_POINT],
    ]);
  });
});
