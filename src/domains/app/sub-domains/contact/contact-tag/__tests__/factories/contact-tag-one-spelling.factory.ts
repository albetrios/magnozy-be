import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

/** The migration that joins the tags saved in two Unicode forms of one word (Round 5 bug 9). */
const ONE_SPELLING_MIGRATION = '20261224120000_app_contact_tags_one_spelling.sql';

/** Where the migration's one run starts, after its functions and grants. */
const RUN_START = 'ALTER TABLE app.contact_tags NO FORCE ROW LEVEL SECURITY;';

const MERGE_FUNCTIONS =
  'app.fn_contact_tag_key (TEXT), app.fn_respell_tag_conditions (JSONB, TEXT, TEXT), app.fn_merge_contact_tag_spellings (BIGINT)';

function readMigration(): string {
  return readFileSync(resolve(process.cwd(), 'migrations', ONE_SPELLING_MIGRATION), 'utf8');
}

/**
 * Runs the statements in one transaction as the login that migrated the test database, which owns the
 * migration's functions: only an owner may replace them or grant EXECUTE on them. With no
 * `DATABASE_MIGRATION_URL` that is the operator's login, or the pool's when it has none of its own.
 */
async function runInMigratorTransaction(statements: readonly string[]): Promise<void> {
  const client = new pg.Client({
    connectionString:
      process.env.DATABASE_MIGRATION_URL ??
      process.env.DATABASE_OPERATOR_URL ??
      process.env.DATABASE_URL,
  });
  await client.connect();
  try {
    await client.query('BEGIN');
    for (const statement of statements) await client.query(statement);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

/** Runs the whole migration file again, in one transaction as the runner does. */
export async function applyOneSpellingMigration(): Promise<void> {
  await runInMigratorTransaction([readMigration()]);
}

/**
 * Runs the migration's one run as `magnozy_be_owner`, who FORCE ROW LEVEL SECURITY binds like the
 * migrator: without the file's NO FORCE bracket it reads no row. The functions belong to whoever
 * migrated the test database, so the owner role gets EXECUTE for this transaction only.
 */
export async function applyOneSpellingMigrationAsTableOwner(): Promise<void> {
  const file = readMigration();
  await runInMigratorTransaction([
    `GRANT EXECUTE ON FUNCTION ${MERGE_FUNCTIONS} TO magnozy_be_owner`,
    'SET LOCAL ROLE magnozy_be_owner',
    file.slice(file.indexOf(RUN_START)),
    'RESET ROLE',
    `REVOKE EXECUTE ON FUNCTION ${MERGE_FUNCTIONS} FROM magnozy_be_owner`,
  ]);
}
