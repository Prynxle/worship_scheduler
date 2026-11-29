'use client';

import { Sparkles } from 'lucide-react';
import { useSessionUser } from '@/contexts/session-context';
import { EventCalendar } from '@/components/events/event-calendar';

export function EventManager() {
  // SessionGuard resolved identity already. This gate only decides which
  // controls to render; the events API remains authoritative for mutations.
  const user = useSessionUser();
  const canManage = user?.role === 'admin' || user?.role === 'coordinator';

  return (
    <div className="flex flex-col gap-6">
      <section className="relative overflow-hidden rounded-2xl border border-border/70 bg-card p-6 shadow-layered sm:p-8">
        <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-24 size-64 rounded-full bg-primary/10 blur-2xl opacity-70" />
        <div className="relative">
          <div className="mb-3 flex items-center gap-2 text-xs font-medium uppercase tracking-[0.18em] text-primary">
            <Sparkles className="size-3.5" /> Ministry calendar
          </div>
          <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Keep everyone in step.</h2>
          <p className="mt-3 max-w-xl text-sm leading-6 text-muted-foreground sm:text-base">
            One shared rhythm for services, rehearsals, and the moments that make ministry happen.
          </p>
        </div>
      </section>

      <EventCalendar canManage={canManage} />
    </div>
  );
}
