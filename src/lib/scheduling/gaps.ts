import type { ScheduleAssignment, ServiceActiveOverrides } from '../types/database';
import type { ScheduleContext, UnfilledPosition, ValidationResult } from '../types/scheduling';
import {
  backupRuleNumbers,
  isBackupAssignment,
  isDevotionAssignment,
  minSlotsFor,
  requiredInstruments,
  requiredPositions,
} from './required-roles';

/**
 * The WRITE-side gap authority: given a service's assignments, which ministry
 * positions are unfilled, and which validation findings a coordinator is
 * licensed to override.
 *
 * `unfilledFrom` is the pure computation; `unfilledPositionsForService` is the
 * caller-facing entry point every lifecycle surface uses, because it also
 * honours the recorded coordinator-wide licence. A surface that recomputes gaps
 * for a service the coordinator has explicitly overridden must disclose no gap
 * rows: the override is the coordinator's recorded decision that the service is
 * complete. The narrower `availability` / `instrument_qualification` licences
 * change nothing here — they never suppress an unfilled position.
 *
 * This is deliberately not the read path. `GET /api/schedule` serves the
 * persisted `services.unfilled_positions` column, so the editor shows exactly
 * what the last write computed. Two authorities on the read path would mean two
 * answers, and the second one would recompute against a context the client does
 * not have.
 *
 * Everything here is pure so the invariant is unit-testable without a database.
 */

const LEADER_ROLE_NAME = 'Worship Leader';
const BACKUP_ROLE_NAME = 'Backup';
const DEVOTION_ROLE_NAME = 'Devotion';

function gap(overrides: Omit<UnfilledPosition, 'eligible_candidates' | 'rejected_candidates'>): UnfilledPosition {
  // A recomputed gap has no solve-time search history to report, so the
  // rejection arrays are empty. That is the honest value: this gap was found by
  // reading a lineup, not by exhausting a candidate pool, and inventing a reason
  // here would be a fabricated explanation a coordinator acts on.
  return { ...overrides, eligible_candidates: [], rejected_candidates: [] };
}

/**
 * Recompute the unfilled positions for ONE service from its assignments.
 *
 * Driven by `requiredPositions` so a manual edit can never produce a gap list
 * describing a different set of positions than the generator tried to fill.
 *
 * This is the pure computation and knows nothing about coordinator licences.
 * Callers that are deciding whether to REPORT gaps for a service must use
 * `unfilledPositionsForService`.
 */
export function unfilledFrom(context: ScheduleContext, assignments: ScheduleAssignment[]): UnfilledPosition[] {
  const service = context.service;
  const base = { service_id: service.id, week_number: service.week_number, date: service.date };
  const gaps: UnfilledPosition[] = [];

  if (!assignments.some((assignment) => assignment.is_leader)) {
    gaps.push(gap({ ...base, role_name: LEADER_ROLE_NAME, required_slots: 1, message: `No worship leader assigned for week ${service.week_number}.` }));
  }
  const { min } = backupRuleNumbers(context);
  const backupCount = assignments.filter((assignment) => isBackupAssignment(assignment, context.all_members)).length;
  if (backupCount < min) {
    gaps.push(gap({ ...base, role_name: BACKUP_ROLE_NAME, required_slots: min - backupCount, message: `Only ${backupCount} of ${min} backup singers assigned for week ${service.week_number}.` }));
  }
  const hasDevotionPosition = requiredPositions(context).some((position) => position.kind === 'devotion');
  if (hasDevotionPosition && !assignments.some(isDevotionAssignment)) {
    gaps.push(gap({ ...base, role_name: DEVOTION_ROLE_NAME, required_slots: 1, message: `Required Devotion role is not assigned for week ${service.week_number}.` }));
  }
  for (const instrument of requiredInstruments(context)) {
    // COUNT-based only when the catalogue row opted in. `minSlotsFor` returns 1
    // for every row without `slot_counts = true`, and `0 assigned < 1` is the
    // historical presence test, so a flag-off instrument's gap is the same row,
    // the same `required_slots`, and the same message it has always been.
    const required = minSlotsFor(instrument);
    const assigned = assignments.filter((assignment) => assignment.instrument_id === instrument.id).length;
    if (assigned < required) {
      gaps.push(gap({
        ...base,
        role_name: instrument.name,
        required_slots: Math.max(1, required - assigned),
        message: required <= 1
          ? `Required ${instrument.name} is not assigned for week ${service.week_number}.`
          : `Only ${assigned} of ${required} ${instrument.name} assigned for week ${service.week_number}.`,
      }));
    }
  }
  return gaps;
}

/**
 * The caller-facing gap authority: the unfilled positions to REPORT for a
 * service, after its recorded licences are taken into account.
 *
 * ONLY the explicit coordinator-wide licence suppresses gaps. The narrow
 * `availability` / `instrument_qualification` licences do not: they downgrade
 * their matching finding, they never make an unfilled position disappear.
 */
export function unfilledPositionsForService(
  context: ScheduleContext,
  assignments: ScheduleAssignment[],
  overrides: ServiceActiveOverrides | undefined,
): UnfilledPosition[] {
  return overrides?.coordinator_override === true ? [] : unfilledFrom(context, assignments);
}

/**
 * The narrow override axes. The coordinator-wide override is handled explicitly
 * by `applyOverrides` before these axis-specific licenses.
 */
const OVERRIDE_TARGETS = {
  availability: 'availability',
  instrument_qualification: 'instrument_qualification',
} as const;

export type OverrideAxis = keyof typeof OVERRIDE_TARGETS;

export interface OverrideOutcome {
  results: ValidationResult[];
  /** The `check` names actually downgraded, for the audit payload. */
  overridden_checks: string[];
}

/**
 * Apply per-service coordinator licenses to validation results. The explicit
 * coordinator-wide license clears every finding; narrower legacy licenses only
 * downgrade their matching critical checks.
 */
export function applyOverrides(results: ValidationResult[], overrides: ServiceActiveOverrides | undefined): OverrideOutcome {
  if (!overrides) return { results, overridden_checks: [] };
  if (overrides.coordinator_override === true) {
    return { results: [], overridden_checks: [...new Set(results.map((result) => result.check))] };
  }
  const licensed = new Set<OverrideAxis>(Object.keys(overrides).filter((axis): axis is OverrideAxis =>
    Object.prototype.hasOwnProperty.call(OVERRIDE_TARGETS, axis) && overrides[axis as OverrideAxis] === true));
  if (licensed.size === 0) return { results, overridden_checks: [] };

  const overridden_checks: string[] = [];
  const applied = results.map((result) => {
    const axis = [...licensed].find((candidate) => OVERRIDE_TARGETS[candidate] === result.check);
    // Only the two checks, and only while they are still blocking.
    if (!axis || result.severity !== 'critical') return result;
    if (!overridden_checks.includes(axis)) overridden_checks.push(axis);
    return { ...result, severity: 'warning' as const, deferred_until: 'publish' as const, recommendation: `${result.recommendation ?? ''} (coordinator override: ${axis})`.trim() };
  });
  return { results: applied, overridden_checks };
}

/** True when the service carries at least one active override licence. */
export function hasActiveOverrides(overrides: ServiceActiveOverrides | undefined): boolean {
  return Object.values(overrides ?? {}).some((value) => value === true);
}
