import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** Navigation contract for the dashboard sidebar (issue #122, phase 2). */
const state = vi.hoisted(() => ({
  pathname: '/dashboard',
  user: null as { role: string; full_name: string; member_name: string | null } | null,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) =>
    createElement('a', { href, ...props }, children),
}));

vi.mock('@/contexts/session-context', () => ({
  useSessionUser: () => state.user,
}));

vi.mock('@/components/ui/church-logo', () => ({
  ChurchLogo: () => null,
}));

vi.mock('@/lib/auth/sign-out', () => ({
  signOutLocal: async () => {},
}));

import { Sidebar } from './sidebar';

const STAFF = { role: 'coordinator', full_name: 'Naomi Rivera', member_name: null };
const MEMBER = { role: 'member', full_name: 'Sam Cruz', member_name: 'Sam' };

function renderSidebar(): string {
  return renderToStaticMarkup(createElement(Sidebar));
}

/** The opening tag that contains `marker`. */
function tagWith(markup: string, marker: string, tag: string): string {
  const at = markup.indexOf(marker);
  if (at < 0) throw new Error(`Missing ${marker}`);
  const start = markup.lastIndexOf(`<${tag}`, at);
  const end = markup.indexOf('>', at);
  return markup.slice(start, end + 1);
}

function linkTag(markup: string, href: string): string {
  return tagWith(markup, `href="${href}"`, 'a');
}

afterEach(() => {
  state.pathname = '/dashboard';
  state.user = null;
});

describe('Sidebar navigation contract', () => {
  it('marks the active link and keeps keyboard focus visible', () => {
    state.user = STAFF;
    state.pathname = '/events';
    const markup = renderSidebar();
    const events = linkTag(markup, '/events');

    expect(events).toContain('aria-current="page"');
    expect(events).toContain('bg-primary/[0.11]');
    expect(events).toContain('focus-visible:ring-sidebar-ring');
  });

  it('leaves inactive links without aria-current', () => {
    state.user = STAFF;
    state.pathname = '/schedule';
    const markup = renderSidebar();

    expect(linkTag(markup, '/schedule')).toContain('aria-current="page"');
    expect(linkTag(markup, '/events')).not.toContain('aria-current');
    expect(linkTag(markup, '/settings')).not.toContain('aria-current');
  });

  it('scrolls the nav region while leaving the footer reachable', () => {
    state.user = STAFF;
    const markup = renderSidebar();
    const nav = tagWith(markup, 'aria-label="Main navigation"', 'nav');

    expect(nav).toContain('min-h-0');
    expect(nav).toContain('flex-1');
    expect(nav).toContain('overflow-y-auto');
    expect(markup.indexOf('Sign out')).toBeGreaterThan(markup.indexOf('</nav>'));
  });

  it('preserves role-based links and the standalone /member entry', () => {
    state.user = MEMBER;
    state.pathname = '/member';
    const markup = renderSidebar();

    expect(linkTag(markup, '/member')).toContain('aria-current="page"');
    expect(markup).toContain('href="/line-up-songs"');
    expect(markup).not.toContain('href="/events"');
    expect(markup).not.toContain('href="/settings"');
  });
});
