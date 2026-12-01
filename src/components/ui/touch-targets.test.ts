import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Touch-target contract for the shared primitives (issue #122, phase 3).
 *
 * On a phone every interactive control has to clear 44x44 CSS px, and the
 * desktop geometry has to stay where it was. The two halves of that rule --
 * a mobile floor and a `md:` release -- live in the class strings below, so a
 * source-level assertion is the cheapest way to keep them from drifting. The
 * repository has no DOM test environment; `react-dom/server` would render the
 * classes but could not evaluate them.
 */
const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');

const button = read('./button.tsx');
const input = read('./input.tsx');
const select = read('./select.tsx');
const checkbox = read('./checkbox.tsx');
const tabs = read('./tabs.tsx');
const dropdown = read('./dropdown-menu.tsx');
const popover = read('./popover.tsx');
const dialog = read('./dialog.tsx');
const sheet = read('./sheet.tsx');
const calendar = read('./calendar.tsx');
const shell = read('../layout/dashboard-layout.tsx');
const login = read('../../app/(auth)/login/page.tsx');
const eventGrid = read('../events/event-calendar-grid.tsx');
const schedule = read('../../app/(dashboard)/schedule/page.tsx');
const styles = read('../../app/globals.css');

describe('touch targets', () => {
  it('gives every button size a 44px mobile floor and releases it at md', () => {
    // Height-only sizes.
    expect(button).toContain('h-8 min-h-11');
    expect(button).toContain('h-6 min-h-11');
    expect(button).toContain('h-7 min-h-11');
    expect(button).toContain('h-9 min-h-11');
    expect(button.match(/md:min-h-0/g)?.length).toBeGreaterThanOrEqual(4);

    // Square icon sizes need both axes.
    expect(button).toContain('size-8 min-h-11 min-w-11 md:min-h-0 md:min-w-0');
    expect(button).toContain('size-6 min-h-11 min-w-11');
    expect(button).toContain('size-7 min-h-11 min-w-11');
    expect(button).toContain('size-9 min-h-11 min-w-11');
  });

  it('makes text fields, selects, and menu rows tall enough to tap', () => {
    expect(input).toContain('min-h-11');
    expect(input).toContain('md:min-h-0');
    expect(select).toContain('flex min-h-11 w-fit');
    expect(select).toContain('relative flex min-h-11 w-full');
    // The trigger and each item release the floor on pointer-sized screens.
    expect(select).toContain('md:min-h-0');
  });

  it('expands the checkbox hit area to 44x44 without enlarging the box', () => {
    // The visible control stays 16px; the ::after overlay adds 14px per side.
    expect(checkbox).toContain('size-4');
    expect(checkbox).toContain('after:-inset-3.5');
    expect(checkbox).not.toContain('after:-inset-y-2');
  });

  it('sizes tab triggers and their list for stacked mobile layouts', () => {
    expect(tabs).toContain('group-data-horizontal/tabs:min-h-[calc(2.75rem+6px)]');
    expect(tabs).toContain('md:group-data-horizontal/tabs:h-8');
    expect(tabs).toContain('min-h-11 flex-1 items-center');
  });

  it('sizes every dropdown row and keeps the menu inside the viewport', () => {
    const rows = dropdown.match(/min-h-11/g) ?? [];
    expect(rows.length).toBeGreaterThanOrEqual(4);
    expect(dropdown).toContain('max-w-[calc(100vw-1rem)]');
  });

  it('keeps popovers and dialogs inside a phone viewport', () => {
    expect(select).toContain('max-w-[calc(100vw-1rem)]');
    expect(popover).toContain('w-[min(18rem,calc(100vw-2rem))]');
    expect(dialog).toContain('max-h-[calc(100dvh-2rem)]');
    expect(dialog).toContain('overflow-y-auto');
    expect(dialog).toContain('sticky bottom-0');
    expect(sheet).toContain('data-[side=bottom]:max-h-[calc(100dvh-2rem)]');
  });

  it('sizes calendar day cells for touch and leaves desktops compact', () => {
    expect(calendar).toContain('[--cell-size:--spacing(11)]');
    expect(calendar).toContain('md:[--cell-size:--spacing(7)]');
  });
});

describe('scroll and viewport safety', () => {
  it('clips accidental horizontal overflow inside the dashboard scroll area', () => {
    expect(shell).toContain('overflow-x-clip overflow-y-auto');
  });

  it('scrolls the dense month grids inside their own containers', () => {
    expect(eventGrid).toContain('overflow-x-auto overscroll-x-contain');
    expect(styles).toMatch(/\.event-calendar-fc \.fc\s*\{[^}]*min-width: 21rem/s);
    expect(schedule).toContain('overflow-x-auto overscroll-x-contain');
    expect(schedule).toContain('grid min-w-[21rem] grid-cols-7');
  });

  it('sizes the sign-in mode tabs for touch', () => {
    expect(login).toContain('h-11 rounded-md text-sm font-medium transition-colors md:h-9');
  });
});
