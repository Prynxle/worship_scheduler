import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const memberPage = readFileSync(new URL('./page.tsx', import.meta.url), 'utf8');

/**
 * Layout contract for issue #205. A `sr-only` checkbox inside a static label is
 * a 1px focus target whose scroll-into-view scrolls the root `<html>` instead
 * of the dashboard `<main>`, displacing the header and leaving blank space at
 * the bottom of a phone viewport. The full-label transparent native checkbox
 * keeps the focus target inside the label's scroll container.
 */
describe('issue #205 member weekly checkbox', () => {
  it('keeps the native checkbox as a full-label overlay without sr-only', () => {
    const label = memberPage.match(/<label key=\{weekNumber\}[^\n]*/)?.[0] ?? '';
    const checkbox = memberPage.match(/<input type="checkbox"[^\n]*/)?.[0] ?? '';
    const checkmark = memberPage.match(/<span aria-hidden="true"[^\n]*/)?.[0] ?? '';

    expect(label).toContain('relative');
    expect(label).toContain('focus-within:ring-3');

    expect(checkbox).not.toContain('sr-only');
    expect(checkbox).toContain('peer absolute inset-0 z-10 size-full cursor-pointer opacity-0');
    expect(checkbox).toContain('checked={checked}');
    expect(checkbox).toContain('disabled={locked}');
    expect(checkbox).toContain('onChange=');

    expect(checkmark).toContain('peer-focus-visible:ring-3');
  });
});
