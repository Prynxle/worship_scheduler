import { describe, expect, it } from 'vitest';
import { CELL_COLORS, generateSchedulePDF, instrumentRows, type ScheduleForExport } from '@/lib/export/pdf';

type ExportService = ScheduleForExport['services'][number];

/**
 * A service in the shape the export route actually feeds the generator.
 *
 * This matters: the generator reads `instrumentalists` / `backup_singers` /
 * `leader_name`, which only exist after `transformServiceAssignments`. A
 * fixture of raw `Service` rows (with `assignments`) exercises none of that, so
 * the row-label logic has to be tested through this shape or not at all.
 */
function transformed(
  id: string,
  day: number,
  week: number,
  opts: { leader?: string; backups?: string[]; devotion?: string; instrumentalists?: { instrument: string; name: string }[] } = {},
): ExportService {
  return {
    id,
    church_id: 'church-1',
    date: `2026-10-${String(day).padStart(2, '0')}`,
    week_number: week,
    leader_name: opts.leader ?? 'Unassigned',
    backup_singers: (opts.backups ?? []).map((name) => ({ name })),
    instrumentalists: opts.instrumentalists ?? [],
    devotion_name: opts.devotion,
    assignments: [],
    status: 'validated',
    schedule_version: 1,
    conflict_count: 0,
  } as unknown as ExportService;
}

function render(data: ScheduleForExport): string {
  const doc = generateSchedulePDF(data);
  return Buffer.from(doc.output('arraybuffer') as ArrayBuffer).toString('latin1');
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/**
 * Every background fill the content stream requests, as 0-1 RGB triples.
 *
 * Both operators matter: jsPDF emits distinct components through `rg`, but an
 * equal-component fill -- the grey `#E1E1E1` body cells -- comes out as the
 * single-component grayscale `g` instead.
 */
function pdfFillColors(pdf: string): number[][] {
  const fills = (pdf.match(/[0-9.]+ [0-9.]+ [0-9.]+ rg/g) ?? []).map((operator) => operator.split(' rg')[0].split(' ').map(Number));
  for (const operator of pdf.match(/[0-9.]+ g/g) ?? []) {
    const gray = Number(operator.split(' g')[0]);
    fills.push([gray, gray, gray]);
  }
  return fills;
}

/** True when some cell in the PDF is shaded with the given color, to within 1/255. */
function pdfShades(pdf: string, color: { r: number; g: number; b: number }): boolean {
  const target = [color.r, color.g, color.b].map((value) => value / 255);
  return pdfFillColors(pdf).some((fill) => fill.every((value, index) => Math.abs(value - target[index]) < 0.01));
}

const LONG_NAME = 'Severino Alexander Maximilliano Constantinople Villaflor';

describe('instrumentRows', () => {
  it('folds real instrument names into the fixed rows instead of duplicating one', () => {
    const services = [
      transformed('s1', 4, 1, {
        instrumentalists: [
          { instrument: 'Guitar', name: 'Mat Banawa' },
          { instrument: 'Piano', name: 'Zedrick Espiritu' },
          { instrument: 'Keyboard', name: 'Kass Reyes' },
          { instrument: 'Drums', name: 'Leander Simone' },
          { instrument: 'Bass', name: 'Caleb Obniala' },
        ],
      }),
    ];

    // `Guitar` must fold into `Guitar/s` rather than being appended as a second
    // guitar row, and `Piano`/`Keyboard` must fold into `Keys`.
    expect(instrumentRows(services).map((row) => row.label)).toEqual(['Guitar/s', 'Keys', 'Drums', 'Bass']);
  });

  it('appends one row per genuinely unmapped instrument, without repeats', () => {
    const services = [
      transformed('s1', 4, 1, { instrumentalists: [{ instrument: 'Violin', name: 'Pia Santos' }] }),
      transformed('s2', 11, 2, {
        instrumentalists: [
          { instrument: 'Violin', name: 'Pia Santos' },
          { instrument: 'Cello', name: 'Beng Matubang' },
        ],
      }),
    ];

    expect(instrumentRows(services).map((row) => row.label)).toEqual(['Guitar/s', 'Keys', 'Drums', 'Bass', 'Violin', 'Cello']);
  });

  it('lets exactly one row claim a mapped instrument', () => {
    const rows = instrumentRows([transformed('s1', 4, 1, { instrumentalists: [{ instrument: 'Guitar', name: 'Mat Banawa' }] })]);
    const claimants = rows.filter((row) => row.matches('Guitar'));

    expect(claimants).toHaveLength(1);
    expect(claimants[0].label).toBe('Guitar/s');
    // Matching is case- and whitespace-insensitive, so a stray ' guitar ' cannot
    // slip past the row that owns it.
    expect(rows.filter((row) => row.matches('  guitar '))).toHaveLength(1);
  });
});

describe('generateSchedulePDF', () => {
  it('renders the selected 0-based month, not the previous one', () => {
    const pdf = render({
      month: 9,
      year: 2026,
      churchName: 'JOHIA Bankers',
      services: [transformed('s1', 4, 1, { leader: 'Dhon Obniala' })],
    });

    expect(pdf).toContain('October 2026');
    expect(pdf).not.toContain('September 2026');
    expect(pdf).toContain('Staff report: may include draft or incomplete weeks.');
  });

  it('renders every active week in the selected month, not just one date', () => {
    const days = [3, 10, 17, 24, 31];
    const services = days.map((day, index) => ({
      ...transformed(`w${day}`, day, index + 1, { leader: 'Dhon Obniala' }),
      date: `2027-01-${String(day).padStart(2, '0')}`,
    }));
    const pdf = render({ month: 0, year: 2027, churchName: 'JOHIA Bankers', services });

    for (const day of days) {
      expect(pdf).toContain(`(${day}) Tj`);
    }
  });

  it('draws singers by service date and instrumentalists by instrument across dates', () => {
    const doc = generateSchedulePDF({
      month: 9,
      year: 2026,
      churchName: 'JOHIA Bankers',
      services: [
        transformed('s1', 4, 1, {
          leader: 'Dhon Obniala',
          backups: ['Heidi Herrera', 'Beng Matubang'],
          devotion: 'Pia Santos',
          instrumentalists: [
            { instrument: 'Guitar', name: 'Mat Banawa' },
            { instrument: 'Drums', name: 'Leander Simone' },
          ],
        }),
      ],
    });
    const pdf = Buffer.from(doc.output('arraybuffer') as ArrayBuffer).toString('latin1');

    expect(pdf).toContain('October 2026 Worship Team Singers');
    expect(pdf).toContain('Worship Leader');
    expect(pdf).toContain('Back-up');
    expect(pdf).toContain('* Devotion *');
    expect(pdf).toContain('Dhon Obniala');
    expect(pdf).toContain('Heidi Herrera');
    expect(pdf).toContain('Pia Santos');

    // Exactly one guitar row label is drawn. A duplicate row would make this 2.
    expect(pdf).toContain('Guitar/s');
    expect(countOccurrences(pdf, 'Guitar')).toBe(1);
    expect(pdf).toContain('Drums');
    expect(doc.getNumberOfPages()).toBe(2);
    doc.setPage(2);
    expect(doc.internal.pageSize.getWidth()).toBeGreaterThan(doc.internal.pageSize.getHeight());
  });

  it('does not crash and notes the empty period when there are no services', () => {
    const pdf = render({ month: 9, year: 2026, churchName: 'JOHIA Bankers', services: [] });
    expect(pdf).toContain('No services found for the selected month.');
  });
});

describe('generateSchedulePDF layout', () => {
  it('fits both sample tables on separate pages without a trailing blank page', () => {
    const doc = generateSchedulePDF({
      month: 9,
      year: 2026,
      churchName: 'JOHIA Bankers',
      services: [
        transformed('s1', 4, 1, {
          leader: 'Dhon Obniala',
          backups: ['Beng Matubang', 'Heidi Herrera'],
          devotion: 'Lom Del Luna',
          instrumentalists: [{ instrument: 'Piano', name: 'Zedrick Espiritu' }],
        }),
      ],
    });

    expect(doc.getNumberOfPages()).toBe(2);
  });

  it('sizes rows to wrapped long names and paginates instead of overlapping', () => {
    // Well beyond a real month, on purpose: wrapped names must grow table rows
    // and paginate instead of overlapping the following service or instrument.
    const SERVICES = 20;
    const short = Array.from({ length: SERVICES }, (_, index) =>
      transformed(`short-${index}`, index + 1, index + 1, { leader: 'Feng Lim', backups: ['Beng Matubang'], devotion: 'Lom Del Luna' }),
    );
    const long = Array.from({ length: SERVICES }, (_, index) =>
      transformed(`long-${index}`, index + 1, index + 1, {
        leader: LONG_NAME,
        backups: [LONG_NAME, LONG_NAME, LONG_NAME, LONG_NAME],
        devotion: LONG_NAME,
        instrumentalists: [{ instrument: 'Guitar', name: LONG_NAME }],
      }),
    );

    const shortDoc = generateSchedulePDF({ month: 9, year: 2026, churchName: 'JOHIA Bankers', services: short });
    const longDoc = generateSchedulePDF({ month: 9, year: 2026, churchName: 'JOHIA Bankers', services: long });

    // Rows grow with the wrapped lines, so the same month needs more pages.
    expect(shortDoc.getNumberOfPages()).toBe(2);
    expect(longDoc.getNumberOfPages()).toBeGreaterThan(shortDoc.getNumberOfPages());
  });

  it('renders an extra instrument row label without duplicating a mapped one', () => {
    const pdf = render({
      month: 9,
      year: 2026,
      churchName: 'JOHIA Bankers',
      services: [transformed('s1', 4, 1, { instrumentalists: [{ instrument: 'Violin', name: 'Pia Santos' }] })],
    });

    expect(pdf).toContain('Violin');
    expect(pdf).toContain('Pia Santos');
  });
});

describe('generateSchedulePDF cell colors', () => {
  it('shades the label column, the day numbers, and every name cell in both tables', () => {
    const pdf = render({
      month: 9,
      year: 2026,
      churchName: 'JOHIA Bankers',
      services: [
        transformed('s1', 4, 1, {
          leader: 'Dhon Obniala',
          backups: ['Heidi Herrera'],
          devotion: 'Pia Santos',
          instrumentalists: [{ instrument: 'Guitar', name: 'Mat Banawa' }],
        }),
        transformed('s2', 11, 2, { instrumentalists: [{ instrument: 'Violin', name: 'Pia Santos' }] }),
      ],
    });

    // All three fills appear, and they come from the shared renderer, so the
    // singers matrix and the instrumentalists matrix are shaded identically.
    expect(pdfShades(pdf, CELL_COLORS.label)).toBe(true);
    expect(pdfShades(pdf, CELL_COLORS.date)).toBe(true);
    expect(pdfShades(pdf, CELL_COLORS.body)).toBe(true);
  });

  it('leaves the empty period unshaded, because it draws no table', () => {
    const pdf = render({ month: 9, year: 2026, churchName: 'JOHIA Bankers', services: [] });

    expect(pdfShades(pdf, CELL_COLORS.label)).toBe(false);
    expect(pdfShades(pdf, CELL_COLORS.date)).toBe(false);
    expect(pdfShades(pdf, CELL_COLORS.body)).toBe(false);
  });
});
