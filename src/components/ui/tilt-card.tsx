'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { cn } from '@/lib/utils';

const MotionTiltCard = dynamic(
  () => import('@/components/ui/tilt-card-motion').then((module) => module.MotionTiltCard),
  { ssr: false },
);

export interface TiltCardProps {
  children: React.ReactNode;
  className?: string;
  /** Max tilt angle in degrees (3-8, default 5) */
  tilt?: number;
  /** Show radial glare overlay on hover */
  glare?: boolean;
  /** Stagger delay in seconds for entrance animation */
  delay?: number;
  /**
   * Set false for cards that contain their own controls. The hover transform
   * makes the surface move under the pointer, and a browser only fires `click`
   * when mousedown and mouseup land on the same element -- otherwise it fires on
   * their common ancestor. A press that lands on a moving card therefore never
   * reaches the button's onClick, even though the button animates its pressed
   * state on mousedown. Passing false keeps the entrance animation and stops the
   * surface from moving once it is interactive.
   */
  interactive?: boolean;
}

/**
 * Static card shell: identical content, width and layout to the motion version,
 * but no 3D transform, glare, or animation code. This is what ships in the
 * server HTML and what coarse-pointer phones and reduced-motion users keep.
 */
function StaticTiltCard({ children, className }: Pick<TiltCardProps, 'children' | 'className'>) {
  return <div className={cn('flex w-full', className)}>{children}</div>;
}

/**
 * TiltCard wraps content in a 3D perspective container.
 *
 * The motion implementation lives in `tilt-card-motion.tsx`, the only module
 * that imports the motion runtime. It is a lazy, client-only chunk loaded after
 * hydration and only for fine, hover-capable pointers without a reduced-motion
 * preference. Every other device gets `StaticTiltCard`, so mobile first-load JS
 * never includes the motion runtime.
 */
export function TiltCard(props: TiltCardProps) {
  // SSR/hydration-safe gate: server render and the client's first hydration
  // render both produce the static shell, so the markup always matches. Only
  // after hydration does the capability check run.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [enhance, setEnhance] = useState(false);

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const hoverCapable = window.matchMedia('(hover: hover) and (pointer: fine)');
    const syncCapabilities = () => setEnhance(hoverCapable.matches && !reducedMotion.matches);

    syncCapabilities();
    reducedMotion.addEventListener?.('change', syncCapabilities);
    hoverCapable.addEventListener?.('change', syncCapabilities);
    return () => {
      reducedMotion.removeEventListener?.('change', syncCapabilities);
      hoverCapable.removeEventListener?.('change', syncCapabilities);
    };
  }, []);

  if (mounted && enhance) {
    return <MotionTiltCard {...props} />;
  }

  return <StaticTiltCard className={props.className}>{props.children}</StaticTiltCard>;
}
