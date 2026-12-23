import type { ContactPropertyColumn } from '@/domains/app/sub-domains/contact/contact-property/contact-property.types.js';
import { CONTACT_EXPORT_FIXED_COLUMNS } from './contact-export.constants.js';

/**
 * Characters a spreadsheet never draws: the soft hyphen, the zero-width space, the direction marks,
 * the word joiner and the byte-order mark. The zero-width joiners stay: they change how Hindi,
 * Gujarati and emoji are drawn.
 */
const INVISIBLE_CHARACTERS = /[\u00AD\u200B\u200E\u200F\u2060\uFEFF]/g;

/** The `'` that `toCsv` puts before a text that starts like a formula, or one typed by hand. */
const FORMULA_GUARD = /^'(?=[=+\-@])/;

/**
 * What a reader sees of a header, for comparing two: any case, any run of spaces, either Unicode
 * spelling of one letter, invisible characters and the formula guard make no difference.
 */
function headerAsSeen(header: string): string {
  return header
    .normalize('NFC')
    .replaceAll(INVISIBLE_CHARACTERS, '')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .replace(FORMULA_GUARD, '')
    .toLowerCase();
}

/**
 * The contact CSV's header texts, in the columns' order (feat-audience CE5): the fixed columns' API
 * names, then each property's name (`label`) exactly as the app shows it.
 *
 * @remarks
 * - **Algorithm:** a header a reader would see as an earlier one ({@link headerAsSeen} — `Email`
 *   beside the fixed `email`) gets ` (2)`, then ` (3)`, …, skipping any number that is another
 *   column's own name, so a property really named `City (2)` keeps it.
 * - **Failure modes:** none — pure.
 * - **Side effects:** none.
 * - **Notes:** text only — the rows are mapped by the property's key, never by these. `toCsv` quotes
 *   and defuses them as it does a cell.
 */
export function contactExportHeaders(
  propertyColumns: readonly Pick<ContactPropertyColumn, 'label'>[],
): string[] {
  const names = [...CONTACT_EXPORT_FIXED_COLUMNS, ...propertyColumns.map((column) => column.label)];
  const ownNames = new Set(names.map(headerAsSeen));
  const written = new Set<string>();
  return names.map((name) => {
    let header = name;
    let occurrence = 1;
    while (
      written.has(headerAsSeen(header)) ||
      (header !== name && ownNames.has(headerAsSeen(header)))
    ) {
      occurrence += 1;
      header = `${name} (${occurrence})`;
    }
    written.add(headerAsSeen(header));
    return header;
  });
}
