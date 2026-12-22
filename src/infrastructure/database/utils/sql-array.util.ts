import { type SQL, sql } from 'drizzle-orm';

/** The Postgres element types {@link sqlArrayParameter} binds. */
type SqlArrayElementType = 'bigint' | 'text' | 'timestamptz';

/**
 * A list as one bound Postgres array (`$1::bigint[]`) — for `column = ANY(…)` and `unnest(…)` where
 * the list has no upper limit.
 *
 * @remarks
 * - **Algorithm:** `sql.param` hands the whole list to the driver as one value; the cast names its
 *   type. One statement binds at most 65,535 parameters, and `inArray` or a multi-row `values` binds
 *   one or more per element.
 * - **Failure modes:** an element that is not of the type fails the statement (22P02).
 * - **Side effects:** none. A `Date` is passed as its ISO string.
 */
export function sqlArrayParameter({
  type,
  values,
}: {
  type: SqlArrayElementType;
  values: readonly (number | string | null)[];
}): SQL {
  return sql`${sql.param([...values])}::${sql.raw(type)}[]`;
}
