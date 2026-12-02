'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState, type ReactNode } from 'react';

const HeroScene = dynamic(
  () => import('@/components/ui/horizon-hero-scene').then((module) => module.HeroScene),
  { ssr: false },
);

/**
 * Client boundary for the landing page. Only this wrapper hydrates on first
 * load; the Three.js/GSAP scene is a separate lazy chunk. The scene is an
 * enhancement for large, motion-friendly viewports only: phones and tablets
 * (below 1024px) and reduced-motion users keep the server-rendered CSS fallback
 * and never request the WebGL chunk.
 */
export function HeroSceneBoundary({ children }: { children: ReactNode }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [sceneEnabled, setSceneEnabled] = useState(false);

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const desktop = window.matchMedia('(min-width: 1024px)');
    const syncPreference = () => setSceneEnabled(desktop.matches && !reducedMotion.matches);

    syncPreference();
    reducedMotion.addEventListener?.('change', syncPreference);
    desktop.addEventListener?.('change', syncPreference);
    return () => {
      reducedMotion.removeEventListener?.('change', syncPreference);
      desktop.removeEventListener?.('change', syncPreference);
    };
  }, []);

  return (
    <div ref={containerRef} className="hero-container cosmos-style">
      {sceneEnabled ? <HeroScene containerRef={containerRef} /> : null}
      {children}
    </div>
  );
}
