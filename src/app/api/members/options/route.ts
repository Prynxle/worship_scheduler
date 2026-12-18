import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth/server';
import { CONFIG_CACHE_ERRORS, getCachedMinistryOptions } from '@/lib/cache/config-cache';

/**
 * Roles and instruments for the authenticated church, used to populate the
 * Add Member pickers. Both tables are tenant-owned through
 * `ministries.church_id`, so the church scope is applied at the ministry join
 * rather than on the leaf table. Configuration is served from the shared
 * tenant-scoped config cache; API responses remain uncached.
 */
export async function GET(request: NextRequest) {
  const auth = await requireStaff(request);
  if (auth instanceof Response) return auth;

  let configuration;
  try {
    configuration = await getCachedMinistryOptions(auth.churchId);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const mapped = message === CONFIG_CACHE_ERRORS.roles
      ? 'Could not load roles.'
      : message === CONFIG_CACHE_ERRORS.instruments
        ? 'Could not load instruments.'
        : 'Could not load ministries.';
    return NextResponse.json({ error: mapped }, { status: 500 });
  }

  if (configuration.ministries.length === 0) {
    return NextResponse.json({ roles: [], instruments: [] });
  }

  const ministryName = new Map(configuration.ministries.map((ministry) => [ministry.id, ministry.name]));

  return NextResponse.json({
    roles: configuration.roles.map((role) => ({ ...role, ministry_name: ministryName.get(role.ministry_id) ?? null })),
    instruments: configuration.instruments.map((instrument) => ({
      ...instrument,
      ministry_name: ministryName.get(instrument.ministry_id) ?? null,
    })),
  });
}
