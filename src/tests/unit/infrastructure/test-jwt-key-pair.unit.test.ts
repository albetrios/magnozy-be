import { createPrivateKey, createPublicKey } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureTestJwtKeyPair } from '@/tests/helpers/test-jwt-key-pair.js';

const inherited = {
  privateKey: process.env.JWT_PRIVATE_KEY,
  publicKey: process.env.JWT_PUBLIC_KEY,
};

/** Whether the environment's two keys are halves of one pair. */
function isMatchingPair(): boolean {
  return createPublicKey(createPrivateKey(process.env.JWT_PRIVATE_KEY ?? '')).equals(
    createPublicKey(process.env.JWT_PUBLIC_KEY ?? ''),
  );
}

describe('ensureTestJwtKeyPair', () => {
  afterEach(() => {
    process.env.JWT_PRIVATE_KEY = inherited.privateKey;
    process.env.JWT_PUBLIC_KEY = inherited.publicKey;
  });

  it('gave this worker a matching pair', () => {
    expect(isMatchingPair()).toBe(true);
  });

  it('keeps a configured pair, with escaped line breaks restored', () => {
    process.env.JWT_PRIVATE_KEY = inherited.privateKey?.replaceAll('\n', '\\n');
    process.env.JWT_PUBLIC_KEY = inherited.publicKey?.replaceAll('\n', '\\n');
    ensureTestJwtKeyPair();
    expect(process.env.JWT_PRIVATE_KEY).toBe(inherited.privateKey);
    expect(process.env.JWT_PUBLIC_KEY).toBe(inherited.publicKey);
  });

  it('replaces both halves when one is missing, never pairing it with a stranger', () => {
    process.env.JWT_PUBLIC_KEY = '';
    ensureTestJwtKeyPair();
    expect(process.env.JWT_PRIVATE_KEY).not.toBe(inherited.privateKey);
    expect(isMatchingPair()).toBe(true);
  });
});
