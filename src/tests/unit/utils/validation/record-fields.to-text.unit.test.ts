import { describe, expect, it } from 'vitest';
import { toInstant, toText } from '@/shared/utils/validation/record-fields.util.js';
import { toCsv } from '@/shared/utils/text/csv.util.js';

describe('toText', () => {
  it('is empty for null and undefined', () => {
    expect(toText(null)).toBe('');
    expect(toText(undefined)).toBe('');
  });

  it('passes text through and prints numbers, booleans and bigints', () => {
    expect(toText('Vesu')).toBe('Vesu');
    expect(toText(12.5)).toBe('12.5');
    expect(toText(false)).toBe('false');
    expect(toText(9007199254740993n)).toBe('9007199254740993');
  });

  it('writes a Date as ISO 8601 and anything else as JSON', () => {
    expect(toText(new Date('2026-10-09T05:30:00.000Z'))).toBe('2026-10-09T05:30:00.000Z');
    expect(toText({ a: 1 })).toBe('{"a":1}');
    expect(toText(['x', 2])).toBe('["x",2]');
  });
});

describe('toInstant', () => {
  it('keeps null and writes a Date or text as an instant', () => {
    expect(toInstant(null)).toBeNull();
    expect(toInstant(new Date('2026-10-09T00:00:00.000Z'))).toBe('2026-10-09T00:00:00.000Z');
    expect(toInstant('2026-10-09T00:00:00Z')).toBe('2026-10-09T00:00:00Z');
  });
});

describe('toCsv cells', () => {
  it('joins lists with | (objects as JSON, quoted as any item that holds a quote) and defuses formulas', () => {
    const csv = toCsv({ rows: [{ tags: ['a', { b: 1 }], note: '=SUM(A1)', empty: null }] });
    expect(csv.split('\r\n')[1]).toBe('"a|""{""""b"""":1}""",\'=SUM(A1),');
  });

  it('keeps a list item that holds | or a quote whole: in quotes, its own doubled (fix-audience-tags-notes-and-filters EX1, bug 14)', () => {
    const cellOf = (tags: string[]) => toCsv({ rows: [{ tags }] }).split('\r\n')[1];
    // The cell a spreadsheet shows: one more|"red|blue"|green.
    expect(cellOf(['one more', 'red|blue', 'green'])).toBe('"one more|""red|blue""|green"');
    expect(cellOf(['vip|gold'])).toBe('"""vip|gold"""');
    // The cell reads: "the ""big"" one"|vip.
    expect(cellOf(['the "big" one', 'vip'])).toBe('"""the """"big"""" one""|vip"');
  });

  it('writes normal list items as before and still defuses the whole cell (fix-audience-tags-notes-and-filters EX1, bug 14)', () => {
    const cellOf = (tags: string[]) => toCsv({ rows: [{ tags }] }).split('\r\n')[1];
    const hindi = '\u091C\u093C\u0930\u0942\u0930\u0940';
    const arabic = '\u0639\u0645\u064A\u0644';
    expect(cellOf(['vip', hindi, arabic, '\u{1F337} VIP'])).toBe(
      `vip|${hindi}|${arabic}|\u{1F337} VIP`,
    );
    expect(cellOf(['=1+1', 'vip'])).toBe("'=1+1|vip");
    expect(cellOf(['=1+1', 'red|blue'])).toBe(`"'=1+1|""red|blue"""`);
    // An item in quotes starts the cell with a quote, which no spreadsheet runs as a formula.
    expect(cellOf(['=1|2'])).toBe('"""=1|2"""');
  });

  it('writes a strict phone as is but still defuses a formula that starts with + (AU-D31)', () => {
    const csv = toCsv({
      rows: [{ phone: '+34600123456', plain: '34600123456', sum: '+1+cmd', short: '+123' }],
    });
    expect(csv.split('\r\n')[1]).toBe("+34600123456,34600123456,'+1+cmd,'+123");
  });

  it('writes a plain negative decimal as is but still defuses a formula that starts with - (AU-D36)', () => {
    const csv = toCsv({
      rows: [{ balance: -12.5, offset: '-3', sum: '-1+cmd', reference: '-A1' }],
    });
    expect(csv.split('\r\n')[1]).toBe("-12.5,-3,'-1+cmd,'-A1");
  });
});

describe('toCsv with fixed columns (feat-audience CE5)', () => {
  it('writes the header in the given order and the cells under it', () => {
    const csv = toCsv({
      rows: [{ email: 'a@b.co', username: 'vesu', is_vip: true }],
      columns: ['username', 'email', 'is_vip'],
    });
    expect(csv).toBe('username,email,is_vip\r\nvesu,a@b.co,true\r\n');
  });

  it('leaves a missing key empty and a key outside the list out', () => {
    const csv = toCsv({
      rows: [
        { username: 'vesu', note: 'private' },
        { email: 'x@y.co', username: null },
      ],
      columns: ['username', 'email'],
    });
    expect(csv.split('\r\n')).toEqual(['username,email', 'vesu,', ',x@y.co', '']);
  });

  it('writes the header row alone when there are no rows', () => {
    expect(toCsv({ rows: [], columns: ['username', 'tags'] })).toBe('username,tags\r\n');
  });

  it('writes the given header texts over the columns, quoted and defused as cells, and maps the rows by column', () => {
    const csv = toCsv({
      rows: [{ first: 'a', second: 'b' }],
      columns: ['second', 'first'],
      headers: ['=City', 'City, "old"'],
    });
    expect(csv).toBe('\'=City,"City, ""old"""\r\nb,a\r\n');
  });
});
