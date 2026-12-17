import { describe, expect, it } from 'vitest';
import {
  EMAIL_PASTEL,
  emailButton,
  emailCallout,
  emailCodeBlock,
  emailEntityPanel,
  styleCopyBlock,
} from '@/infrastructure/mail/templates/email-parts.util.js';

describe('email parts (v4 layout)', () => {
  it('escapes the code in the code block and keeps it text, never a link', () => {
    const html = emailCodeBlock({ code: '<b>42</b>', caption: 'Expires soon' });
    expect(html).toContain('&lt;b&gt;42&lt;/b&gt;');
    expect(html).not.toContain('<b>42</b>');
    expect(html).not.toContain('<a ');
  });

  it('draws the code block on the pastel it is given', () => {
    expect(emailCodeBlock({ code: '1', caption: 'c', pastel: 'sky' })).toContain(
      EMAIL_PASTEL.sky.soft,
    );
  });

  it('escapes the organization panel title and subtitle and shows the title initial', () => {
    const html = emailEntityPanel({ title: 'acme <x>', subtitle: 'by "Jane"' });
    expect(html).toContain('acme &lt;x&gt;');
    expect(html).toContain('by &quot;Jane&quot;');
    expect(html).toContain('>A</div>');
  });

  it('renders the button as one link with no printed URL (D-C1)', () => {
    const html = emailButton({ href: 'https://app.example.com/x', label: 'Go' });
    expect(html.match(/href="/g)).toHaveLength(1);
    expect(html).not.toContain('>https://app.example.com/x<');
  });

  it('styles bare paragraphs and strong tags of locale copy', () => {
    const html = styleCopyBlock('<p>One <strong>two</strong></p>');
    expect(html).toMatch(
      /<p class="mz-text" style="[^"]+">One <strong style="font-weight:700;">two<\/strong><\/p>/,
    );
  });

  it('puts the callout title above its copy', () => {
    const html = emailCallout({ title: "This wasn't you?", html: 'Act now.' });
    expect(html.indexOf("This wasn't you?")).toBeLessThan(html.indexOf('Act now.'));
  });
});
