import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = (relativePath: string) =>
  readFileSync(new URL(relativePath, import.meta.url), 'utf8');

describe('issue #127 client boundaries', () => {
  it('keeps the hero shell server-rendered and defers WebGL/GSAP', () => {
    const page = source('../app/page.tsx');
    const shell = source('./ui/horizon-hero-section.tsx');
    const boundary = source('./ui/horizon-hero-boundary.tsx');
    const scene = source('./ui/horizon-hero-scene.tsx');

    expect(page).not.toMatch(/^\s*['"]use client['"]/m);
    expect(shell).not.toMatch(/from ['"](three|gsap)/);
    expect(shell).toContain('HeroSceneBoundary');
    expect(shell).toContain('hero-canvas-fallback');
    expect(boundary).toContain('ssr: false');
    expect(boundary).toContain('prefers-reduced-motion: reduce');
    expect(scene).toContain("from 'three'");
    expect(scene).toContain("from 'gsap'");
    expect(scene.match(/\.dispose\(\)/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
  });

  it('defers FullCalendar behind an accessible fixed-size skeleton without losing guards', () => {
    const calendar = source('./events/event-calendar.tsx');
    const grid = source('./events/event-calendar-grid.tsx');
    const skeleton = source('./events/event-calendar-grid-skeleton.tsx');

    expect(calendar).not.toContain('@fullcalendar/react');
    expect(calendar).toContain('dynamic(');
    expect(calendar).toContain('EventCalendarGridSkeleton');
    expect(calendar).toContain('eventsRequest');
    expect(calendar).toContain('removeChannel');
    expect(skeleton).toContain('role="status"');
    expect(skeleton).toContain('aria-busy="true"');
    expect(skeleton).toContain('h-[39rem]');
    expect(grid).toContain('@fullcalendar/react');
    expect(grid).toContain('dayCellDidMount');
    expect(grid).toContain("'keydown'");
    expect(grid).toContain('removeEventListener');
    expect(grid).toContain('gotoDate');
  });

  it('defers Recharts while preserving tenant-scoped analytics data', () => {
    const chart = source('./analytics/workload-chart.tsx');
    const canvas = source('./analytics/workload-chart-canvas.tsx');
    const page = source('../app/(dashboard)/analytics/page.tsx');

    expect(chart).not.toContain("from 'recharts'");
    expect(chart).toContain('ssr: false');
    expect(canvas).toContain("from 'recharts'");
    expect(page).toContain('/api/analytics');
    expect(page).toContain('Bearer ${session.access_token}');
    expect(page.match(/<WorkloadChart\s/g) ?? []).toHaveLength(2);
  });

  it('replaces sidebar motion with CSS animations guarded by reduced motion', () => {
    const sidebar = source('./layout/sidebar.tsx');
    const css = source('../app/globals.css');

    expect(sidebar).not.toContain('motion/react');
    expect(sidebar).not.toContain('motion.');
    expect(sidebar).toContain('sidebar-brand-mark');
    expect(sidebar).toContain('sidebar-nav-item');
    expect(css).toContain('@keyframes sidebar-brand-in');
    expect(css).toContain('@keyframes sidebar-nav-in');
    expect(css).toContain('prefers-reduced-motion: no-preference');
    expect(css).toContain('prefers-reduced-motion: reduce');
  });
});

describe('issue #129 runtime responsiveness', () => {
  it('removes duplicate identity reads while keeping the resolver and the justified profile fetch', () => {
    const sessionContext = source('../contexts/session-context.tsx');
    const sessionGuard = source('./auth/session-guard.tsx');
    const sidebar = source('./layout/sidebar.tsx');
    const dashboard = source('../app/(dashboard)/dashboard/page.tsx');
    const eventManager = source('./events/event-manager.tsx');
    const availability = source('../app/(dashboard)/availability/page.tsx');
    const member = source('../app/(dashboard)/member/page.tsx');

    for (const [name, code] of [
      ['sidebar', sidebar],
      ['dashboard', dashboard],
      ['event manager', eventManager],
      ['availability', availability],
    ] as const) {
      expect(code, name).not.toContain('/api/auth/me');
    }
    expect(sessionGuard).toContain('/api/auth/me');
    expect(member).toContain('/api/auth/me');
    expect(member).toContain('Justified profile lookup');
    expect(sessionContext).toContain('useMemo(() => ({ user }), [user])');
    // Availability no longer renders an identity-dependent reset action, so it
    // does not need the session context; it must still avoid /api/auth/me above.
    for (const [name, code] of [
      ['sidebar', sidebar],
      ['dashboard', dashboard],
      ['event manager', eventManager],
    ] as const) {
      expect(code, name).toContain('useSessionUser');
    }
  });

  it('keeps sidebar navigation and member-safe staff gating from context', () => {
    const sidebar = source('./layout/sidebar.tsx');
    const eventManager = source('./events/event-manager.tsx');

    expect(sidebar).toContain('aria-label="Main navigation"');
    expect(sidebar).toContain('href="/events"');
    expect(sidebar).toContain('href="/member"');
    expect(sidebar).toContain('user?.member_name || user?.full_name');
    expect(sidebar).not.toContain('getSupabaseClient');
    expect(eventManager).not.toContain('checkingAccess');
    expect(eventManager).not.toContain('accessError');
    expect(eventManager).toContain('<EventCalendar canManage={canManage} />');
  });

  it('uses one generation-aware first-page loader in the bell and the inline feed', () => {
    const bell = source('./notifications/notification-bell.tsx');
    const feed = source('./notifications/announcement-feed.tsx');
    const hook = source('./notifications/use-announcement-first-page.ts');
    const loader = source('../lib/notifications/first-page-loader.ts');

    expect(bell).toContain("useAnnouncementFirstPage('notifications')");
    expect(feed).toContain("useAnnouncementFirstPage('announcements')");
    expect(bell).not.toContain('parseAnnouncementPage');
    expect(feed).not.toContain('parseAnnouncementPage');
    expect(hook).toContain('announcementFirstPageCache.load');
    expect(hook).toContain('parseAnnouncementPage(payload)');
    expect(hook).toContain('result.key !== expectedKey');
    expect(hook).toContain('invalidate');
    expect(hook).toContain('force,');
    expect(bell).toContain('force: true');
    expect(feed).toContain('force: true');
    expect(loader).toContain('parseAnnouncementPage(payload)');
    expect(loader).toContain('churchId');
    expect(loader).toContain('userId');
    expect(loader).not.toContain('access_token');
  });

  it('retains the documented mount deferral for notification state writes', () => {
    const hook = source('./notifications/use-announcement-first-page.ts');
    const members = source('../app/(dashboard)/members/page.tsx');
    const member = source('../app/(dashboard)/member/page.tsx');
    const composer = source('./notifications/announcement-composer.tsx');
    const lineUpSongs = source('../app/(dashboard)/line-up-songs/page.tsx');
    const memberDialog = source('./members/member-dialog.tsx');

    for (const [name, code] of [
      ['notification hook', hook],
      ['members', members],
      ['member', member],
      ['composer', composer],
      ['line-up songs', lineUpSongs],
      ['member dialog', memberDialog],
    ] as const) {
      expect(code, name).toContain('setTimeout');
      expect(code, name).toContain('clearTimeout');
    }
  });

  it('coalesces realtime reloads through the tenant-scoped events API', () => {
    const calendar = source('./events/event-calendar.tsx');
    const channelHandler = calendar.match(/\.on\('postgres_changes'[\s\S]*?\}\)\s*\.subscribe\(\)/)?.[0] ?? '';

    expect(calendar).toContain('eventsRequest');
    expect(calendar).toContain('realtimeReloadTimer');
    expect(calendar).toContain('clearTimeout(realtimeReloadTimer.current)');
    expect(calendar).toContain('void loadEvents()');
    expect(channelHandler).not.toContain('setEvents(');
    expect(channelHandler).not.toMatch(/payload\s*=>/);
    expect(calendar).toContain("fetch('/api/events'");
  });

  it('defers derived search filtering while keeping controlled inputs immediate', () => {
    const calendar = source('./events/event-calendar.tsx');
    const members = source('../app/(dashboard)/members/page.tsx');
    const composer = source('./notifications/announcement-composer.tsx');
    const schedule = source('../app/(dashboard)/schedule/page.tsx');

    expect(calendar).toContain('useDeferredValue');
    expect(calendar).toContain('deferredSearch');
    expect(calendar).toContain('includes(deferredSearch.toLowerCase())');
    expect(members).toContain('useDeferredValue');
    expect(members).toContain('searchQuery: deferredSearchQuery');
    expect(members).toContain('matchCount={filteredMembers.length}');
    expect(composer).toContain('useDeferredValue');
    expect(composer).toContain('deferredMemberQuery');
    expect(schedule).toContain('useDeferredValue');
    expect(schedule).toContain('deferredSearch');
  });

  it('preserves accessible skeletons and reserves the corrected calendar geometry', () => {
    const loadingSkeleton = source('./ui/loading-skeleton.tsx');
    const gridSkeleton = source('./events/event-calendar-grid-skeleton.tsx');

    for (const [name, code] of [
      ['loading skeleton', loadingSkeleton],
      ['calendar skeleton', gridSkeleton],
    ] as const) {
      expect(code, name).toContain('role="status"');
      expect(code, name).toContain('aria-busy="true"');
      expect(code, name).toContain('sr-only');
    }
    expect(gridSkeleton).toContain('h-[39rem]');
    expect(gridSkeleton).toContain('sm:h-[46rem]');
    expect(loadingSkeleton).toContain('motion-reduce:animate-none');
  });
});

describe('issue #122 mobile performance (phase 4)', () => {
  it('sizes the church logo for its icon footprint without dropping dimensions', () => {
    const logo = source('./ui/church-logo.tsx');

    expect(logo).toContain("from 'next/image'");
    expect(logo).toContain('width={256}');
    expect(logo).toContain('height={256}');
    expect(logo).toContain('sizes=');
    expect(logo).toContain("/icon-removebg-preview.png");
  });

  it('keeps the WebGL/GSAP hero off small and reduced-motion viewports', () => {
    const boundary = source('./ui/horizon-hero-boundary.tsx');
    const scene = source('./ui/horizon-hero-scene.tsx');

    expect(boundary).toContain('ssr: false');
    expect(boundary).toContain('prefers-reduced-motion: reduce');
    expect(boundary).toContain('min-width: 1024px');
    expect(boundary).toContain('desktop.matches && !reducedMotion.matches');
    expect(scene.match(/\.dispose\(\)/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
  });

  it('loads the motion tilt only for fine, hover-capable, motion-friendly devices', () => {
    const tilt = source('./ui/tilt-card.tsx');
    const motionTilt = source('./ui/tilt-card-motion.tsx');
    const memberCard = source('./members/member-card.tsx');
    const scheduleCard = source('./schedule/schedule-card.tsx');

    expect(tilt).not.toMatch(/from ['"]motion\/react['"]/);
    expect(tilt).toContain('dynamic(');
    expect(tilt).toContain('ssr: false');
    expect(tilt).toContain('(hover: hover) and (pointer: fine)');
    expect(tilt).toContain('(prefers-reduced-motion: reduce)');
    expect(tilt).toContain('StaticTiltCard');
    expect(motionTilt).toMatch(/from ['"]motion\/react['"]/);
    // Cards that own controls keep the static, non-moving surface.
    expect(memberCard).toContain('interactive={false}');
    expect(scheduleCard).toContain('interactive={false}');
  });

  it('gates decorative animation to desktop and defensively skips offscreen mobile cards', () => {
    const css = source('../app/globals.css');
    const memberCard = source('./members/member-card.tsx');
    const scheduleCard = source('./schedule/schedule-card.tsx');

    expect(css).toContain('@media (prefers-reduced-motion: no-preference) and (min-width: 1024px)');
    expect(css).toContain('content-visibility: auto');
    expect(css).toContain('contain-intrinsic-size: auto');
    expect(css).toContain('@media (max-width: 1023px)');
    expect(memberCard).toContain('mobile-list-card');
    expect(scheduleCard).toContain('mobile-list-card-tall');
  });
});
