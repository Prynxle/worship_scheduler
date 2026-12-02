import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Source-text guardrails for the member dialog status field.
 *
 * Markup cannot be asserted here: the base-ui DialogPortal renders nothing under
 * react-dom/server, and this repository has no DOM/jsdom environment to open the
 * dialog. These checks protect the rendered source contract instead; the actual
 * click/open/status behaviour still needs a manual browser check.
 */
const source = readFileSync(new URL('./member-dialog.tsx', import.meta.url), 'utf8');

describe('MemberDialog status contract', () => {
  it('renders the status control for create and edit', () => {
    expect(source).toContain('htmlFor="member-status"');
    expect(source).not.toContain('{editing ? (\n        <div className="space-y-2">\n          <Label htmlFor="member-status">Status</Label>');
  });

  it('always sends the selected status to the server', () => {
    expect(source).toContain('status: form.status,');
    expect(source).not.toContain('...(editing ? { status');
  });

  it('offers both valid status options', () => {
    expect(source).toContain('<SelectItem value="active">Active</SelectItem>');
    expect(source).toContain('<SelectItem value="inactive">Inactive</SelectItem>');
  });
});
