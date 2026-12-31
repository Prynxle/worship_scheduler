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

/**
 * Static source contracts for the viewport-pinned dashboard shell. These
 * assertions only check that the wiring is present in the source; runtime
 * cleanup symmetry, geometry under hostile root scroll, and internal scrolling
 * are verified in a real browser with Playwright.
 */
const globals = readFileSync(new URL('../../app/globals.css', import.meta.url), 'utf8');

describe('DashboardLayout viewport containment contract', () => {
  it('keeps contained scrolling for staff and document scrolling for members', () => {
    expect(layout).toContain("data-dashboard-shell={standalone ? 'document-scroll' : 'contained-scroll'}");
    expect(layout).toContain("'fixed inset-0 flex h-dvh w-full overflow-hidden bg-background'");
    expect(layout).toContain("'flex min-h-dvh w-full flex-col bg-background'");
    expect(layout).toContain("? 'flex min-w-0 flex-1 flex-col'");
    expect(layout).toContain(": 'flex min-w-0 flex-1 flex-col overflow-hidden'}>");
    expect(layout).toContain("if (pathname === '/member') return;");
    expect(layout).toContain("'min-h-0 flex-1 overflow-x-clip overflow-y-auto bg-background");
    expect(layout).toContain("'flex-1 bg-background px-4 pt-6 pb-");
  });

  it('locks root overflow and overscroll with symmetric inline cleanup', () => {
    expect(layout).toContain('const html = document.documentElement;');
    expect(layout).toContain('const body = document.body;');
    expect(layout).toContain("html.style.overflow = 'hidden';");
    expect(layout).toContain("body.style.overflow = 'hidden';");
    expect(layout).toContain("CSS.supports('overflow', 'clip')");
    expect(layout).toContain("html.style.overflow = 'clip';");
    expect(layout).toContain("body.style.overflow = 'clip';");
    expect(layout).toContain("html.style.overscrollBehavior = 'none';");
    expect(layout).toContain("body.style.overscrollBehavior = 'none';");
    expect(layout).toContain('html.style.overscrollBehavior = prevHtmlOverscrollBehavior;');
    expect(layout).toContain('body.style.overscrollBehavior = prevBodyOverscrollBehavior;');
    expect(layout).toContain('html.style.overflow = prevHtmlOverflow;');
    expect(layout).toContain('body.style.overflow = prevBodyOverflow;');
  });

  it('scopes the root containment CSS to mounted dashboard shells', () => {
    expect(globals).toContain('html:has([data-dashboard-shell="contained-scroll"]),');
    expect(globals).toContain('body:has([data-dashboard-shell="contained-scroll"]) {');
    const block = globals.match(
      /html:has\(\[data-dashboard-shell="contained-scroll"\]\),\s*body:has\(\[data-dashboard-shell="contained-scroll"\]\)\s*\{([^}]*)\}/
    );
    expect(block).not.toBeNull();
    expect(block?.[1]).toContain('height: 100dvh;');
    expect(block?.[1]).toContain('overflow: hidden;');
    expect(block?.[1]).toContain('overflow: clip;');
    expect(block?.[1]).toContain('overscroll-behavior: none;');
  });
});
