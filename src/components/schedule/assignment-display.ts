/**
 * Presentation-only label resolution for the lineup editor.
 *
 * The editor keeps UUIDs in its edit buffer and sends those UUIDs to the save
 * endpoint. This module only turns them into readable text for the controls.
 * Saved snapshots are used as a second source so an assignment that refers to
 * a removed or inactive option still renders a name instead of its raw id.
 */

export interface AssignmentSnapshot {
  member_id: string;
  member_name?: string | null;
  role_id: string;
  role_name?: string | null;
  instrument_id?: string | null;
  instrument_name?: string | null;
}

export interface LabelOption {
  id: string;
  name?: string | null;
  full_name?: string | null;
  status?: 'active' | 'inactive';
}

/**
 * Anything the editor can render as an option: a live member/role/instrument
 * (name or full_name) or a synthetic entry for a saved value (label).
 */
export interface DisplayOption {
  id: string;
  name?: string | null;
  full_name?: string | null;
  label?: string | null;
  status?: 'active' | 'inactive';
}

export interface SelectDisplayItem {
  value: string;
  label: string;
}

export interface AssignmentLabelMaps {
  members: Map<string, string>;
  roles: Map<string, string>;
  instruments: Map<string, string>;
  memberSnapshots: Map<string, string>;
  roleSnapshots: Map<string, string>;
  instrumentSnapshots: Map<string, string>;
}

export interface AssignmentDisplayInput {
  assignments: readonly AssignmentSnapshot[];
  members: readonly LabelOption[];
  roles: readonly LabelOption[];
  instruments: readonly LabelOption[];
}

export interface SyntheticOption {
  id: string;
  label: string;
}

export interface ResolvedAssignmentLabels {
  member: string;
  role: string;
  instrument: string;
}

const FALLBACKS = {
  chooseMember: 'Choose member',
  chooseRole: 'Choose role',
  noInstrument: 'No instrument',
  unknownMember: 'Unknown member',
  unknownRole: 'Unknown role',
  unknownInstrument: 'Unknown instrument',
} as const;

function readable(value: string | null | undefined): string | null {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed || null;
}

function putIfAbsent(map: Map<string, string>, id: string | null | undefined, label: string | null | undefined) {
  const key = readable(id);
  const value = readable(label);
  if (key && value && !map.has(key)) map.set(key, value);
}

export function optionLabel(option: Pick<DisplayOption, 'full_name' | 'name' | 'label' | 'status'>): string {
  const base = readable(option.full_name) ?? readable(option.name) ?? readable(option.label) ?? '';
  // Inactive roster members stay selectable when they are already on the
  // lineup, but the suffix makes the status explicit instead of hiding it.
  return option.status === 'inactive' && base ? `${base} (inactive)` : base;
}

/**
 * Base UI only renders an item label instead of the raw value when the select
 * root receives an `items` structure. Keep the value as the UUID and attach the
 * readable label, so the trigger, typeahead, and selected-item label all agree.
 */
export function toSelectItems(options: readonly DisplayOption[]): SelectDisplayItem[] {
  return options.map((option) => ({ value: option.id, label: optionLabel(option) }));
}

/**
 * A saved value is never a display label. If option/snapshot data is malformed
 * and its "label" is the id itself, treat it as missing and use readable text.
 */
function resolveLabel(
  labels: Map<string, string>,
  snapshots: Map<string, string>,
  id: string,
  fallback: string,
): string {
  const label = labels.get(id) ?? snapshots.get(id);
  return label && label !== id ? label : fallback;
}

export function buildAssignmentLabelMaps({ assignments, members, roles, instruments }: AssignmentDisplayInput): AssignmentLabelMaps {
  const maps: AssignmentLabelMaps = {
    members: new Map(),
    roles: new Map(),
    instruments: new Map(),
    memberSnapshots: new Map(),
    roleSnapshots: new Map(),
    instrumentSnapshots: new Map(),
  };

  for (const option of members) putIfAbsent(maps.members, option.id, optionLabel(option));
  for (const option of roles) putIfAbsent(maps.roles, option.id, optionLabel(option));
  for (const option of instruments) putIfAbsent(maps.instruments, option.id, optionLabel(option));

  for (const assignment of assignments) {
    putIfAbsent(maps.memberSnapshots, assignment.member_id, assignment.member_name);
    putIfAbsent(maps.roleSnapshots, assignment.role_id, assignment.role_name);
    putIfAbsent(maps.instrumentSnapshots, assignment.instrument_id, assignment.instrument_name);
  }

  return maps;
}

export function resolveMemberLabel(value: string | null | undefined, maps: AssignmentLabelMaps): string {
  const id = readable(value);
  if (!id) return FALLBACKS.chooseMember;
  return resolveLabel(maps.members, maps.memberSnapshots, id, FALLBACKS.unknownMember);
}

export function resolveRoleLabel(value: string | null | undefined, maps: AssignmentLabelMaps): string {
  const id = readable(value);
  if (!id) return FALLBACKS.chooseRole;
  return resolveLabel(maps.roles, maps.roleSnapshots, id, FALLBACKS.unknownRole);
}

export function resolveInstrumentLabel(value: string | null | undefined, maps: AssignmentLabelMaps): string {
  const id = readable(value);
  if (!id) return FALLBACKS.noInstrument;
  return resolveLabel(maps.instruments, maps.instrumentSnapshots, id, FALLBACKS.unknownInstrument);
}

export function resolveAssignmentLabels(
  row: { member_id: string; role_id: string; instrument_id: string },
  maps: AssignmentLabelMaps,
): ResolvedAssignmentLabels {
  return {
    member: resolveMemberLabel(row.member_id, maps),
    role: resolveRoleLabel(row.role_id, maps),
    instrument: resolveInstrumentLabel(row.instrument_id, maps),
  };
}

/**
 * Keeps a saved value selectable when it is no longer in the live options.
 * The synthetic option retains the original UUID so the save payload is
 * unchanged; only its visible label is generated here.
 */
export function withCurrentValueOption<T extends { id: string }>(
  options: readonly T[],
  currentValue: string,
  label: string,
): Array<T | SyntheticOption> {
  const id = readable(currentValue);
  if (!id || options.some((option) => option.id === id)) return [...options];
  return [...options, { id, label }];
}
