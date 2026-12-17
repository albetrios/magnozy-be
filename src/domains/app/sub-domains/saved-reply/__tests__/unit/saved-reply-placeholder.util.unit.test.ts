import { describe, expect, it } from 'vitest';
import {
  fillSavedReplyPlaceholders,
  firstNameOf,
} from '@/domains/app/sub-domains/saved-reply/saved-reply-placeholder.util.js';

/**
 * A saved reply's placeholders (feat-instagram-inbox routes-final § 3 SR6): `{first_name}` her first
 * name, else her username; `{username}` her username; an empty value left out with the text tidied;
 * a long name cut to fit the byte cap.
 */
describe('fillSavedReplyPlaceholders', () => {
  it('fills her first name and username', () => {
    expect(
      fillSavedReplyPlaceholders({
        text: 'Hi {first_name}! (@{username})',
        fullName: 'Jane Doe',
        username: 'jane.doe',
        maxBytes: 1000,
      }),
    ).toBe('Hi Jane! (@jane.doe)');
  });

  it('uses her username for {first_name} when she has no name', () => {
    expect(
      fillSavedReplyPlaceholders({
        text: 'Hi {first_name}!',
        fullName: null,
        username: 'jane.doe',
        maxBytes: 1000,
      }),
    ).toBe('Hi jane.doe!');
  });

  it('leaves a placeholder out when she has neither, tidying the space around it', () => {
    expect(
      fillSavedReplyPlaceholders({
        text: 'Hi {first_name}, thanks!',
        fullName: null,
        username: null,
        maxBytes: 1000,
      }),
    ).toBe('Hi, thanks!');
  });

  it('cuts a long name so the filled text stays within the byte cap', () => {
    const filled = fillSavedReplyPlaceholders({
      text: `${'a'.repeat(990)} {first_name}`,
      fullName: 'Bartholomew Longname',
      username: null,
      maxBytes: 1000,
    });
    expect(Buffer.byteLength(filled, 'utf8')).toBeLessThanOrEqual(1000);
  });

  it('keeps a text without placeholders as it is', () => {
    expect(
      fillSavedReplyPlaceholders({
        text: 'We ship in 2 days.',
        fullName: 'Jane Doe',
        username: 'jane.doe',
        maxBytes: 1000,
      }),
    ).toBe('We ship in 2 days.');
  });

  it('puts her name in as written: `$` patterns stay plain text (fix-lane-two-edge-cases NM1, D15)', () => {
    for (const fullName of ["$'$'$'", '$&', '$`', '$1', '$$']) {
      expect(
        fillSavedReplyPlaceholders({
          text: 'hi {first_name}, thanks for writing!',
          fullName,
          username: 'jane.doe',
          maxBytes: 1000,
        }),
      ).toBe(`hi ${fullName}, thanks for writing!`);
    }
    // Her username stands in for her name the same way.
    expect(
      fillSavedReplyPlaceholders({
        text: 'hi {first_name} (@{username})',
        fullName: null,
        username: "$'",
        maxBytes: 1000,
      }),
    ).toBe("hi $' (@$')");
  });

  it('keeps a placeholder inside her name as written — never filled again', () => {
    for (const fullName of ['{username} Doe', '{name} Doe', '{first_name} Doe']) {
      const firstName = fullName.split(' ')[0];
      expect(
        fillSavedReplyPlaceholders({
          text: 'Hi {first_name}! (@{username})',
          fullName,
          username: 'jane.doe',
          maxBytes: 1000,
        }),
      ).toBe(`Hi ${firstName}! (@jane.doe)`);
    }
  });

  it("fills the composer's own {name} with her first name too", () => {
    expect(
      fillSavedReplyPlaceholders({
        text: 'Hi {name} / {first_name} (@{username})',
        fullName: 'Jane Doe',
        username: 'jane.doe',
        maxBytes: 1000,
      }),
    ).toBe('Hi Jane / Jane (@jane.doe)');
  });

  it('cuts both values so a text with both placeholders stays within the byte cap', () => {
    const filled = fillSavedReplyPlaceholders({
      text: `${'a'.repeat(980)} {first_name} @{username}`,
      fullName: 'Bartholomew Longname',
      username: 'bartholomew.longname',
      maxBytes: 1000,
    });
    expect(Buffer.byteLength(filled, 'utf8')).toBeLessThanOrEqual(1000);
    expect(filled.startsWith(`${'a'.repeat(980)} Bart`)).toBe(true);
  });

  it('reads the first word of a full name', () => {
    expect(firstNameOf('  Jane   Doe ')).toBe('Jane');
    expect(firstNameOf('')).toBeNull();
    expect(firstNameOf(null)).toBeNull();
  });
});
