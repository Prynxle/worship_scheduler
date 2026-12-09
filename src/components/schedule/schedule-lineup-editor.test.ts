import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { EditableAssignment } from './schedule-lineup-editor';

/**
 * Base UI portals do not render their children through `react-dom/server`, so
 * the dialog is replaced with a transparent wrapper here. That leaves the real
 * selects in the tree and lets these tests assert the text a coordinator sees
 * in the closed controls, not just the source strings that produce it.
 */
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ children }: { children: ReactNode }) => createElement('div', null, children),
  DialogContent: ({ children, className }: { children: ReactNode; className?: string }) => createElement('div', { className }, children),
  DialogDescription: ({ children }: { children: ReactNode }) => createElement('p', null, children),
  DialogFooter: ({ children }: { children: ReactNode }) => createElement('div', null, children),
  DialogHeader: ({ children }: { children: ReactNode }) => createElement('div', null, children),
  DialogTitle: ({ children }: { children: ReactNode }) => createElement('h2', null, children),
}));

const { ScheduleLineupEditor } = await import('./schedule-lineup-editor');

const SOURCE = readFileSync(new URL('./schedule-lineup-editor.tsx', import.meta.url), 'utf8');

const ASSIGNMENTS: EditableAssignment[] = [
  {
    id: 'assignment-1',
    member_id: 'member-jane',
    member_name: 'Jane Doe',
    role_id: 'role-backup',
    role_name: 'Backup Singer',
    instrument_id: 'instrument-guitar',
    instrument_name: 'Acoustic Guitar',
    is_leader: false,
    is_devotion: false,
  },
  {
    id: 'assignment-2',
    member_id: 'member-old',
    member_name: '',
    role_id: 'role-backup',
    role_name: 'Backup Singer',
    instrument_id: 'instrument-guitar',
    instrument_name: 'Acoustic Guitar',
    is_leader: false,
    is_devotion: false,
  },
  {
    id: 'assignment-3',
    member_id: 'member-jane',
    member_name: 'Jane Doe',
    role_id: 'role-old',
    role_name: '',
    instrument_id: 'instrument-guitar',
    instrument_name: 'Acoustic Guitar',
    is_leader: false,
    is_devotion: false,
  },
  {
    id: 'assignment-4',
    member_id: 'member-jane',
    member_name: 'Jane Doe',
    role_id: 'role-backup',
    role_name: 'Backup Singer',
    instrument_id: 'instrument-old',
    instrument_name: '',
    is_leader: false,
    is_devotion: false,
  },
  {
    id: 'assignment-5',
    member_id: 'member-jane',
    member_name: 'Jane Doe',
    role_id: 'role-backup',
    role_name: 'Backup Singer',
    instrument_id: null,
    instrument_name: null,
    is_leader: false,
    is_devotion: false,
  },
];

function renderEditor(overrides: { serviceDate?: string; weekNumber?: number; assignments?: EditableAssignment[] } = {}): string {
  return renderToStaticMarkup(createElement(ScheduleLineupEditor, {
    open: true,
    onOpenChange: () => {},
    serviceId: 'service-uuid',
    scheduleVersion: 7,
    assignments: ASSIGNMENTS,
    members: [{ id: 'member-jane', full_name: 'Jane Doe', status: 'active' }],
    roles: [{ id: 'role-backup', name: 'Backup Singer' }],
    instruments: [{ id: 'instrument-guitar', name: 'Acoustic Guitar' }],
    onSaved: () => {},
    ...overrides,
  }));
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");
}

function visibleText(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, '\n')
    .split('\n')
    .map((part) => decodeEntities(part).trim())
    .filter(Boolean)
    .join('\n');
}

function saveBodySource(source: string): string {
  const start = source.indexOf('body: JSON.stringify({');
  const end = source.indexOf('\n        }),', start);
  if (start === -1 || end === -1) throw new Error('Save body not found');
  return source.slice(start, end);
}

describe('ScheduleLineupEditor', () => {
  it('renders readable names and fallbacks in the closed selects', () => {
    const text = visibleText(renderEditor());

    for (const label of ['Jane Doe', 'Backup Singer', 'Acoustic Guitar', 'Unknown member', 'Unknown role', 'Unknown instrument', 'No instrument']) {
      expect(text).toContain(label);
    }

    for (const id of ['member-jane', 'member-old', 'role-backup', 'role-old', 'instrument-guitar', 'instrument-old', 'service-uuid']) {
      expect(text).not.toContain(id);
    }
  });

  it('names the service and numbers each assignment group', () => {
    const markup = renderEditor({ serviceDate: '2026-12-06', weekNumber: 2 });
    const text = visibleText(markup);

    expect(text).toContain('Lineup review');
    expect(text).toContain('Week 2');
    expect(text).toContain('Sunday, December 6');
    expect(text).toContain('Assignments');
    expect(text).toContain('5 slots in this lineup');
    expect(text).toContain('Assignment 1');
    expect(text).toMatch(/5\s+assignments/);
    expect(text).toContain('no changes yet');

    expect(markup).toContain('role="group"');
    expect(markup).toContain('aria-labelledby="assignment-heading-');
    expect(markup).toContain('id="lineup-assignments-heading"');
  });

  it('shows an empty state when a service has no assignments', () => {
    const text = visibleText(renderEditor({ assignments: [] }));

    expect(text).toContain('0 slots in this lineup');
    expect(text).toContain('No assignments yet');
    expect(text).toContain('Add a slot to build this service lineup.');
    expect(text).toMatch(/0\s+assignments/);
  });

  it('wires the resolved labels directly into every select value', () => {
    expect(SOURCE).toContain('>{labels.member}</SelectValue>');
    expect(SOURCE).toContain('>{labels.role}</SelectValue>');
    expect(SOURCE).toContain('>{labels.instrument}</SelectValue>');
    expect(SOURCE).toContain('withCurrentValueOption(visibleMembers, row.member_id, labels.member)');
    expect(SOURCE).toContain('withCurrentValueOption(roles, row.role_id, labels.role)');
    expect(SOURCE).toContain('withCurrentValueOption(instruments, row.instrument_id, labels.instrument)');
    expect(SOURCE).toContain('className="min-w-0 truncate"');
  });

  it('keeps inactive members on their existing row without offering them for new ones', () => {
    expect(SOURCE).toContain("member.status === 'active'");
    expect(SOURCE).toContain('member.id === row.member_id');
    expect(SOURCE).toContain('overrides.coordinator_override');
  });

  it('groups roster roles and exposes the coordinator-wide override', () => {
    for (const group of ['Worship leader', 'Backups', 'Instrumentalists', 'Devotion', 'Other assignments']) {
      expect(SOURCE).toContain(group);
    }
    expect(SOURCE).toContain("key: 'coordinator_override'");
    expect(SOURCE).toContain('Checks bypassed');
    expect(SOURCE).toContain('All scheduling checks are bypassed for this service.');
  });

  it('gives every select an explicit value/label map so Base UI cannot fall back to the id', () => {
    expect(SOURCE).toContain('const memberItems = toSelectItems(memberOptions)');
    expect(SOURCE).toContain('const roleItems = toSelectItems(roleOptions)');
    expect(SOURCE).toContain("const instrumentItems = [{ value: 'none', label: 'No instrument' }, ...toSelectItems(instrumentOptions)]");
    expect(SOURCE).toContain('<Select items={memberItems} value={row.member_id}');
    expect(SOURCE).toContain('<Select items={roleItems} value={row.role_id}');
    expect(SOURCE).toContain("<Select items={instrumentItems} value={row.instrument_id || 'none'}");
  });

  it('keeps the mobile gutter, shrinkable select tracks, and a fixed header/footer', () => {
    expect(SOURCE).toContain('sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]');
    expect(SOURCE).toContain('min-w-0');
    // Explicit width plus `sm:max-w-4xl`: the dialog base sets `sm:max-w-sm`,
    // so a plain `max-w-4xl` is outranked at >=640px and the panel collapses.
    expect(SOURCE).toContain('w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl');
    expect(SOURCE).not.toContain('sm:max-w-4xl max-w-4xl');
    expect(SOURCE).toContain('flex-col gap-0 overflow-hidden p-0');
    expect(SOURCE).toContain('min-h-0 flex-1 space-y-5 overflow-y-auto');
    expect(SOURCE).toContain('static mx-0 mb-0 shrink-0 rounded-none border-t');
    expect(SOURCE).toContain('size="icon-sm"');
  });

  it('keeps the save body limited to the existing ID-based contract', () => {
    const body = saveBodySource(SOURCE);
    const topLevelKeys = [...body.matchAll(/^ {10}([a-z_]+)[,:]/gm)].map((match) => match[1]);

    expect(topLevelKeys).toEqual(['expected_version', 'assignments', 'overrides', 'reason']);
    expect(body).toContain('rows.map(({ member_id, role_id, instrument_id, is_leader, is_devotion })');
    expect(body).toContain('({ member_id, role_id, instrument_id: instrument_id || null, is_leader, is_devotion })');
  });
});
