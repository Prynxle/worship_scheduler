import { Availability } from '../types/database';

const AVAILABILITY_TYPES: ReadonlySet<string> = new Set([
  'weekly',
  'date',
  'vacation',
  'temporary_leave',
  'emergency_leave',
  'recurring',
]);

const RANGE_TYPES: ReadonlySet<string> = new Set([
  'vacation',
  'temporary_leave',
  'emergency_leave',
]);

export type AvailabilityInput = {
  type: Availability['type'];
  week_number?: number;
  month?: number;
  year?: number;
  date?: string;
  end_date?: string;
  reason: string;
};

export type AvailabilityValidationResult =
  | { ok: true; value: AvailabilityInput }
  | { ok: false; error: string };

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function normalizeReason(
  body: Record<string, unknown>,
  requireReason: boolean,
): { ok: true; reason: string } | { ok: false; error: string } {
  const raw = stringOrUndefined(body.reason);
  const reason = raw?.trim() ?? '';
  if (requireReason && reason.length === 0) {
    return { ok: false, error: 'A reason is required for each unavailability entry.' };
  }
  return { ok: true, reason };
}

function toInteger(value: unknown): number | undefined {
  if (typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value))) return Number(value);
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  return undefined;
}

export function validateAvailabilityInput(
  body: Record<string, unknown>,
  options: { requireReason?: boolean } = {},
): AvailabilityValidationResult {
  const { type, week_number, date, end_date, month, year } = body;
  const requireReason = options.requireReason === true;
  const reasonResult = normalizeReason(body, requireReason);
  if (!reasonResult.ok) return reasonResult;

  if (typeof type !== 'string' || !AVAILABILITY_TYPES.has(type)) {
    return { ok: false, error: 'A valid availability type is required.' };
  }
  const availabilityType = type as Availability['type'];

  if (availabilityType === 'weekly') {
    const week = toInteger(week_number);
    if (week === undefined || week < 1 || week > 5) {
      return { ok: false, error: 'A week number between 1 and 5 is required for weekly availability.' };
    }
    const monthValue = toInteger(month);
    if (monthValue === undefined || monthValue < 0 || monthValue > 11) {
      return { ok: false, error: 'A month between 0 and 11 is required for weekly availability.' };
    }
    const yearValue = toInteger(year);
    if (yearValue === undefined || yearValue < 2000 || yearValue > 2100) {
      return { ok: false, error: 'A valid year is required for weekly availability.' };
    }
    return {
      ok: true,
      value: {
        type: availabilityType,
        week_number: week,
        month: monthValue,
        year: yearValue,
        reason: reasonResult.reason,
      },
    };
  }

  if (availabilityType === 'date') {
    if (typeof date !== 'string' || Number.isNaN(Date.parse(date))) {
      return { ok: false, error: 'A valid date is required for date availability.' };
    }
    return { ok: true, value: { type: availabilityType, date, reason: reasonResult.reason } };
  }

  if (RANGE_TYPES.has(availabilityType)) {
    const hasStart = typeof date === 'string' && !Number.isNaN(Date.parse(date));
    const hasEnd = typeof end_date === 'string' && !Number.isNaN(Date.parse(end_date));
    if (!hasStart || !hasEnd) {
      return { ok: false, error: 'Valid start and end dates are required for this availability type.' };
    }
    return { ok: true, value: { type: availabilityType, date, end_date, reason: reasonResult.reason } };
  }

  // Recurring availability is represented as a week within an explicit month,
  // matching the scheduler's current recurring-week constraint model.
  const recurringWeek = toInteger(week_number);
  const recurringMonth = toInteger(month);
  const recurringYear = toInteger(year);
  if (recurringWeek === undefined || recurringWeek < 1 || recurringWeek > 5
    || recurringMonth === undefined || recurringMonth < 0 || recurringMonth > 11
    || recurringYear === undefined || recurringYear < 2000 || recurringYear > 2100) {
    return { ok: false, error: 'Recurring availability requires a valid week, month, and year.' };
  }
  return { ok: true, value: { type: availabilityType, week_number: recurringWeek, month: recurringMonth, year: recurringYear, reason: reasonResult.reason } };
}
