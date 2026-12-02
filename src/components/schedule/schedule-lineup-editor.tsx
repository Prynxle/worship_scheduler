'use client';

import { useEffect, useState } from 'react';
import { getSupabaseClient } from '@/lib/supabase/client';
import { isBackupRoleName, isDevotionRoleName, isInstrumentalistRoleName, isWorshipLeaderRoleName } from '@/lib/scheduling/role-classifier';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Plus, Trash2 } from 'lucide-react';

export interface EditableAssignment {
  id: string;
  member_id: string;
  member_name: string;
  role_id: string;
  role_name: string;
  instrument_id: string | null;
  instrument_name: string | null;
  is_leader: boolean;
  is_devotion?: boolean;
}

export interface AssignmentOption {
  id: string;
  full_name?: string;
  name?: string;
}

/**
 * The coordinator override surface, mirrored from the server allowlist.
 *
 * The coordinator-wide option is an audited, per-service authorization to
 * bypass every scheduling check. The two narrower options remain for existing
 * workflows and previously recorded licenses.
 */
const OVERRIDE_AXES = [
  { key: 'coordinator_override' as const, label: 'Override all scheduling checks', detail: 'Allows this service to be saved and published despite any scheduling conflicts. A reason is required and recorded.' },
  { key: 'availability' as const, label: "Override a member's availability", detail: 'Permits assigning someone marked unavailable for this week.' },
  { key: 'instrument_qualification' as const, label: "Override an instrument skill check", detail: 'Permits assigning someone with no recorded skill for that instrument.' },
];

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  serviceId: string;
  scheduleVersion: number;
  assignments: EditableAssignment[];
  members: Array<{ id: string; full_name: string; status: 'active' | 'inactive' }>;
  roles: AssignmentOption[];
  instruments: AssignmentOption[];
  /** Licences already recorded on this service, so the dialog shows live state. */
  activeOverrides?: { coordinator_override?: boolean; availability?: boolean; instrument_qualification?: boolean };
  onSaved: () => void;
}

type EditRow = { key: string; member_id: string; role_id: string; instrument_id: string; is_leader: boolean; is_devotion: boolean };
type OverrideState = { coordinator_override: boolean; availability: boolean; instrument_qualification: boolean };

export function ScheduleLineupEditor({ open, onOpenChange, serviceId, scheduleVersion, assignments, members, roles, instruments, activeOverrides, onSaved }: Props) {
  // Preserve labels for assignments whose members are missing from the current
  // roster query (for example, an inactive member already on the lineup).
  const memberOptions = [...members];
  for (const assignment of assignments) {
    if (!memberOptions.some((member) => member.id === assignment.member_id)) {
      memberOptions.push({ id: assignment.member_id, full_name: assignment.member_name, status: 'inactive' });
    }
  }
  const roleOptions = [...roles];
  for (const assignment of assignments) {
    if (!roleOptions.some((role) => role.id === assignment.role_id)) {
      roleOptions.push({ id: assignment.role_id, name: assignment.role_name });
    }
  }
  const instrumentOptions = [...instruments];
  for (const assignment of assignments) {
    if (assignment.instrument_id && !instrumentOptions.some((instrument) => instrument.id === assignment.instrument_id)) {
      instrumentOptions.push({ id: assignment.instrument_id, name: assignment.instrument_name ?? 'Unknown instrument' });
    }
  }
  const [rows, setRows] = useState<EditRow[]>([]);
  const [originalRows, setOriginalRows] = useState('[]');
  const [overrides, setOverrides] = useState<OverrideState>({ coordinator_override: false, availability: false, instrument_qualification: false });
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Initialize the local edit buffer from the selected service whenever it opens.
  useEffect(() => {
    if (!open) return;
    const initialRows = assignments.map((item, index) => ({ key: `${item.id}-${index}`, member_id: item.member_id, role_id: item.role_id, instrument_id: item.instrument_id ?? '', is_leader: item.is_leader, is_devotion: item.is_devotion === true }));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRows(initialRows);
    setOriginalRows(JSON.stringify(initialRows.map(({ member_id, role_id, instrument_id, is_leader, is_devotion }) => ({ member_id, role_id, instrument_id, is_leader, is_devotion }))));
    setOverrides({ coordinator_override: activeOverrides?.coordinator_override === true, availability: activeOverrides?.availability === true, instrument_qualification: activeOverrides?.instrument_qualification === true });
    setReason('');
    setError('');
  }, [open, assignments, activeOverrides]);

  const currentRows = JSON.stringify(rows.map(({ member_id, role_id, instrument_id, is_leader, is_devotion }) => ({ member_id, role_id, instrument_id, is_leader, is_devotion })));
  const rowCategory = (row: EditRow) => {
    const name = roleOptions.find((role) => role.id === row.role_id)?.name ?? '';
    if (row.is_leader || isWorshipLeaderRoleName(name)) return { order: 0, label: 'Worship leader' };
    if (isBackupRoleName(name)) return { order: 1, label: 'Backups' };
    if (row.instrument_id || isInstrumentalistRoleName(name)) return { order: 2, label: 'Instrumentalists' };
    if (row.is_devotion || isDevotionRoleName(name)) return { order: 3, label: 'Devotion' };
    return { order: 4, label: 'Other assignments' };
  };
  const orderedRows = rows.map((row, index) => ({ row, index })).sort((left, right) => rowCategory(left.row).order - rowCategory(right.row).order || left.index - right.index);
  const hasUnsavedChanges = currentRows !== originalRows;
  // A licence is an audited decision, so the server refuses one without a reason.
  // Requiring it here as well means the coordinator is told before the round trip
  // rather than after, and it keeps the disabled state honest about why.
  const hasActiveAxis = overrides.coordinator_override || overrides.availability || overrides.instrument_qualification;
  const overridesChanged = overrides.coordinator_override !== (activeOverrides?.coordinator_override === true)
    || overrides.availability !== (activeOverrides?.availability === true)
    || overrides.instrument_qualification !== (activeOverrides?.instrument_qualification === true);
  const reasonMissing = hasActiveAxis && !reason.trim();
  const requestClose = (nextOpen: boolean) => {
    if (!nextOpen && hasUnsavedChanges && !window.confirm('Discard your unsaved lineup changes?')) return;
    onOpenChange(nextOpen);
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const session = (await getSupabaseClient().auth.getSession()).data.session;
      if (!session) throw new Error('Your session has expired. Sign in again to save this lineup.');
      const response = await fetch(`/api/schedule/${encodeURIComponent(serviceId)}/assignments`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expected_version: scheduleVersion,
          assignments: rows.map(({ member_id, role_id, instrument_id, is_leader, is_devotion }) => ({ member_id, role_id, instrument_id: instrument_id || null, is_leader, is_devotion })),
          // Only checked overrides are sent. Omitting one clears that recorded
          // authorization rather than silently carrying it onto a new lineup.
          overrides,
          reason,
        }),
      });
      const payload = await response.json() as { error?: string; validation?: Array<{ severity: string; message: string }> };
      if (!response.ok) throw new Error(payload.error ?? payload.validation?.map((item) => item.message).join(' ') ?? 'Could not save this lineup.');
      onSaved();
      onOpenChange(false);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save this lineup.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={requestClose}>
      <DialogContent
        className="flex min-h-0 min-w-0 max-h-[calc(100dvh-2rem)] max-w-none flex-col gap-0 overflow-hidden p-0"
        style={{ width: 'min(72rem, calc(100vw - 2rem))', maxWidth: 'calc(100vw - 2rem)' }}
      >
        <DialogHeader className="shrink-0 border-b px-4 py-4 pr-14 sm:px-8">
          <DialogTitle>Adjust service lineup</DialogTitle>
          <DialogDescription>{overrides.coordinator_override ? 'All scheduling checks are bypassed for this service. The decision and reason are recorded.' : 'Changes are checked against availability, ministry roles, assignment limits, and service requirements before they are saved.'}</DialogDescription>
        </DialogHeader>
                <div className="min-h-0 flex-1 space-y-3 overflow-x-hidden overscroll-contain px-4 py-4 sm:px-8 sm:py-6">
          {error ? <p role="alert" className="break-words rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</p> : null}
          {orderedRows.map(({ row }, index) => (
            <div key={row.key} className="space-y-2">
              {(index === 0 || rowCategory(orderedRows[index - 1].row).label !== rowCategory(row).label) ? <h3 className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{rowCategory(row).label}</h3> : null}
              <div className="grid min-w-0 gap-3 rounded-xl border border-border/80 bg-muted/20 p-4 md:grid-cols-2 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end lg:gap-4">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`assignment-member-${index}`}>Member</Label>
                <Select
                  value={row.member_id}
                  items={memberOptions.map((member) => ({ value: member.id, label: `${member.full_name}${member.status === 'inactive' ? ' (inactive)' : ''}` }))}
                  onValueChange={(value) => value && setRows((current) => current.map((item) => item.key === row.key ? { ...item, member_id: value } : item))}
                >
                  <SelectTrigger id={`assignment-member-${index}`} className="w-full min-w-0">
                    <SelectValue className="min-w-0 truncate" placeholder="Choose member">
                      {memberOptions.find((member) => member.id === row.member_id)?.full_name ?? 'Unknown member'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>{memberOptions.filter((member) => overrides.coordinator_override || member.status === 'active' || member.id === row.member_id).map((member) => <SelectItem key={member.id} value={member.id}>{member.full_name}{member.status === 'inactive' ? ' (inactive)' : ''}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`assignment-role-${index}`}>Role</Label>
                  <Select
                    value={row.role_id}
                    items={roleOptions.map((role) => ({ value: role.id, label: role.name ?? 'Unknown role' }))}
                    onValueChange={(value) => {
                  if (!value) return;
                  const role = roleOptions.find((item) => item.id === value);
                  // The shared classifier, not a second inline `=== 'worship leader'`.
                  // The editor's marker and the server's Rule 7 check must agree on
                  // the same row, or a normal save will report a mismatch.
                  setRows((current) => current.map((item) => item.key === row.key ? { ...item, role_id: value, is_leader: role?.name ? isWorshipLeaderRoleName(role.name) : false } : item));
                    }}
                  >
                    <SelectTrigger id={`assignment-role-${index}`} className="w-full min-w-0">
                      <SelectValue className="min-w-0 truncate" placeholder="Choose role">
                        {roleOptions.find((role) => role.id === row.role_id)?.name ?? 'Unknown role'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>{roleOptions.map((role) => <SelectItem key={role.id} value={role.id}>{role.name ?? 'Unknown role'}</SelectItem>)}</SelectContent>
                  </Select>
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`assignment-instrument-${index}`}>Instrument</Label>
                <Select
                  value={row.instrument_id || 'none'}
                  items={[{ value: 'none', label: 'No instrument' }, ...instrumentOptions.map((instrument) => ({ value: instrument.id, label: instrument.name ?? 'Unknown instrument' }))]}
                  onValueChange={(value) => value && setRows((current) => current.map((item) => item.key === row.key ? { ...item, instrument_id: value === 'none' ? '' : value } : item))}
                >
                  <SelectTrigger id={`assignment-instrument-${index}`} className="w-full min-w-0">
                    <SelectValue className="min-w-0 truncate" placeholder="No instrument">
                      {row.instrument_id ? instrumentOptions.find((instrument) => instrument.id === row.instrument_id)?.name ?? 'Unknown instrument' : 'No instrument'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent><SelectItem value="none">No instrument</SelectItem>{instrumentOptions.map((instrument) => <SelectItem key={instrument.id} value={instrument.id}>{instrument.name ?? 'Unknown instrument'}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <Button type="button" variant="outline" size="icon" aria-label={`Remove assignment ${index + 1}`} onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </div>
          ))}
          <Button type="button" variant="outline" onClick={() => setRows((current) => [...current, { key: `new-${Date.now()}-${current.length}`, member_id: members.find((member) => member.status === 'active')?.id ?? members[0]?.id ?? '', role_id: roles[0]?.id ?? '', instrument_id: '', is_leader: false, is_devotion: false }])} disabled={!members.length || !roles.length}>
            <Plus className="mr-2 h-4 w-4" />Add assignment
          </Button>
          <fieldset className="space-y-2 rounded-xl border border-border p-4">
            <legend className="px-1 text-sm font-medium">Coordinator override</legend>
            <p className="text-sm text-muted-foreground">
              Choose the coordinator-wide option to bypass every scheduling check for this service. It requires a reason and is recorded with the change.
            </p>
            {OVERRIDE_AXES.map((axis) => (
              <div key={axis.key} className="flex min-h-11 items-start gap-2">
                <Checkbox
                  id={`schedule-override-${axis.key}`}
                  className="mt-1"
                  checked={overrides[axis.key]}
                  aria-describedby={`schedule-override-${axis.key}-detail`}
                  onCheckedChange={(checked) => setOverrides((current) => ({ ...current, [axis.key]: checked }))}
                />
                <div className="space-y-0.5">
                  <Label htmlFor={`schedule-override-${axis.key}`}>{axis.label}</Label>
                  <p id={`schedule-override-${axis.key}-detail`} className="text-sm text-muted-foreground">{axis.detail}</p>
                </div>
              </div>
            ))}
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor="schedule-override-reason">Reason {hasActiveAxis ? <span className="text-destructive">(required)</span> : '(for warning overrides)'}</Label>
            <Textarea id="schedule-override-reason" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Required when recording an override, and when saving a lineup with fairness or rotation warnings." aria-describedby={reasonMissing ? 'schedule-override-reason-required' : undefined} />
            {reasonMissing ? <p id="schedule-override-reason-required" className="text-sm text-destructive">Give a reason for the override. It is stored with the change as an audit record.</p> : null}
          </div>
        </div>
        <DialogFooter className="static mx-0 mb-0 shrink-0 rounded-b-xl border-t px-4 py-4 sm:px-8">
          <Button variant="outline" onClick={() => requestClose(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving || reasonMissing || (!hasUnsavedChanges && !overridesChanged)}>{saving ? 'Saving…' : 'Save lineup'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
