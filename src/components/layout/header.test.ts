import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** Navigation contract for the dashboard header (issue #122, phase 2). */
const state = vi.hoisted(() => ({
  pathname: '/dashboard',
  user: null as { role: string } | null,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock('@/contexts/session-context', () => ({
  useSessionUser: () => state.user,
}));

vi.mock('@/components/notifications/notification-bell', () => ({
  NotificationBell: () => null,
}));

import { Header } from './header';

function renderHeader(options: { expanded?: boolean; withMenu?: boolean } = {}): string {
  const { expanded = false, withMenu = true } = options;
  return renderToStaticMarkup(createElement(Header, {
    title: 'Worship Scheduler',
    onMenuClick: withMenu ? () => {} : undefined,
    menuExpanded: expanded,
    menuControlsId: 'mobile-navigation',
  }));
}

/** The opening tag of the control carrying `marker`. */
function tagWith(markup: string, marker: string): string {
  const at = markup.indexOf(marker);
  if (at < 0) throw new Error(`Missing ${marker}`);
  const start = markup.lastIndexOf('<button', at);
  const end = markup.indexOf('>', at);
  return markup.slice(start, end + 1);
}

afterEach(() => {
  state.pathname = '/dashboard';
  state.user = null;
});

describe('Header mobile navigation contract', () => {
  it('wires the hamburger to the drawer with a 44px touch target', () => {
    const button = tagWith(renderHeader(), 'aria-label="Open navigation"');

    expect(button).toContain('aria-expanded="false"');
    expect(button).toContain('aria-controls="mobile-navigation"');
    expect(button).toContain('size-11');
    expect(button).toContain('lg:hidden');
  });

  it('reflects the open state on the menu control', () => {
    const button = tagWith(renderHeader({ expanded: true }), 'aria-label="Open navigation"');

    expect(button).toContain('aria-expanded="true"');
  });

  it('keeps the member workspace standalone with its header sign-out', () => {
    state.user = { role: 'member' };
    const markup = renderHeader({ withMenu: false });

    expect(markup).not.toContain('aria-label="Open navigation"');
    expect(tagWith(markup, 'aria-label="Sign out"')).toContain('<button');
  });
});
