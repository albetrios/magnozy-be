import { createHash, createPublicKey } from 'node:crypto';

/**
 * SHA-256 of the public half (DER `SubjectPublicKeyInfo`) of every RSA keypair whose private key was
 * once committed to this public repository. The files are gone; the Git history is not, so anyone can
 * still sign with these keys. Never remove an entry.
 */
const RETIRED_PUBLIC_KEY_FINGERPRINTS: ReadonlySet<string> = new Set([
  '43ec9697213882bb659134c9c5f6b5f7f1ceebed8650bfadeb1c664322484a11', // the test-harness and CI keypair, until 28 Dec 2026
]);

/** The PEM re-wrapped at 64 characters, so a key pasted with escaped, missing or odd line breaks still parses. */
function canonicalPem({ label, body }: { label: string; body: string }): string {
  const lines = body.replace(/[^A-Za-z0-9+/=]/g, '').match(/.{1,64}/g) ?? [];
  return [`-----BEGIN ${label}-----`, ...lines, `-----END ${label}-----`, ''].join('\n');
}

/**
 * SHA-256 of the public half of each PEM key block in `value`, for a private and a public key alike:
 * a keypair has one fingerprint, whichever half or encoding (PKCS#1, PKCS#8, SPKI) is given.
 *
 * @remarks
 * - **Algorithm:** escaped `\n` sequences become line breaks, each PEM block is re-wrapped, and
 *   `createPublicKey` derives the public key from it.
 * - **Failure modes:** a block that is not a key is left out; whether the configured keys parse at
 *   all is the env schema's and `assertJwtKeyMaterial`'s check.
 */
export function publicKeyFingerprints(value: string): string[] {
  const blocks = value
    .replaceAll('\\n', '\n')
    .matchAll(/-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/g);
  return [...blocks].flatMap(([, label = '', body = '']) => {
    try {
      const publicKey = createPublicKey(canonicalPem({ label, body }));
      return [
        createHash('sha256')
          .update(publicKey.export({ type: 'spki', format: 'der' }))
          .digest('hex'),
      ];
    } catch {
      return [];
    }
  });
}

/** Whether `value` holds either half of a keypair whose private key was once committed here. */
export function containsRetiredJwtKey(value: string): boolean {
  return publicKeyFingerprints(value).some((fingerprint) =>
    RETIRED_PUBLIC_KEY_FINGERPRINTS.has(fingerprint),
  );
}
