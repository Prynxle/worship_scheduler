import { cacheLife, cacheTag, revalidateTag } from 'next/cache';
import { getAdminClient } from '@/lib/auth/server';
import type { Instrument, Ministry, Role } from '@/lib/types/database';

/**
 * Cross-request cache for read-heavy church configuration only.
 *
 * Model A: every cached function uses Next 16 'use cache', an explicit short
 * cacheLife profile, and tags derived from the authenticated church id. No
 * client-provided tenant id is accepted here; callers must pass auth.churchId.
 * Mutable scheduling data (members, availability, services, assignments,
 * submissions, workload) is deliberately never read by this module.
 */

const NAMESPACE = 'johia:config';
const CACHE_VERSION = 'v1';

export type ConfigCacheScope =
  | 'church-config'
  | 'ministry-options'
  | 'active-ministries'
  | 'church-settings'
  | 'ministry-roles'
  | 'active-role-ids'
  | 'ministry-rules'
  | 'ministry-instruments';

export const CONFIG_CACHE_ERRORS = {
  ministries: 'Could not load ministries.',
  churches: 'Could not load church settings.',
  roles: 'Could not load roles.',
  instruments: 'Could not load instruments.',
  rules: 'Could not load ministry rules.',
  activeMinistries: 'Could not load active ministries.',
} as const;

type Row = Record<string, unknown>;

export interface CachedChurchConfiguration {
  ministries: Ministry[];
  settings: Record<string, unknown>;
  roles: Role[];
  instruments: Instrument[];
  rules: Row[];
}

export interface CachedMinistryOptions {
  ministries: Array<{ id: string; name: string }>;
  roles: Array<{ id: string; ministry_id: string; name: string }>;
  instruments: Array<{ id: string; ministry_id: string; name: string }>;
}

function identifier(value: string, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Invalid configuration cache ${label}.`);
  }
  return value;
}

export function churchConfigTag(churchId: string): string {
  return `${NAMESPACE}:${CACHE_VERSION}:church:${identifier(churchId, 'church id')}`;
}

export function churchConfigScopeTag(churchId: string, scope: ConfigCacheScope): string {
  return `${churchConfigTag(churchId)}:scope:${scope}`;
}

export function churchConfigMinistryTag(churchId: string, ministryId: string): string {
  return `${churchConfigTag(churchId)}:ministry:${identifier(ministryId, 'ministry id')}`;
}

/** Serializable cache key seed; Next also hashes the function id and arguments. */
export function configCacheKey(scope: ConfigCacheScope, churchId: string, ministryId?: string): string {
  const base = churchConfigScopeTag(churchId, scope);
  return ministryId ? `${base}:ministry:${identifier(ministryId, 'ministry id')}` : base;
}

type CacheCounters = { attempts: number; loads: number; invalidations: number };

const counters: CacheCounters = { attempts: 0, loads: 0, invalidations: 0 };

/** Diagnostic hooks: wrappers record attempts, cached bodies record loads. */
export function recordConfigCacheAttempt(): void {
  counters.attempts += 1;
}

export function recordConfigCacheLoad(): void {
  counters.loads += 1;
}

/**
 * Process-local diagnostics only. `hits` is derived as attempts minus actual
 * cached-function executions; it is not a client-visible metric or a log.
 */
export function getConfigCacheDiagnostics(): Readonly<CacheCounters & { hits: number }> {
  return { ...counters, hits: Math.max(0, counters.attempts - counters.loads) };
}

export function resetConfigCacheDiagnostics(): void {
  counters.attempts = 0;
  counters.loads = 0;
  counters.invalidations = 0;
}

/**
 * Tenant-scoped invalidation primitive. There is no in-app mutation route for
 * ministries, churches, roles, instruments, or ministry_rules today; wire this
 * into a future mutation path after it commits. Route Handlers must use
 * `revalidateTag(tag, 'max')`; `updateTag` is Server-Action-only.
 */
export function invalidateChurchConfigCache(churchId: string, ministryId?: string): void {
  revalidateTag(churchConfigTag(churchId), 'max');
  if (ministryId) revalidateTag(churchConfigMinistryTag(churchId, ministryId), 'max');
  counters.invalidations += 1;
}

function rows(value: unknown): Row[] {
  return Array.isArray(value)
    ? value.filter((item): item is Row => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    : [];
}

function record(value: unknown): Row {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function integer(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;
}

function normalizeMinistry(value: unknown, churchId: string): Ministry | null {
  const row = record(value);
  if (typeof row.id !== 'string' || typeof row.name !== 'string') return null;
  const configRow = record(row.config);
  const config = {
    min_members: integer(configRow.min_members, 1),
    max_members: integer(configRow.max_members, 10),
    requires_leader: configRow.requires_leader === true,
    allows_dual_role: configRow.allows_dual_role === true,
    auto_generate: configRow.auto_generate === true,
  };
  return {
    id: row.id,
    church_id: churchId,
    name: row.name,
    ...(typeof row.description === 'string' ? { description: row.description } : {}),
    config,
    priority: integer(row.priority, 1),
    is_active: row.is_active === true,
    created_at: text(row.created_at) ?? '',
  };
}

function normalizeRole(value: unknown): Role | null {
  const row = record(value);
  if (typeof row.id !== 'string' || typeof row.ministry_id !== 'string' || typeof row.name !== 'string') return null;
  const min_required = integer(row.min_required, 0);
  return {
    id: row.id,
    ministry_id: row.ministry_id,
    name: row.name,
    ...(typeof row.description === 'string' ? { description: row.description } : {}),
    min_required,
    max_allowed: Math.max(min_required, integer(row.max_allowed, 10)),
    priority: integer(row.priority, 1),
    is_active: row.is_active === true,
    created_at: text(row.created_at) ?? '',
  };
}

function normalizeInstrument(value: unknown): Instrument | null {
  const row = record(value);
  if (typeof row.id !== 'string' || typeof row.ministry_id !== 'string' || typeof row.name !== 'string') return null;
  const min_count = integer(row.min_count, 1);
  return {
    id: row.id,
    ministry_id: row.ministry_id,
    name: row.name,
    ...(typeof row.description === 'string' ? { description: row.description } : {}),
    is_required: row.is_required === true,
    min_count,
    max_count: Math.max(min_count, integer(row.max_count, 1)),
    slot_counts: row.slot_counts === true,
    created_at: text(row.created_at) ?? '',
  };
}

async function loadChurchConfiguration(key: string, churchId: string): Promise<CachedChurchConfiguration> {
  'use cache';
  cacheLife('minutes');
  cacheTag(key, churchConfigTag(churchId), churchConfigScopeTag(churchId, 'church-config'));
  recordConfigCacheLoad();

  const admin = getAdminClient();
  const [{ data: ministryRows, error: ministriesError }, { data: church, error: churchError }] = await Promise.all([
    admin.from('ministries').select('*').eq('church_id', churchId).order('priority', { ascending: true }),
    admin.from('churches').select('settings').eq('id', churchId).maybeSingle(),
  ]);
  if (ministriesError) throw new Error(CONFIG_CACHE_ERRORS.ministries);
  if (churchError) throw new Error(CONFIG_CACHE_ERRORS.churches);

  const ministries = rows(ministryRows)
    .map((row) => normalizeMinistry(row, churchId))
    .filter((ministry): ministry is Ministry => ministry !== null);
  const settings = record(church?.settings);
  if (ministries.length === 0) return { ministries, settings, roles: [], instruments: [], rules: [] };

  // Leaf config tables have no church_id column. Their ministry_id filter is
  // derived exclusively from the authenticated church's ministries.
  const ministryIds = ministries.map(({ id }) => id);
  const [{ data: roleRows, error: rolesError }, { data: instrumentRows, error: instrumentsError }, { data: ruleRows, error: rulesError }] = await Promise.all([
    admin.from('roles').select('*').in('ministry_id', ministryIds).order('priority', { ascending: true }),
    admin.from('instruments').select('*').in('ministry_id', ministryIds).order('name', { ascending: true }),
    admin.from('ministry_rules').select('*').in('ministry_id', ministryIds),
  ]);
  if (rolesError) throw new Error(CONFIG_CACHE_ERRORS.roles);
  if (instrumentsError) throw new Error(CONFIG_CACHE_ERRORS.instruments);
  if (rulesError) throw new Error(CONFIG_CACHE_ERRORS.rules);

  return {
    ministries,
    settings,
    roles: rows(roleRows).map(normalizeRole).filter((role): role is Role => role !== null),
    instruments: rows(instrumentRows).map(normalizeInstrument).filter((instrument): instrument is Instrument => instrument !== null),
    rules: rows(ruleRows),
  };
}

export async function getCachedChurchConfiguration(churchId: string): Promise<CachedChurchConfiguration> {
  recordConfigCacheAttempt();
  return loadChurchConfiguration(configCacheKey('church-config', churchId), churchId);
}

async function loadMinistryOptions(key: string, churchId: string): Promise<CachedMinistryOptions> {
  'use cache';
  cacheLife('minutes');
  cacheTag(key, churchConfigTag(churchId), churchConfigScopeTag(churchId, 'ministry-options'));
  recordConfigCacheLoad();

  const admin = getAdminClient();
  const { data: ministryRows, error: ministriesError } = await admin
    .from('ministries')
    .select('id, name')
    .eq('church_id', churchId)
    .order('name');
  if (ministriesError) throw new Error(CONFIG_CACHE_ERRORS.ministries);

  const ministries = rows(ministryRows).flatMap((row) => {
    const id = text(row.id);
    const name = text(row.name);
    return id && name ? [{ id, name }] : [];
  });
  if (ministries.length === 0) return { ministries, roles: [], instruments: [] };

  const ministryIds = ministries.map(({ id }) => id);
  const [{ data: roleRows, error: rolesError }, { data: instrumentRows, error: instrumentsError }] = await Promise.all([
    admin.from('roles').select('id, ministry_id, name, is_active').in('ministry_id', ministryIds).eq('is_active', true).order('name'),
    admin.from('instruments').select('id, ministry_id, name').in('ministry_id', ministryIds).order('name'),
  ]);
  if (rolesError) throw new Error(CONFIG_CACHE_ERRORS.roles);
  if (instrumentsError) throw new Error(CONFIG_CACHE_ERRORS.instruments);

  return {
    ministries,
    roles: rows(roleRows).flatMap((row) => {
      const id = text(row.id);
      const ministryId = text(row.ministry_id);
      const name = text(row.name);
      return row.is_active === true && id && ministryId && name ? [{ id, ministry_id: ministryId, name }] : [];
    }),
    instruments: rows(instrumentRows).flatMap((row) => {
      const id = text(row.id);
      const ministryId = text(row.ministry_id);
      const name = text(row.name);
      return id && ministryId && name ? [{ id, ministry_id: ministryId, name }] : [];
    }),
  };
}

export async function getCachedMinistryOptions(churchId: string): Promise<CachedMinistryOptions> {
  recordConfigCacheAttempt();
  return loadMinistryOptions(configCacheKey('ministry-options', churchId), churchId);
}

async function loadActiveMinistries(key: string, churchId: string): Promise<Ministry[]> {
  'use cache';
  cacheLife('minutes');
  cacheTag(key, churchConfigTag(churchId), churchConfigScopeTag(churchId, 'active-ministries'));
  recordConfigCacheLoad();

  const admin = getAdminClient();
  const { data, error } = await admin
    .from('ministries')
    .select('*')
    .eq('church_id', churchId)
    .eq('is_active', true)
    .order('priority', { ascending: true });
  if (error) throw new Error(CONFIG_CACHE_ERRORS.activeMinistries);
  return rows(data).map((row) => normalizeMinistry(row, churchId)).filter((ministry): ministry is Ministry => ministry !== null);
}

export async function getCachedActiveMinistries(churchId: string): Promise<Ministry[]> {
  recordConfigCacheAttempt();
  return loadActiveMinistries(configCacheKey('active-ministries', churchId), churchId);
}

async function assertChurchMinistry(churchId: string, ministryId: string): Promise<void> {
  // Reuses the church-scoped active list already used by the callers, so a
  // client-supplied ministry id cannot reach a leaf table unvalidated.
  const ministries = await getCachedActiveMinistries(churchId);
  if (!ministries.some((ministry) => ministry.id === ministryId)) {
    throw new Error('No active ministry is configured for this church.');
  }
}

async function loadChurchSettings(key: string, churchId: string): Promise<Record<string, unknown>> {
  'use cache';
  cacheLife('minutes');
  cacheTag(key, churchConfigTag(churchId), churchConfigScopeTag(churchId, 'church-settings'));
  recordConfigCacheLoad();

  const admin = getAdminClient();
  const { data, error } = await admin.from('churches').select('settings').eq('id', churchId).maybeSingle();
  if (error) throw new Error(CONFIG_CACHE_ERRORS.churches);
  return record(data?.settings);
}

export async function getCachedChurchSettings(churchId: string): Promise<Record<string, unknown>> {
  recordConfigCacheAttempt();
  return loadChurchSettings(configCacheKey('church-settings', churchId), churchId);
}

async function loadMinistryRoles(key: string, churchId: string, ministryId: string): Promise<Role[]> {
  'use cache';
  cacheLife('minutes');
  cacheTag(
    key,
    churchConfigTag(churchId),
    churchConfigScopeTag(churchId, 'ministry-roles'),
    churchConfigMinistryTag(churchId, ministryId),
  );
  recordConfigCacheLoad();
  await assertChurchMinistry(churchId, ministryId);

  const admin = getAdminClient();
  const { data, error } = await admin
    .from('roles')
    .select('*')
    .eq('ministry_id', ministryId)
    .order('priority', { ascending: true });
  if (error) throw new Error(CONFIG_CACHE_ERRORS.roles);
  return rows(data).map(normalizeRole).filter((role): role is Role => role !== null);
}

export async function getCachedMinistryRoles(churchId: string, ministryId: string): Promise<Role[]> {
  recordConfigCacheAttempt();
  return loadMinistryRoles(configCacheKey('ministry-roles', churchId, ministryId), churchId, ministryId);
}

async function loadActiveRoleIds(key: string, churchId: string, ministryId: string): Promise<string[]> {
  'use cache';
  cacheLife('minutes');
  cacheTag(
    key,
    churchConfigTag(churchId),
    churchConfigScopeTag(churchId, 'active-role-ids'),
    churchConfigMinistryTag(churchId, ministryId),
  );
  recordConfigCacheLoad();
  // getCachedMinistryRoles performs the church-owned ministry verification.
  const roles = await getCachedMinistryRoles(churchId, ministryId);
  return roles.filter((role) => role.is_active).map((role) => role.id);
}

export async function getCachedActiveRoleIds(churchId: string, ministryId: string): Promise<string[]> {
  recordConfigCacheAttempt();
  return loadActiveRoleIds(configCacheKey('active-role-ids', churchId, ministryId), churchId, ministryId);
}

async function loadMinistryRules(key: string, churchId: string, ministryId: string): Promise<Row[]> {
  'use cache';
  cacheLife('minutes');
  cacheTag(
    key,
    churchConfigTag(churchId),
    churchConfigScopeTag(churchId, 'ministry-rules'),
    churchConfigMinistryTag(churchId, ministryId),
  );
  recordConfigCacheLoad();
  await assertChurchMinistry(churchId, ministryId);

  const admin = getAdminClient();
  const { data, error } = await admin.from('ministry_rules').select('*').eq('ministry_id', ministryId);
  if (error) throw new Error(CONFIG_CACHE_ERRORS.rules);
  return rows(data);
}

export async function getCachedMinistryRules(churchId: string, ministryId: string): Promise<Row[]> {
  recordConfigCacheAttempt();
  return loadMinistryRules(configCacheKey('ministry-rules', churchId, ministryId), churchId, ministryId);
}

async function loadMinistryInstruments(key: string, churchId: string, ministryId: string): Promise<Instrument[]> {
  'use cache';
  cacheLife('minutes');
  cacheTag(
    key,
    churchConfigTag(churchId),
    churchConfigScopeTag(churchId, 'ministry-instruments'),
    churchConfigMinistryTag(churchId, ministryId),
  );
  recordConfigCacheLoad();
  await assertChurchMinistry(churchId, ministryId);

  const admin = getAdminClient();
  const { data, error } = await admin
    .from('instruments')
    .select('*')
    .eq('ministry_id', ministryId)
    .order('name', { ascending: true });
  if (error) throw new Error(CONFIG_CACHE_ERRORS.instruments);
  return rows(data).map(normalizeInstrument).filter((instrument): instrument is Instrument => instrument !== null);
}

export async function getCachedMinistryInstruments(churchId: string, ministryId: string): Promise<Instrument[]> {
  recordConfigCacheAttempt();
  return loadMinistryInstruments(configCacheKey('ministry-instruments', churchId, ministryId), churchId, ministryId);
}
