/**
 * Removes keys whose value is `undefined` so objects satisfy `exactOptionalPropertyTypes`.
 */
export type OmitUndefinedKeys<T extends Record<string, unknown>> = {
  [K in keyof T as undefined extends T[K] ? never : K]: Exclude<T[K], undefined>;
};

/**
 * Returns a shallow copy of `record` with every `undefined`-valued key
 * removed. Used to satisfy TypeScript's `exactOptionalPropertyTypes` when
 * spreading optional fields into typed object literals.
 */
export function omitUndefined<T extends Record<string, unknown>>(record: T): OmitUndefinedKeys<T> {
  // Object.fromEntries defines own properties, so a request-supplied key such as `__proto__`
  // becomes a plain data key instead of reaching the prototype (CodeQL js/remote-property-injection).
  return Object.fromEntries(
    Object.entries(record).filter(([, value]) => value !== undefined),
  ) as OmitUndefinedKeys<T>;
}
