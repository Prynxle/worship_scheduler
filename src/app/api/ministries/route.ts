import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth/server';
import { getCachedChurchConfiguration } from '@/lib/cache/config-cache';
import { normalizeMinistryRules, resolveEffectiveBackupRange, type MinistryRuleDefaults } from '@/lib/ministries/rules';
import type { MinistryWithConfiguration } from '@/lib/ministries/types';

function integer(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;
}

function settingsDefaults(value: unknown): MinistryRuleDefaults {
  const settings = value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    min_backup: integer(settings.default_min_backup_singers, 3),
    max_backup: integer(settings.default_max_backup_singers, 5),
    max_monthly: integer(settings.default_max_monthly_assignments, 3),
  };
}

export async function GET(request: NextRequest) {
  const auth = await requireStaff(request);
  if (auth instanceof Response) return auth;

  let configuration;
  try {
    configuration = await getCachedChurchConfiguration(auth.churchId);
  } catch {
    return NextResponse.json({ error: 'Could not load ministry configuration.' }, { status: 500 });
  }

  const defaults = settingsDefaults(configuration.settings);
  const response: MinistryWithConfiguration[] = configuration.ministries.map((ministry) => {
    const rules = normalizeMinistryRules(
      configuration.rules.filter((rule) => rule.ministry_id === ministry.id),
      defaults,
    );
    return {
      ...ministry,
      roles: configuration.roles.filter((role) => role.ministry_id === ministry.id),
      instruments: configuration.instruments.filter((instrument) => instrument.ministry_id === ministry.id),
      rules,
      effective_backup_range: resolveEffectiveBackupRange(rules, defaults),
    };
  });

  return NextResponse.json({ ministries: response });
}
