import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Drawer contract for the dashboard shell (issue #122, phase 2).
 *
 * The sheet is a Base UI portal, so its open markup cannot be rendered with
 * `react-dom/server` in this Node-only test environment. These assertions
 * pin the wiring that the markup tests for Header and Sidebar cannot see.
 */
const layout = readFileSync(new URL('./dashboard-layout.tsx', import.meta.url), 'utf8');

describe('DashboardLayout mobile drawer contract', () => {
  it('closes the drawer when the route changes', () => {
    expect(layout).toContain('useEffect(() => {');
    expect(layout).toMatch(/setSidebarOpen\(false\);\s*\}, \[pathname\]/);
  });

  it('gives the drawer an accessible name and returns focus to the menu', () => {
    expect(layout).toContain('id="mobile-navigation"');
    expect(layout).toContain('<SheetTitle className="sr-only">Navigation</SheetTitle>');
    expect(layout).toContain('finalFocus={menuButtonRef}');
    expect(layout).toContain('menuButtonRef={menuButtonRef}');
  });

  it('fits the drawer inside narrow viewports', () => {
    expect(layout).toContain('w-[280px] max-w-[calc(100vw-2.5rem)]');
  });

  it('keeps the member workspace standalone', () => {
    expect(layout).toContain("pathname === '/member'");
    expect(layout).toContain('onMenuClick={standalone ? undefined :');
  });
});
