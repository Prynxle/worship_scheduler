'use client';

import { useEffect, useState } from 'react';
import { getSupabaseClient } from '@/lib/supabase/client';
import { isWorshipLeaderRoleName } from '@/lib/scheduling/role-classifier';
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
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-5xl overflow-y-auto sm:max-w-5xl sm:p-6">
        <DialogHeader className="pr-10">
          <DialogTitle>Adjust service lineup</DialogTitle>
          <DialogDescription>{overrides.coordinator_override ? 'All scheduling checks are bypassed for this service. The decision and reason are recorded.' : 'Changes are checked against availability, ministry roles, assignment limits, and service requirements before they are saved.'}</DialogDescription>
        </DialogHeader>
        {/* Rendered at the top of the dialog, not beside the footer: the body
            scrolls inside max-h-[calc(100dvh-2rem)], so a refused save reported
            at the bottom could sit below the fold and read as "nothing
            happened". */}
        {error ? <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</p> : null}
        <div className="space-y-3">
          {rows.map((row, index) => (
            <div key={row.key} className="grid min-w-0 gap-3 rounded-xl border border-border/80 bg-muted/20 p-4 md:grid-cols-2 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end lg:gap-4">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`assignment-member-${index}`}>Member</Label>
                <Select
                  value={row.member_id}
                  items={members.map((member) => ({ value: member.id, label: `${member.full_name}${member.status === 'inactive' ? ' (inactive)' : ''}` }))}
                  itemToStringLabel={(value) => typeof value === 'string' ? members.find((member) => member.id === value)?.full_name ?? 'Unknown member' : 'Unknown member'}
                  onValueChange={(value) => value && setRows((current) => current.map((item) => item.key === row.key ? { ...item, member_id: value } : item))}
                >
                  <SelectTrigger id={`assignment-member-${index}`} className="w-full min-w-0">
                    <SelectValue placeholder="Choose member" />
                  </SelectTrigger>
                  <SelectContent>{members.filter((member) => overrides.coordinator_override || member.status === 'active' || member.id === row.member_id).map((member) => <SelectItem key={member.id} value={member.id}>{member.full_name}{member.status === 'inactive' ? ' (inactive)' : ''}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`assignment-role-${index}`}>Role</Label>
                <Select value={row.role_id} onValueChange={(value) => {
                  if (!value) return;
                  const role = roles.find((item) => item.id === value);
                  // The shared classifier, not a second inline `=== 'worship leader'`.
                  // The editor's marker and the server's Rule 7 check must agree on
                  // the same row, or a normal save will report a mismatch.
                  setRows((current) => current.map((item) => item.key === row.key ? { ...item, role_id: value, is_leader: role?.name ? isWorshipLeaderRoleName(role.name) : false } : item));
                }}>
                  <SelectTrigger id={`assignment-role-${index}`} className="w-full min-w-0"><SelectValue placeholder="Choose role" /></SelectTrigger>
                  <SelectContent>{roles.map((role) => <SelectItem key={role.id} value={role.id}>{role.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`assignment-instrument-${index}`}>Instrument</Label>
                <Select value={row.instrument_id || 'none'} onValueChange={(value) => value && setRows((current) => current.map((item) => item.key === row.key ? { ...item, instrument_id: value === 'none' ? '' : value } : item))}>
                  <SelectTrigger id={`assignment-instrument-${index}`} className="w-full min-w-0"><SelectValue placeholder="No instrument" /></SelectTrigger>
                  <SelectContent><SelectItem value="none">No instrument</SelectItem>{instruments.map((instrument) => <SelectItem key={instrument.id} value={instrument.id}>{instrument.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <Button type="button" variant="outline" size="icon" aria-label={`Remove assignment ${index + 1}`} onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}><Trash2 className="h-4 w-4" /></Button>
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
        <DialogFooter>
          <Button variant="outline" onClick={() => requestClose(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving || reasonMissing || (!hasUnsavedChanges && !overridesChanged)}>{saving ? 'Saving…' : 'Save lineup'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
