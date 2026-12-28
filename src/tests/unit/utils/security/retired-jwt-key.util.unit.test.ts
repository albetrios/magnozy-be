import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  containsRetiredJwtKey,
  publicKeyFingerprints,
} from '@/shared/utils/security/retired-jwt-key.util.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const [fingerprint] = publicKeyFingerprints(publicKey);

/**
 * The guard lists one fingerprint per keypair, so refusing the retired public key refuses the private
 * one too, however it is written. Shown on a generated pair: the retired private key is not here.
 */
describe('publicKeyFingerprints', () => {
  it.each([
    ['the PKCS#8 private key', privateKey],
    [
      'the same key as PKCS#1',
      createPrivateKey(privateKey).export({ type: 'pkcs1', format: 'pem' }).toString(),
    ],
    ['escaped line breaks', privateKey.replaceAll('\n', '\\n')],
    ['spaces for line breaks', privateKey.replaceAll('\n', ' ')],
    ['text before the block', `key: ${privateKey}`],
  ])('gives the public key’s fingerprint for %s', (_name, value) => {
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(publicKeyFingerprints(value)).toEqual([fingerprint]);
  });

  it('gives one per block, and none for a value that is not a key', () => {
    expect(publicKeyFingerprints(`${privateKey}${publicKey}`)).toEqual([fingerprint, fingerprint]);
    expect(publicKeyFingerprints('test-private-key')).toEqual([]);
    expect(
      publicKeyFingerprints('-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----'),
    ).toEqual([]);
  });
});

describe('containsRetiredJwtKey', () => {
  // The retired key itself is covered through the schema: env-schema.unit.test.ts, audit-#L1.
  it('accepts a fresh keypair', () => {
    expect(containsRetiredJwtKey(privateKey)).toBe(false);
    expect(containsRetiredJwtKey(publicKey)).toBe(false);
  });
});
