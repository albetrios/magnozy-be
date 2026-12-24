import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getOperatorPool } from '@/tests/helpers/operator-database.js';

/** The migration that joins the tags saved in two Unicode forms of one word (Round 5 bug 9). */
const ONE_SPELLING_MIGRATION = '20261224120000_app_contact_tags_one_spelling.sql';

/** Where the migration's one run starts, after its functions and grants. */
const RUN_START = 'ALTER TABLE app.contact_tags NO FORCE ROW LEVEL SECURITY;';

const MERGE_FUNCTIONS =
  'app.fn_contact_tag_key (TEXT), app.fn_respell_tag_conditions (JSONB, TEXT, TEXT), app.fn_merge_contact_tag_spellings (BIGINT)';

function readMigration(): string {
  return readFileSync(resolve(process.cwd(), 'migrations', ONE_SPELLING_MIGRATION), 'utf8');
}

async function runInOperatorTransaction(statements: readonly string[]): Promise<void> {
  const client = await getOperatorPool().connect();
  try {
    await client.query('BEGIN');
    for (const statement of statements) await client.query(statement);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Runs the whole migration file again, in one transaction as the runner does. */
export async function applyOneSpellingMigration(): Promise<void> {
  await runInOperatorTransaction([readMigration()]);
}

/**
 * Runs the migration's one run as `magnozy_be_owner`, who FORCE ROW LEVEL SECURITY binds like the
 * migrator: without the file's NO FORCE bracket it reads no row. The functions belong to whoever
 * migrated the test database, so the owner role gets EXECUTE for this transaction only.
 */
export async function applyOneSpellingMigrationAsTableOwner(): Promise<void> {
  const file = readMigration();
  await runInOperatorTransaction([
    `GRANT EXECUTE ON FUNCTION ${MERGE_FUNCTIONS} TO magnozy_be_owner`,
    'SET LOCAL ROLE magnozy_be_owner',
    file.slice(file.indexOf(RUN_START)),
    'RESET ROLE',
    `REVOKE EXECUTE ON FUNCTION ${MERGE_FUNCTIONS} FROM magnozy_be_owner`,
  ]);
}
