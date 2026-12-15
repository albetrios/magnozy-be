import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const workflow = (name: string): string =>
  readFileSync(join(process.cwd(), '.github/workflows', name), 'utf8');

/** The step whose `- name:` line is `name`, up to the next step or the comment block above it. */
function step(text: string, name: string): string {
  const start = text.indexOf(`- name: ${name}\n`);
  expect(start, name).toBeGreaterThan(-1);
  const next = text.slice(start + 1).search(/\n {6}(?:- |#)/);
  return text.slice(start, next === -1 ? undefined : start + 1 + next);
}

// GitHub accepts code scanning results for a private repository only with Code Security; without
// it every upload fails its job. CODE_SCANNING=disabled skips the uploads — but the scans still
// gate: CodeQL fails on any result, and Trivy's table scans still block.
describe('the code scanning switch', () => {
  it('CodeQL keeps its results from the upload and fails on any of them when disabled', () => {
    const text = workflow('codeql.yml');
    const analyze = step(text, 'Perform CodeQL Analysis');
    expect(analyze).toContain(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub Actions expression syntax, asserted verbatim
      "upload: ${{ vars.CODE_SCANNING == 'disabled' && 'never' || 'always' }}",
    );
    expect(analyze).toContain('output: codeql-results');
    const gate = step(text, 'Fail on CodeQL results (code scanning disabled)');
    expect(gate).toContain("if: vars.CODE_SCANNING == 'disabled'");
    expect(gate).toContain('codeql-results/*.sarif');
    expect(gate).toContain('exit 1');
    expect(gate).toContain('title=Code scanning upload skipped');
  });

  it.each([
    [
      'pr-ci.yml',
      ['Scan IaC for misconfigurations (table — blocking)'],
      [
        'Scan IaC for misconfigurations (SARIF — non-blocking, for Security tab)',
        'Upload IaC Trivy SARIF',
      ],
    ],
    [
      'reusable-docker-build-trivy.yml',
      ['Scan API image with Trivy (table)', 'Scan worker image with Trivy (table)'],
      [
        'Scan API image with Trivy (SARIF)',
        'Scan worker image with Trivy (SARIF)',
        'Upload API Trivy SARIF',
        'Upload worker Trivy SARIF',
      ],
    ],
  ])(
    '%s skips only its SARIF when disabled; the table scans still block',
    (name, tables, sarif) => {
      const text = workflow(name);
      for (const table of tables) expect(step(text, table), table).not.toContain('CODE_SCANNING');
      for (const sarifStep of sarif) {
        expect(step(text, sarifStep), sarifStep).toContain("vars.CODE_SCANNING != 'disabled'");
      }
      expect(step(text, 'Code scanning disabled')).toContain('title=Code scanning upload skipped');
    },
  );
});
