'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  CalendarPlus2,
  Clock3,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Music2,
  Settings2,
  UsersRound,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ChurchLogo } from '@/components/ui/church-logo';
import { useSessionUser } from '@/contexts/session-context';
import { signOutLocal } from '@/lib/auth/sign-out';

const navigationGroups = [
  {
    label: 'Workspace',
    items: [
      { name: 'Overview', href: '/dashboard', icon: LayoutDashboard },
      { name: 'Schedule', href: '/schedule', icon: CalendarDays },
      { name: 'Line Up Songs', href: '/line-up-songs', icon: Music2 },
      { name: 'Members', href: '/members', icon: UsersRound },
      { name: 'Availability', href: '/availability', icon: Clock3 },
      { name: 'Ministries', href: '/ministries', icon: Music2 },
    ],
  },
  {
    label: 'Insights',
    items: [
      { name: 'Analytics', href: '/analytics', icon: BarChart3 },
    ],
  },
];

/** Keyboard focus must stay visible on the dark sidebar, including active items. */
const linkFocusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring';

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const user = useSessionUser();
  const [signingOut, setSigningOut] = useState(false);

  // The guard is advisory only; routes and RPCs still authorize staff actions.
  // An unresolved session falls back to the member-safe view.
  const isStaff = user?.role === 'admin' || user?.role === 'coordinator';
  const profileName = user?.member_name || user?.full_name || 'Your account';
  const profileRole = user?.role === 'admin'
    ? 'Administrator'
    : user?.role === 'coordinator'
      ? 'Coordinator'
      : 'Member';

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOutLocal();
    } finally {
      router.push('/login');
      router.refresh();
      setSigningOut(false);
    }
  }

  return (
    <aside className="flex h-full w-[280px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar px-4 py-5">
        <Link href="/dashboard" className={cn('mb-8 flex min-h-11 items-center gap-3 px-2', linkFocusRing)}>
          <span className="sidebar-brand-mark flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sidebar-logo">
            <ChurchLogo alt="" className="size-5" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold tracking-tight text-sidebar-foreground">JOHIA Bankers</span>
            <span className="block text-xs text-muted-foreground">Ministry operations</span>
          </span>
        </Link>

        <nav className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto" aria-label="Main navigation">
          {!isStaff ? <div className="flex flex-col gap-1">
            <Link href="/member" aria-current={pathname === '/member' ? 'page' : undefined} className={cn('flex min-h-11 items-center rounded-xl px-3 py-2.5 text-sm font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground', linkFocusRing)}>My workspace</Link>
            <Link href="/line-up-songs" aria-current={pathname === '/line-up-songs' ? 'page' : undefined} className={cn('flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors', pathname === '/line-up-songs' ? 'bg-primary/[0.11] font-medium text-primary' : 'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground', linkFocusRing)}><Music2 className="size-[18px]" aria-hidden="true" />Line Up Songs</Link>
          </div> : null}
          {/* Staff only. Members get the calendar inside their workspace
              (/member), where it renders read-only, so a separate Events tab
              would duplicate it. Admins and coordinators need this page because
              event create/delete lives in the calendar's dialog and trash button,
              which the member copy hides via canManage={false}. */}
          {isStaff ? (
            <div className="flex flex-col gap-1">
              <Link
                href="/events"
                aria-current={pathname === '/events' || pathname.startsWith('/events/') ? 'page' : undefined}
                className={cn(
                  'group relative flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors',
                  pathname === '/events' || pathname.startsWith('/events/')
                    ? 'bg-primary/[0.11] font-medium text-primary'
                    : 'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground',
                  linkFocusRing,
                )}
              >
                {(pathname === '/events' || pathname.startsWith('/events/')) && <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-primary" />}
                <CalendarPlus2 className="size-[18px] text-muted-foreground group-hover:text-primary" />
                <span>Events</span>
              </Link>
              <Link
                href="/announcements"
                aria-current={pathname === '/announcements' || pathname.startsWith('/announcements/') ? 'page' : undefined}
                className={cn(
                  'group relative flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors',
                  pathname === '/announcements' || pathname.startsWith('/announcements/')
                    ? 'bg-primary/[0.11] font-medium text-primary'
                    : 'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground',
                  linkFocusRing,
                )}
              >
                {(pathname === '/announcements' || pathname.startsWith('/announcements/')) && <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-primary" />}
                <Megaphone className={cn('size-[18px]', pathname === '/announcements' || pathname.startsWith('/announcements/') ? 'text-primary' : 'text-muted-foreground group-hover:text-primary')} />
                <span>Announcements</span>
              </Link>
            </div>
          ) : null}
          {isStaff ? navigationGroups.map((group) => (
            <div key={group.label} className="flex flex-col gap-1">
              <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground/65">{group.label}</p>
              {group.items.map((item, index) => {
                const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
                const Icon = item.icon;
                return (
                  <div key={item.name} className="sidebar-nav-item" style={{ animationDelay: `${index * 40}ms` }}>
                    <Link
                      href={item.href}
                      aria-current={isActive ? 'page' : undefined}
                      className={cn(
                        'group relative flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors',
                        isActive ? 'bg-primary/[0.11] font-medium text-primary' : 'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground',
                        linkFocusRing,
                      )}
                    >
                      {isActive && <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-primary" />}
                      <Icon className={cn('size-[18px]', isActive ? 'text-primary' : 'text-muted-foreground group-hover:text-primary')} />
                      <span>{item.name}</span>
                    </Link>
                  </div>
                );
              })}
            </div>
          )) : null}
        </nav>

        <div className="flex flex-col gap-3 border-t border-sidebar-border pt-4">
          {isStaff ? <Link
            href="/settings"
            aria-current={pathname.startsWith('/settings') ? 'page' : undefined}
            className={cn('flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground', pathname.startsWith('/settings') && 'bg-primary/[0.11] text-primary', linkFocusRing)}
          >
            <Settings2 className="size-[18px]" />
            Settings
          </Link> : null}
          <div className="flex items-center gap-3 rounded-xl bg-sidebar-accent/60 p-3">
            <div className="flex size-9 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">
              {profileName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'U'}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-sidebar-foreground">{profileName}</p>
              <p className="text-xs text-muted-foreground">{profileRole}</p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            className="w-full"
            onClick={handleSignOut}
            disabled={signingOut}
          >
            <LogOut className="size-[18px]" />
            {signingOut ? 'Signing outâ€¦' : 'Sign out'}
          </Button>
        </div>
    </aside>
  );
}
