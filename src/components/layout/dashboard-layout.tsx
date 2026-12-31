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

  // Staff dashboard shells scroll `main` internally; lock document scroll so
  // the shared root body does not add a second scrollbar. The member workspace
  // keeps document scrolling for its long mobile form.
  // `hidden` is the fallback; `clip` also blocks programmatic/focus-driven root
  // scrolling that would otherwise displace the shell and leave a blank gap.
  useEffect(() => {
    // The member workspace is a long mobile form. Let the document own its
    // scroll position so focusing a service-week checkbox cannot move a nested
    // scroller independently of the visible mobile viewport.
    if (pathname === '/member') return;

    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    const prevHtmlOverscrollBehavior = html.style.overscrollBehavior;
    const prevBodyOverscrollBehavior = body.style.overscrollBehavior;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    if (typeof CSS !== 'undefined' && CSS.supports('overflow', 'clip')) {
      html.style.overflow = 'clip';
      body.style.overflow = 'clip';
    }
    html.style.overscrollBehavior = 'none';
    body.style.overscrollBehavior = 'none';
    return () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
      html.style.overscrollBehavior = prevHtmlOverscrollBehavior;
      body.style.overscrollBehavior = prevBodyOverscrollBehavior;
    };
  }, [pathname]);

  // The member workspace is a single self-contained page: the sidebar only ever
  // offered "My workspace" there, so it is dropped along with its mobile sheet,
  // and the header's sign-out button replaces the sidebar's. Staff shells keep
  // the full navigation.
  const standalone = pathname === '/member';

  return (
    // Staff shells stay pinned to the viewport and use `main` for scrolling.
    // The standalone member shell stays in document flow, avoiding the clipped
    // nested-scroller behavior on mobile when a service-week checkbox receives
    // focus. The landing page keeps its own document scroll as well.
    <div
      data-dashboard-shell={standalone ? 'document-scroll' : 'contained-scroll'}
      className={standalone
        ? 'flex min-h-dvh w-full flex-col bg-background'
        : 'fixed inset-0 flex h-dvh w-full overflow-hidden bg-background'}
    >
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
      <div className={standalone
        ? 'flex min-w-0 flex-1 flex-col'
        : 'flex min-w-0 flex-1 flex-col overflow-hidden'}>
        <Header
          title={title}
          subtitle={subtitle}
          onMenuClick={standalone ? undefined : () => setSidebarOpen(true)}
          menuExpanded={sidebarOpen}
          menuControlsId="mobile-navigation"
          menuButtonRef={menuButtonRef}
        />
        <main className={standalone
          ? 'flex-1 bg-background px-4 pt-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-8 lg:px-8'
          : 'min-h-0 flex-1 overflow-x-clip overflow-y-auto bg-background px-4 pt-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-8 lg:px-8'}>
          <div className="mx-auto w-full max-w-[1440px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
