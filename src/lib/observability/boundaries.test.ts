import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

describe('observability roundtrip-counter boundaries', () => {
  it('module imports only node:async_hooks (plus type-only imports)', () => {
    const source = readFileSync(new URL('./roundtrip-counter.ts', import.meta.url), 'utf8');
    // Allow: import ... from 'node:async_hooks' and type imports. Disallow other value imports.
    const importLines = source.match(/^\s*import\s+.*?from\s+['"][^'"]+['"];?/gm) ?? [];
    expect(importLines.length).toBeGreaterThan(0);
    for (const line of importLines) {
      const isAsyncHooks = line.includes("'node:async_hooks'") || line.includes('"node:async_hooks"');
      expect(isAsyncHooks).toBe(true);
    }
    expect(source).not.toContain("from 'server-only'");
    expect(source).not.toContain("'use client'");
  });

  it('is not imported by any src/app/** file or any client module', () => {
    const srcRoot = path.resolve(import.meta.dirname, '..', '..');
    const appRoot = path.join(srcRoot, 'app');
    const offenders: string[] = [];

    // No src/app/** file may import it.
    if (statSync(appRoot, { throwIfNoEntry: false })) {
      for (const file of walk(appRoot)) {
        if (!/\.(ts|tsx|js|mjs)$/.test(file)) continue;
        const content = readFileSync(file, 'utf8');
        if (content.includes('roundtrip-counter') || content.includes('observability/roundtrip-counter')) {
          offenders.push(path.relative(srcRoot, file));
        }
      }
    }

    // No 'use client' module anywhere in src may import it.
    for (const file of walk(srcRoot)) {
      if (!/\.(ts|tsx|js|mjs)$/.test(file)) continue;
      const content = readFileSync(file, 'utf8');
      if (!/^\s*['"]use client['"]/m.test(content)) continue;
      if (content.includes('roundtrip-counter') || content.includes('observability/roundtrip-counter')) {
        offenders.push(`client:${path.relative(srcRoot, file)}`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
