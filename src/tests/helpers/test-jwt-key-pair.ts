import { generateKeyPairSync } from 'node:crypto';

/** The PEM with its line breaks restored, or `undefined` when `value` holds no such block. */
function readPem({ value, label }: { value: string | undefined; label: string }) {
  return value?.includes(`BEGIN ${label}`) ? value.replaceAll('\\n', '\n') : undefined;
}

/**
 * Gives this process an RS256 keypair to sign and verify test tokens with: the environment's own
 * (`.env.local`, CI's `test-env` action) when both halves are there, else a new one.
 *
 * @remarks
 * No test key is committed, because this repository is public. The global setup calls this before
 * the workers start, so they inherit one pair per run; `src/tests/setup.ts` calls it again for a
 * config without that global setup (mutation testing).
 */
export function ensureTestJwtKeyPair(): void {
  const configured = {
    privateKey: readPem({ value: process.env.JWT_PRIVATE_KEY, label: 'PRIVATE KEY' }),
    publicKey: readPem({ value: process.env.JWT_PUBLIC_KEY, label: 'PUBLIC KEY' }),
  };
  const { privateKey, publicKey } =
    configured.privateKey && configured.publicKey
      ? configured
      : generateKeyPairSync('rsa', {
          modulusLength: 2048,
          publicKeyEncoding: { type: 'spki', format: 'pem' },
          privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
        });
  process.env.JWT_PRIVATE_KEY = privateKey;
  process.env.JWT_PUBLIC_KEY = publicKey;
}
