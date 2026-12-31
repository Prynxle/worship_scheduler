'use client';

import { useEffect, useMemo, useState } from 'react';
import { getSupabaseClient } from '@/lib/supabase/client';
import {
  isBackupRoleName,
  isDevotionRoleName,
  isInstrumentalistRoleName,
  isWorshipLeaderRoleName,
} from '@/lib/scheduling/role-classifier';
import {
  buildAssignmentLabelMaps,
  optionLabel,
  resolveAssignmentLabels,
  toSelectItems,
  withCurrentValueOption,
} from '@/components/schedule/assignment-display';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  Music2,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserRound,
  UsersRound,
} from 'lucide-react';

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

interface RosterMember {
  id: string;
  full_name: string;
  status: 'active' | 'inactive';
}

/**
 * The coordinator override surface, mirrored from the server allowlist.
 *
 * The coordinator-wide option is an audited, per-service authorization to
 * bypass every scheduling check. The two narrower options remain for existing
 * workflows and previously recorded licenses. Every axis requires a reason.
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
  /** Optional service context, so the dialog names the Sunday being edited. */
  serviceDate?: string;
  weekNumber?: number;
  assignments: EditableAssignment[];
  members: RosterMember[];
  roles: AssignmentOption[];
  instruments: AssignmentOption[];
  /** Licenses already recorded on this service, so the dialog shows live state. */
  activeOverrides?: { coordinator_override?: boolean; availability?: boolean; instrument_qualification?: boolean };
  onSaved: () => void;
}

type EditRow = { key: string; member_id: string; role_id: string; instrument_id: string; is_leader: boolean; is_devotion: boolean };
type OverrideState = { coordinator_override: boolean; availability: boolean; instrument_qualification: boolean };
type RowCategory = { order: number; label: string };

function buildEditRows(items: EditableAssignment[]): EditRow[] {
  return items.map((item, index) => ({
    key: `${item.id}-${index}`,
    member_id: item.member_id,
    role_id: item.role_id,
    instrument_id: item.instrument_id ?? '',
    is_leader: item.is_leader,
    is_devotion: item.is_devotion === true,
  }));
}

function editRowsSnapshot(rows: EditRow[]): string {
  return JSON.stringify(rows.map(({ member_id, role_id, instrument_id, is_leader, is_devotion }) => ({ member_id, role_id, instrument_id, is_leader, is_devotion })));
}

function formatServiceDate(date: string | undefined): string | null {
  if (!date) return null;
  const parsed = new Date(`${date}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

export function ScheduleLineupEditor({ open, onOpenChange, serviceId, scheduleVersion, serviceDate, weekNumber, assignments, members, roles, instruments, activeOverrides, onSaved }: Props) {
  const initialRows = useMemo(() => buildEditRows(assignments), [assignments]);
  const [rows, setRows] = useState<EditRow[]>(initialRows);
  const [originalRows, setOriginalRows] = useState(() => editRowsSnapshot(initialRows));
  const [overrides, setOverrides] = useState<OverrideState>({ coordinator_override: false, availability: false, instrument_qualification: false });
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Keep a readable option for every saved assignment member, including someone
  // who left the live roster after the lineup was saved. The synthetic entries
  // are labelled inactive so the status is explicit, and they retain the UUID.
  const rosterMembers = useMemo(() => {
    const options: RosterMember[] = [...members];
    for (const assignment of assignments) {
      if (!options.some((member) => member.id === assignment.member_id)) {
        options.push({
          id: assignment.member_id,
          full_name: assignment.member_name?.trim() || 'Unknown member',
          status: 'inactive',
        });
      }
    }
    return options;
  }, [assignments, members]);

  const labelMaps = useMemo(
    () => buildAssignmentLabelMaps({ assignments, members: rosterMembers, roles, instruments }),
    [assignments, rosterMembers, roles, instruments],
  );
  const initialRowsByKey = useMemo(
    () => new Map(initialRows.map((row) => [row.key, row])),
    [initialRows],
  );
  const changedRowKeys = useMemo(() => {
    const changed = new Set<string>();
    for (const row of rows) {
      const original = initialRowsByKey.get(row.key);
      if (
        !original
        || row.member_id !== original.member_id
        || row.role_id !== original.role_id
        || row.instrument_id !== original.instrument_id
        || row.is_leader !== original.is_leader
        || row.is_devotion !== original.is_devotion
      ) {
        changed.add(row.key);
      }
    }
    return changed;
  }, [rows, initialRowsByKey]);
  const serviceDateLabel = formatServiceDate(serviceDate);

  // Reinitialize the local edit buffer from the selected service whenever it opens.
  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRows(initialRows);
    setOriginalRows(editRowsSnapshot(initialRows));
    setOverrides({
      coordinator_override: activeOverrides?.coordinator_override === true,
      availability: activeOverrides?.availability === true,
      instrument_qualification: activeOverrides?.instrument_qualification === true,
    });
    setReason('');
    setError('');
  }, [open, initialRows, activeOverrides]);

  const currentRows = editRowsSnapshot(rows);
  const hasUnsavedChanges = currentRows !== originalRows;
  // A license is an audited decision, so the server refuses one without a reason.
  // Requiring it here as well means the coordinator is told before the round trip
  // rather than after, and it keeps the disabled state honest about why.
  const hasActiveAxis = overrides.coordinator_override || overrides.availability || overrides.instrument_qualification;
  const overridesChanged = overrides.coordinator_override !== (activeOverrides?.coordinator_override === true)
    || overrides.availability !== (activeOverrides?.availability === true)
    || overrides.instrument_qualification !== (activeOverrides?.instrument_qualification === true);
  const hasPendingEdits = hasUnsavedChanges || overridesChanged;
  const reasonMissing = hasActiveAxis && !reason.trim();
  const requestClose = (nextOpen: boolean) => {
    if (!nextOpen && hasPendingEdits && !window.confirm('Discard your unsaved lineup changes?')) return;
    onOpenChange(nextOpen);
  };

  const roleNameFor = (roleId: string) => labelMaps.roles.get(roleId) ?? labelMaps.roleSnapshots.get(roleId) ?? '';
  const categoryFor = (row: EditRow): RowCategory => {
    const name = roleNameFor(row.role_id);
    if (row.is_leader || isWorshipLeaderRoleName(name)) return { order: 0, label: 'Worship leader' };
    if (isBackupRoleName(name)) return { order: 1, label: 'Backups' };
    if (row.instrument_id || isInstrumentalistRoleName(name)) return { order: 2, label: 'Instrumentalists' };
    if (row.is_devotion || isDevotionRoleName(name)) return { order: 3, label: 'Devotion' };
    return { order: 4, label: 'Other assignments' };
  };
  // Group like roles together (leader, backups, instrumentalists, devotion) but
  // keep the original order inside each group. The save request still uses
  // `rows`, so grouping only changes what the coordinator sees.
  const orderedRows = rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => categoryFor(left.row).order - categoryFor(right.row).order || left.index - right.index);

  const addRow = () => setRows((current) => [
    ...current,
    {
      key: `new-${Date.now()}-${current.length}`,
      member_id: members.find((member) => member.status === 'active')?.id ?? members[0]?.id ?? '',
      role_id: roles[0]?.id ?? '',
      instrument_id: '',
      is_leader: false,
      is_devotion: false,
    },
  ]);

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
          // Only checked axes are sent. The server stores the set verbatim, so
          // omitting an axis CLEARS a previously recorded license rather than
          // silently carrying it onto a lineup nobody re-reviewed.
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
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <DialogHeader className="shrink-0 gap-0 border-b border-border bg-popover px-4 py-3.5 pr-14 sm:px-5 sm:py-4">
          <div className="flex items-start gap-3">
            <div className="icon-chip hidden bg-primary/10 text-primary sm:flex" aria-hidden="true">
              <CalendarDays className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-primary">Lineup review</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <DialogTitle className="font-display text-xl leading-tight font-semibold sm:text-2xl">Adjust service lineup</DialogTitle>
                {hasPendingEdits ? <Badge variant="outline" className="border-primary/30 bg-primary/10 text-primary">Unsaved</Badge> : null}
                {overrides.coordinator_override ? (
                  <Badge variant="outline" className="border-destructive/40 bg-destructive/10 text-destructive">Checks bypassed</Badge>
                ) : null}
              </div>
              {serviceDateLabel || weekNumber ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {serviceDateLabel ? (
                    <Badge variant="outline" className="gap-1.5 font-normal">
                      <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                      {serviceDateLabel}
                    </Badge>
                  ) : null}
                  {weekNumber ? <Badge variant="outline" className="font-normal">Week {weekNumber}</Badge> : null}
                </div>
              ) : null}
              <DialogDescription className="mt-1.5 max-w-2xl text-xs leading-5 sm:mt-2 sm:text-sm sm:leading-6">
                {overrides.coordinator_override
                  ? 'All scheduling checks are bypassed for this service. The decision and reason are recorded.'
                  : 'Checked against availability, roles, assignment limits, and service requirements before saving.'}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        {/* Rendered below the fixed header, not beside the footer: the body
            scrolls on its own, so a refused save can never sit below the fold
            and read as "nothing happened". */}
        {error ? (
          <div role="alert" className="flex shrink-0 items-start gap-2 border-b border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive sm:px-5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>{error}</p>
          </div>
        ) : null}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
          <section aria-labelledby="lineup-assignments-heading" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 id="lineup-assignments-heading" className="text-sm font-semibold">Assignments</h3>
                <p className="text-xs text-muted-foreground">{rows.length} {rows.length === 1 ? 'slot' : 'slots'} in this lineup</p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label="Add assignment"
                disabled={!members.length || !roles.length}
                onClick={addRow}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />Add
              </Button>
            </div>
            {rows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center">
                <UsersRound className="mx-auto h-6 w-6 text-muted-foreground/60" aria-hidden="true" />
                <p className="mt-2 text-sm font-medium">No assignments yet</p>
                <p className="mt-1 text-xs text-muted-foreground">Add a slot to build this service lineup.</p>
              </div>
            ) : null}
            {orderedRows.map(({ row }, displayIndex) => {
              const labels = resolveAssignmentLabels(row, labelMaps);
              // Inactive members stay visible for their existing row, but are
              // not offered for new assignments unless the coordinator has
              // explicitly licensed the whole service.
              const visibleMembers = rosterMembers.filter((member) => (
                overrides.coordinator_override
                || member.status === 'active'
                || member.id === row.member_id
              ));
              const memberOptions = withCurrentValueOption(visibleMembers, row.member_id, labels.member);
              const roleOptions = withCurrentValueOption(roles, row.role_id, labels.role);
              const instrumentOptions = withCurrentValueOption(instruments, row.instrument_id, labels.instrument);
              // Base UI resolves labels from `items`; without it the trigger falls
              // back to stringifying the UUID. Synthetic stale options are included
              // so a saved value that left the live list still shows text.
              const memberItems = toSelectItems(memberOptions);
              const roleItems = toSelectItems(roleOptions);
              const instrumentItems = [{ value: 'none', label: 'No instrument' }, ...toSelectItems(instrumentOptions)];
              const category = categoryFor(row);
              const previousCategory = displayIndex > 0 ? categoryFor(orderedRows[displayIndex - 1].row) : null;
              const isNew = !initialRowsByKey.has(row.key);
              const isChanged = changedRowKeys.has(row.key);
              return (
                <div key={row.key} className="space-y-2">
                  {!previousCategory || previousCategory.label !== category.label ? (
                    <h4 className="px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{category.label}</h4>
                  ) : null}
                  <div
                    role="group"
                    aria-labelledby={`assignment-heading-${row.key}`}
                    className={`min-w-0 overflow-hidden rounded-xl border bg-background/40 transition-colors ${row.is_leader ? 'border-primary/30' : 'border-border'}`}
                  >
                    <div className="flex items-start justify-between gap-2 border-b border-border/70 px-4 py-2.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <h5 id={`assignment-heading-${row.key}`} className="flex min-w-0 items-center gap-2 text-sm font-medium">
                          <span className={`grid size-7 shrink-0 place-items-center rounded-lg text-[11px] font-semibold tabular-nums ${row.is_leader ? 'bg-primary/20 text-primary' : 'bg-muted text-muted-foreground'}`} aria-hidden="true">
                            {String(displayIndex + 1).padStart(2, '0')}
                          </span>
                          Assignment {displayIndex + 1}
                        </h5>
                        {row.is_leader ? (
                          <Badge className="h-5 gap-1">
                            <ShieldCheck className="h-3 w-3" aria-hidden="true" />Leader
                          </Badge>
                        ) : null}
                        {row.is_devotion ? <Badge variant="outline" className="h-5" title="This member leads devotion">Devotion</Badge> : null}
                        {isNew ? <Badge variant="secondary" className="h-5">New</Badge> : isChanged ? <Badge variant="secondary" className="h-5">Edited</Badge> : null}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove assignment ${displayIndex + 1}`}
                        className="shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                    <div className="grid min-w-0 gap-3 p-4 sm:grid-cols-4 sm:items-end">
                      <div className="min-w-0 space-y-1.5">
                        <Label htmlFor={`assignment-member-${displayIndex}`} className="gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                          <UserRound className="h-3.5 w-3.5" aria-hidden="true" />Member
                        </Label>
                        <Select items={memberItems} value={row.member_id} onValueChange={(value) => value && setRows((current) => current.map((item) => item.key === row.key ? { ...item, member_id: value } : item))}>
                          <SelectTrigger id={`assignment-member-${displayIndex}`} className="w-full min-w-0 bg-background/70 md:min-h-10">
                            <SelectValue placeholder="Choose member" className="min-w-0 truncate">{labels.member}</SelectValue>
                          </SelectTrigger>
                          <SelectContent>{memberOptions.map((option) => <SelectItem key={option.id} value={option.id} className="min-w-0"><span className="block min-w-0 truncate">{optionLabel(option)}</span></SelectItem>)}</SelectContent>
                        </Select>
                      </div>
                      <div className="min-w-0 space-y-1.5">
                        <Label htmlFor={`assignment-role-${displayIndex}`} className="gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />Role
                        </Label>
                        <Select items={roleItems} value={row.role_id} onValueChange={(value) => {
                          if (!value) return;
                          const role = roles.find((item) => item.id === value);
                          // The shared classifier, not a second inline `=== 'worship leader'`.
                          // The editor's marker and the server's Rule 7 check must agree on
                          // the same row, or saving marks a leader the server will refuse.
                          setRows((current) => current.map((item) => item.key === row.key ? { ...item, role_id: value, is_leader: role?.name ? isWorshipLeaderRoleName(role.name) : false, is_devotion: role?.name ? isDevotionRoleName(role.name) : false } : item));
                        }}>
                          <SelectTrigger id={`assignment-role-${displayIndex}`} className="w-full min-w-0 bg-background/70 md:min-h-10">
                            <SelectValue placeholder="Choose role" className="min-w-0 truncate">{labels.role}</SelectValue>
                          </SelectTrigger>
                          <SelectContent>{roleOptions.map((option) => <SelectItem key={option.id} value={option.id} className="min-w-0"><span className="block min-w-0 truncate">{optionLabel(option)}</span></SelectItem>)}</SelectContent>
                        </Select>
                      </div>
                      <div className="min-w-0 space-y-1.5">
                        <Label htmlFor={`assignment-instrument-${displayIndex}`} className="gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                          <Music2 className="h-3.5 w-3.5" aria-hidden="true" />Instrument
                        </Label>
                        <Select items={instrumentItems} value={row.instrument_id || 'none'} onValueChange={(value) => value && setRows((current) => current.map((item) => item.key === row.key ? { ...item, instrument_id: value === 'none' ? '' : value } : item))}>
                          <SelectTrigger id={`assignment-instrument-${displayIndex}`} className="w-full min-w-0 bg-background/70 md:min-h-10">
                            <SelectValue placeholder="No instrument" className="min-w-0 truncate">{labels.instrument}</SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none" className="min-w-0"><span className="block min-w-0 truncate">No instrument</span></SelectItem>
                            {instrumentOptions.map((option) => <SelectItem key={option.id} value={option.id} className="min-w-0"><span className="block min-w-0 truncate">{optionLabel(option)}</span></SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="min-w-0 space-y-1.5">
                        <Label className="gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                          Devotion
                        </Label>
                        <Checkbox
                          checked={row.is_devotion}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              setRows((current) =>
                                current.map((item) =>
                                  item.key === row.key
                                    ? { ...item, is_devotion: true }
                                    : { ...item, is_devotion: false }
                                )
                              );
                            } else {
                              setRows((current) =>
                                current.map((item) =>
                                  item.key === row.key
                                    ? { ...item, is_devotion: false }
                                    : item
                                )
                              );
                            }
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </section>

          <fieldset className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
            <legend className="px-1 text-sm font-semibold">Coordinator override</legend>
            <div className="flex items-start gap-2.5">
              <div className="icon-chip bg-primary/10 text-primary" aria-hidden="true">
                <ShieldAlert className="h-4 w-4" />
              </div>
              <p className="text-xs leading-5 text-muted-foreground">
                The coordinator-wide option bypasses every scheduling check for this service. The two narrower options
                license one rule each. Every override requires a reason and is recorded with the change.
              </p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {OVERRIDE_AXES.map((axis) => {
                const active = overrides[axis.key];
                return (
                  <div
                    key={axis.key}
                    className={`flex items-start gap-3 rounded-lg border p-3 transition-colors ${axis.key === 'coordinator_override' ? 'sm:col-span-2' : ''} ${active ? 'border-primary/40 bg-primary/5' : 'border-border bg-background/40'}`}
                  >
                    <Checkbox
                      id={`schedule-override-${axis.key}`}
                      className="mt-0.5"
                      checked={active}
                      aria-describedby={`schedule-override-${axis.key}-detail`}
                      onCheckedChange={(checked) => setOverrides((current) => ({ ...current, [axis.key]: checked }))}
                    />
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Label htmlFor={`schedule-override-${axis.key}`} className="text-sm font-medium">{axis.label}</Label>
                        {active ? <Badge variant="secondary" className="h-5">Active</Badge> : null}
                      </div>
                      <p id={`schedule-override-${axis.key}-detail`} className="text-xs leading-5 text-muted-foreground">{axis.detail}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </fieldset>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <Label htmlFor="schedule-override-reason" className="text-sm font-semibold">Reason</Label>
              <span className={`text-[11px] font-medium uppercase tracking-[0.12em] ${hasActiveAxis ? 'text-destructive' : 'text-muted-foreground'}`}>
                {hasActiveAxis ? 'Required for overrides' : 'Optional for warnings'}
              </span>
            </div>
            <Textarea
              id="schedule-override-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Required when recording an override, and when saving a lineup with fairness or rotation warnings."
              aria-describedby={reasonMissing ? 'schedule-override-reason-required' : undefined}
              className="bg-background/60"
            />
            {reasonMissing ? (
              <p id="schedule-override-reason-required" role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Give a reason for the override. It is stored with the change as an audit record.
              </p>
            ) : (
              <p className="text-xs leading-5 text-muted-foreground">Stored with the change as an audit record.</p>
            )}
          </div>
        </div>

        <DialogFooter className="static mx-0 mb-0 shrink-0 rounded-none border-t bg-muted/40 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-5 sm:pb-4">
          <p className="hidden text-xs text-muted-foreground sm:mr-auto sm:block">
            <span className="font-medium tabular-nums text-foreground">{rows.length}</span> {rows.length === 1 ? 'assignment' : 'assignments'}
            {changedRowKeys.size ? (
              <> &middot; <span className="font-medium tabular-nums text-foreground">{changedRowKeys.size}</span> edited</>
            ) : hasPendingEdits ? (
              <> &middot; override updated</>
            ) : (
              <> &middot; no changes yet</>
            )}
          </p>
          <Button variant="outline" className="w-full sm:w-auto" onClick={() => requestClose(false)} disabled={saving}>Cancel</Button>
          <Button className="w-full sm:w-auto" onClick={save} disabled={saving || reasonMissing || !hasPendingEdits} aria-busy={saving}>
            <Check className="h-4 w-4" aria-hidden="true" />
            {saving ? 'Saving…' : 'Save lineup'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
