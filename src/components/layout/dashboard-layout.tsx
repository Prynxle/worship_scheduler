'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Sidebar } from './sidebar';
import { Header } from './header';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';

interface DashboardLayoutProps {
  children: React.ReactNode;
  title: string;
  subtitle?: string;
}

export function DashboardLayout({ children, title, subtitle }: DashboardLayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();

  // Nav links navigate without touching the sheet's close control, so the
  // drawer would otherwise stay open over the page that was just opened.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- navigation is an external event; the open drawer must follow it.
    setSidebarOpen(false);
  }, [pathname]);

  // The dashboard shell scrolls `main` internally; lock document scroll so the
  // root body (shared with the landing page) does not add an outer page scrollbar.
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    return () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
    };
  }, []);

  // The member workspace is a single self-contained page: the sidebar only ever
  // offered "My workspace" there, so it is dropped along with its mobile sheet,
  // and the header's sign-out button replaces the sidebar's. Staff shells keep
  // the full navigation.
  const standalone = pathname === '/member';

  return (
    // h-dvh pins the shell to the dynamic viewport so `main` scrolls internally
    // regardless of the root body's scroll behavior (the landing page must
    // scroll the document; the dashboard must not). dvh also tracks mobile
    // browser chrome, avoiding the bottom overflow 100vh causes.
    <div data-dashboard-shell className="flex h-dvh overflow-hidden bg-background">
      {!standalone && (
        <>
          <div className="hidden lg:flex">
            <Sidebar />
          </div>
          <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
            {/* The primitive's data-[side=left]:w-3/4 outranks a plain width
                utility, so the drawer width is repeated as a data variant. */}
            <SheetContent
              id="mobile-navigation"
              side="left"
              className="w-[280px] max-w-[calc(100vw-2.5rem)] border-sidebar-border bg-sidebar p-0 data-[side=left]:w-[280px] data-[side=left]:max-w-[calc(100vw-2.5rem)]"
              finalFocus={menuButtonRef}
            >
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <Sidebar />
            </SheetContent>
          </Sheet>
        </>
      )}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Header
          title={title}
          subtitle={subtitle}
          onMenuClick={standalone ? undefined : () => setSidebarOpen(true)}
          menuExpanded={sidebarOpen}
          menuControlsId="mobile-navigation"
          menuButtonRef={menuButtonRef}
        />
        <main className="flex-1 overflow-x-clip overflow-y-auto bg-background px-4 pt-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-8 lg:px-8">
          <div className="mx-auto w-full max-w-[1440px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
