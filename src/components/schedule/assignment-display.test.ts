import { describe, expect, it } from 'vitest';
import {
  buildAssignmentLabelMaps,
  optionLabel,
  resolveAssignmentLabels,
  resolveInstrumentLabel,
  resolveMemberLabel,
  resolveRoleLabel,
  toSelectItems,
  withCurrentValueOption,
} from './assignment-display';

const context = {
  assignments: [
    {
      member_id: 'm-valid',
      member_name: 'Old Member Name',
      role_id: 'r-valid',
      role_name: 'Old Role Name',
      instrument_id: 'i-valid',
      instrument_name: 'Old Instrument Name',
    },
    {
      member_id: 'm-snapshot',
      member_name: 'Snapshot Member',
      role_id: 'r-snapshot',
      role_name: 'Snapshot Role',
      instrument_id: 'i-snapshot',
      instrument_name: 'Snapshot Instrument',
    },
    {
      member_id: 'm-unknown',
      member_name: '',
      role_id: 'r-unknown',
      role_name: '',
      instrument_id: 'i-unknown',
      instrument_name: '',
    },
  ],
  members: [{ id: 'm-valid', full_name: 'Jane Doe' }],
  roles: [{ id: 'r-valid', name: 'Backup Singer' }],
  instruments: [{ id: 'i-valid', name: 'Acoustic Guitar' }],
};

describe('assignment display labels', () => {
  const maps = buildAssignmentLabelMaps(context);

  it('prefers current option names over saved snapshots', () => {
    expect(resolveMemberLabel('m-valid', maps)).toBe('Jane Doe');
    expect(resolveRoleLabel('r-valid', maps)).toBe('Backup Singer');
    expect(resolveInstrumentLabel('i-valid', maps)).toBe('Acoustic Guitar');
    expect(resolveAssignmentLabels({ member_id: 'm-valid', role_id: 'r-valid', instrument_id: 'i-valid' }, maps)).toEqual({
      member: 'Jane Doe',
      role: 'Backup Singer',
      instrument: 'Acoustic Guitar',
    });
  });

  it('uses the saved snapshot when the option is no longer available', () => {
    expect(resolveMemberLabel('m-snapshot', maps)).toBe('Snapshot Member');
    expect(resolveRoleLabel('r-snapshot', maps)).toBe('Snapshot Role');
    expect(resolveInstrumentLabel('i-snapshot', maps)).toBe('Snapshot Instrument');
  });

  it('falls back to readable text when no label exists', () => {
    expect(resolveMemberLabel('m-unknown', maps)).toBe('Unknown member');
    expect(resolveRoleLabel('r-unknown', maps)).toBe('Unknown role');
    expect(resolveInstrumentLabel('i-unknown', maps)).toBe('Unknown instrument');
  });

  it('uses readable placeholders for empty values', () => {
    expect(resolveMemberLabel('', maps)).toBe('Choose member');
    expect(resolveRoleLabel(null, maps)).toBe('Choose role');
    expect(resolveInstrumentLabel('', maps)).toBe('No instrument');
  });

  it('adds a synthetic option only for a missing current value', () => {
    expect(withCurrentValueOption(context.members, 'm-valid', 'Jane Doe')).toEqual(context.members);
    expect(withCurrentValueOption(context.members, '', 'Choose member')).toEqual(context.members);
    expect(withCurrentValueOption(context.members, 'm-unknown', 'Unknown member')).toEqual([
      { id: 'm-valid', full_name: 'Jane Doe' },
      { id: 'm-unknown', label: 'Unknown member' },
    ]);
  });

  it('builds the value/label pairs Base UI uses instead of stringifying the value', () => {
    expect(toSelectItems([
      { id: 'm-valid', full_name: 'Jane Doe' },
      { id: 'm-unknown', label: 'Unknown member' },
    ])).toEqual([
      { value: 'm-valid', label: 'Jane Doe' },
      { value: 'm-unknown', label: 'Unknown member' },
    ]);
  });

  it('marks inactive members while keeping their id as the value', () => {
    expect(optionLabel({ id: 'm-valid', full_name: 'Jane Doe', status: 'inactive' })).toBe('Jane Doe (inactive)');
    expect(optionLabel({ id: 'm-empty', full_name: '   ', status: 'inactive' })).toBe('');
    expect(toSelectItems([{ id: 'm-valid', full_name: 'Jane Doe', status: 'inactive' }])).toEqual([
      { value: 'm-valid', label: 'Jane Doe (inactive)' },
    ]);
  });
});

describe('assignment display labels when data contains raw ids', () => {
  const rawId = '11111111-1111-1111-1111-111111111111';
  const maps = buildAssignmentLabelMaps({
    assignments: [{ member_id: rawId, member_name: rawId, role_id: rawId, role_name: rawId, instrument_id: rawId, instrument_name: rawId }],
    members: [{ id: rawId, full_name: rawId }],
    roles: [{ id: rawId, name: rawId }],
    instruments: [{ id: rawId, name: rawId }],
  });

  it('never returns the id itself as a label', () => {
    expect(resolveMemberLabel(rawId, maps)).toBe('Unknown member');
    expect(resolveRoleLabel(rawId, maps)).toBe('Unknown role');
    expect(resolveInstrumentLabel(rawId, maps)).toBe('Unknown instrument');
  });
});
