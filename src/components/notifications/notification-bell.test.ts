import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Mobile containment contract for the header notification panel. */
const bell = readFileSync(new URL('./notification-bell.tsx', import.meta.url), 'utf8');

describe('NotificationBell mobile panel', () => {
  it('sizes the panel from the viewport instead of a fixed 24rem', () => {
    expect(bell).toContain('w-[min(24rem,calc(100vw-2rem))]');
    expect(bell).not.toContain('className="w-96 gap-0 p-0"');
  });

  it('caps the scrolling list against the dynamic viewport height', () => {
    expect(bell).toContain('max-h-[min(24rem,calc(100dvh-11rem))] overflow-y-auto');
  });

  it('lets footer actions wrap on narrow panels', () => {
    expect(bell).toContain('flex flex-wrap items-center justify-between gap-2 border-t');
    expect(bell).toContain('flex flex-wrap items-center gap-1.5');
  });
});
