import jsPDF from 'jspdf';
import { TransformedService } from '@/lib/scheduling/service-transform';

export interface ScheduleForExport {
  /** 0-based month, matching `services.month` and `GET /api/schedule`. */
  month: number;
  year: number;
  churchName: string;
  churchLogoUrl?: string;
  services: (TransformedService & { assignments: Array<Record<string, unknown>> })[];
}

/** Body text size and the vertical rhythm used to size rows to their content. */
const CELL_FONT_SIZE = 8;
const CELL_LINE_HEIGHT = 3.5;
const CELL_PADDING = 2.5;
const TITLE_ROW_HEIGHT = 8;
const HEADER_ROW_HEIGHT = 8;

/**
 * Colors used by both export tables, sampled from the supplied layout examples.
 */
export const CELL_COLORS = {
  /** Blue merged title and column header cells. */
  header: { r: 181, g: 204, b: 243 }, // #B5CCF3
  /** Date cells in the singers table and instrument label cells. */
  label: { r: 255, g: 229, b: 156 }, // #FFE59C
  /** Instrumentalists' day-number header cells. */
  date: { r: 181, g: 204, b: 243 }, // #B5CCF3
  /** Member-name cells. Empty ones are shaded too, so the table reads as one grid. */
  body: { r: 225, g: 225, b: 225 }, // #E1E1E1
} as const;

function normalizeInstrument(instrument: string): string {
  return instrument.trim().toLowerCase();
}

/**
 * Split a cell's text into the lines it will actually occupy.
 *
 * Sizing rows from this measurement is what stops a long name from wrapping
 * into the row below: jsPDF's `maxWidth` wraps text but never grows the row, so
 * the wrap and the row height have to be driven from one place.
 */
function cellLines(doc: jsPDF, text: string, maxWidth: number): string[] {
  if (!text) return [];
  const lines = doc.splitTextToSize(text, Math.max(maxWidth, 1)) as unknown;
  if (Array.isArray(lines)) return lines as string[];
  return [String(lines)];
}

/** The height a row needs so that its tallest cell is fully visible. */
function rowHeightFor(lineCounts: number[]): number {
  return Math.max(1, ...lineCounts) * CELL_LINE_HEIGHT + CELL_PADDING;
}

function drawCenteredCell(doc: jsPDF, lines: string[], x: number, y: number, width: number, height: number): void {
  const textHeight = lines.length * CELL_LINE_HEIGHT;
  const firstBaseline = y + (height - textHeight) / 2 + CELL_LINE_HEIGHT - 1;
  lines.forEach((line, index) => {
    doc.text(line, x + width / 2, firstBaseline + CELL_LINE_HEIGHT * index, { align: 'center' });
  });
}

/**
 * Fills a cell's background and strokes its border. Fill first so the border
 * is drawn on top of the shading and stays visible at every page position.
 */
function fillCell(
  doc: jsPDF,
  x: number,
  y: number,
  width: number,
  height: number,
  color: { r: number; g: number; b: number },
): void {
  doc.setFillColor(color.r, color.g, color.b);
  doc.rect(x, y, width, height, 'F');
  doc.rect(x, y, width, height);
}

/** An instrument table row: its label, and the matcher that owns it. */
export interface InstrumentRow {
  label: string;
  /** True when this row owns the instrument. Case- and whitespace-insensitive. */
  matches: (instrument: string) => boolean;
}

/**
 * The four rows every sheet carries, each paired with the matcher that claims
 * its instruments.
 *
 * The label and its matcher MUST stay in one place. They used to live apart:
 * the fixed labels seeded a "seen" set of raw names while the cells matched by
 * category, so the live `Guitar` instrument missed the `Guitar/s` label and was
 * appended as a second Guitar row listing the same guitarists -- `Piano` did
 * the same thing to `Keys`. One matcher can neither shadow nor duplicate its
 * own row.
 */
const FIXED_INSTRUMENT_ROWS: ReadonlyArray<{
  label: string;
  matches: (instrument: string) => boolean;
}> = [
  { label: 'Guitar/s', matches: (instrument) => normalizeInstrument(instrument).includes('guitar') },
  { label: 'Keys', matches: (instrument) => /key|piano|organ/.test(normalizeInstrument(instrument)) },
  { label: 'Drums', matches: (instrument) => /drum|percussion/.test(normalizeInstrument(instrument)) },
  { label: 'Bass', matches: (instrument) => normalizeInstrument(instrument).includes('bass') },
];

/**
 * The instrument table's rows: the four fixed rows every sheet carries, plus
 * one row per instrument that matches none of them (e.g. `Violin`), in
 * first-seen order. Repeated spellings collapse onto the first one seen, so an
 * instrument can never be claimed by two rows.
 */
export function instrumentRows(services: ScheduleForExport['services']): InstrumentRow[] {
  const rows: InstrumentRow[] = FIXED_INSTRUMENT_ROWS.map((row) => ({ ...row }));
  const extras = new Map<string, string>();

  for (const service of services) {
    for (const player of service.instrumentalists || []) {
      const raw = (player.instrument || '').trim();
      const instrument = normalizeInstrument(raw);
      if (!instrument) continue;
      if (FIXED_INSTRUMENT_ROWS.some((row) => row.matches(instrument))) continue;
      if (!extras.has(instrument)) extras.set(instrument, raw);
    }
  }

  for (const [instrument, label] of extras) {
    rows.push({
      label,
      matches: (candidate) => {
        const normalized = normalizeInstrument(candidate);
        return normalized === instrument || normalized.includes(instrument);
      },
    });
  }

  return rows;
}

function drawTitleRow(doc: jsPDF, title: string, x: number, y: number, width: number): void {
  fillCell(doc, x, y, width, TITLE_ROW_HEIGHT, CELL_COLORS.header);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(title, x + width / 2, y + 6, { align: 'center' });
}

/** Render the singers layout: one service date per row and one role per column. */
function drawSingerTable(
  doc: jsPDF,
  options: {
    title: string;
    services: ScheduleForExport['services'];
    margin: number;
    startY: number;
  },
): number {
  const { title, services, margin } = options;
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - margin * 2;
  const widths = [0.13, 0.27, 0.35, 0.25].map((ratio) => contentWidth * ratio);
  const headers = ['Date', 'Worship Leader', 'Back-up', '* Devotion *'];
  let y = options.startY;

  const drawHeaders = () => {
    drawTitleRow(doc, title, margin, y, contentWidth);
    y += TITLE_ROW_HEIGHT;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(CELL_FONT_SIZE);
    let x = margin;
    headers.forEach((header, index) => {
      fillCell(doc, x, y, widths[index], HEADER_ROW_HEIGHT, CELL_COLORS.header);
      drawCenteredCell(doc, [header], x, y, widths[index], HEADER_ROW_HEIGHT);
      x += widths[index];
    });
    y += HEADER_ROW_HEIGHT;
  };

  drawHeaders();
  for (const service of services) {
    const day = new Date(service.date).getUTCDate().toString();
    const values = [
      day,
      service.leader_name !== 'Unassigned' ? service.leader_name : '',
      (service.backup_singers || []).map((backup) => backup.name).filter((name) => name && name !== 'Unassigned').join('\n'),
      service.devotion_name || '',
    ];
    const lines = values.map((value, index) => cellLines(doc, value, widths[index] - 4));
    const rowHeight = Math.max(10, rowHeightFor(lines.map((cell) => cell.length)) + 1);

    let x = margin;
    values.forEach((_, index) => {
      const color = index === 0 ? CELL_COLORS.label : CELL_COLORS.body;
      fillCell(doc, x, y, widths[index], rowHeight, color);
      doc.setFont('helvetica', index === 0 ? 'bold' : 'normal');
      doc.setFontSize(CELL_FONT_SIZE);
      drawCenteredCell(doc, lines[index], x, y, widths[index], rowHeight);
      x += widths[index];
    });
    y += rowHeight;
  }

  return y;
}

/** Render the instrumentalists layout: one instrument per row, one service per column. */
function drawInstrumentTable(
  doc: jsPDF,
  options: { title: string; services: ScheduleForExport['services']; margin: number; startY: number },
): void {
  const { title, services, margin } = options;
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - margin * 2;
  const labelWidth = contentWidth * 0.19;
  const dateWidth = (contentWidth - labelWidth) / services.length;
  let y = options.startY;

  const drawHeaders = () => {
    drawTitleRow(doc, title, margin, y, contentWidth);
    y += TITLE_ROW_HEIGHT;
    fillCell(doc, margin, y, labelWidth, HEADER_ROW_HEIGHT, CELL_COLORS.header);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(CELL_FONT_SIZE);
    services.forEach((service, index) => {
      const x = margin + labelWidth + dateWidth * index;
      fillCell(doc, x, y, dateWidth, HEADER_ROW_HEIGHT, CELL_COLORS.header);
      const day = new Date(service.date).getUTCDate().toString();
      drawCenteredCell(doc, [day], x, y, dateWidth, HEADER_ROW_HEIGHT);
    });
    y += HEADER_ROW_HEIGHT;
  };

  drawHeaders();
  const rows = instrumentRows(services);
  for (const row of rows) {
    const playersByService = services.map((service) =>
      (service.instrumentalists || [])
        .filter((player) => row.matches(player.instrument || ''))
        .map((player) => player.name)
        .filter((name) => name && name !== 'Unassigned')
        .join('\n'),
    );
    const cells = playersByService.map((value) => cellLines(doc, value, dateWidth - 4));
    const rowHeight = Math.max(9, rowHeightFor([1, ...cells.map((cell) => cell.length)]) + 1);

    fillCell(doc, margin, y, labelWidth, rowHeight, CELL_COLORS.label);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(CELL_FONT_SIZE);
    drawCenteredCell(doc, cellLines(doc, row.label, labelWidth - 4), margin, y, labelWidth, rowHeight);
    cells.forEach((lines, index) => {
      const x = margin + labelWidth + dateWidth * index;
      fillCell(doc, x, y, dateWidth, rowHeight, CELL_COLORS.body);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(CELL_FONT_SIZE);
      drawCenteredCell(doc, lines, x, y, dateWidth, rowHeight);
    });
    y += rowHeight;
  }
}

function drawBrand(doc: jsPDF, data: ScheduleForExport, margin: number): void {
  const logoSize = 11;
  if (data.churchLogoUrl) {
    try {
      const format = data.churchLogoUrl.toLowerCase().includes('data:image/jpeg') ? 'JPEG' : 'PNG';
      doc.addImage(data.churchLogoUrl, format, margin, 3, logoSize, logoSize);
    } catch {
      // Keep the branded text header if a stored logo cannot be rendered.
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(28, 43, 69);
  doc.text(data.churchName || 'JOHIA Bankers', margin + logoSize + 3, 8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6);
  doc.setTextColor(116, 125, 139);
  doc.text('WORSHIP TEAM SCHEDULE', margin + logoSize + 3, 12);
  doc.setTextColor(90, 90, 90);
  doc.text('Staff report: may include draft or incomplete weeks.', margin, 18);
  doc.setTextColor(0, 0, 0);
}

export function generateSchedulePDF(data: ScheduleForExport): jsPDF {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const margin = 10;
  const monthYear = new Date(data.year, data.month).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const sortedServices = [...data.services].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  drawBrand(doc, data, margin);

  if (sortedServices.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(0, 0, 0);
    doc.setFontSize(10);
    doc.text('No services found for the selected month.', margin, 32);
    return doc;
  }

  const singerBottom = drawSingerTable(doc, {
    title: `${monthYear} Worship Team Singers`,
    services: sortedServices,
    margin,
    startY: 21,
  });

  drawInstrumentTable(doc, {
    title: `${monthYear} Worship Team Instrumentalists`,
    services: sortedServices,
    margin,
    startY: singerBottom + 3,
  });

  return doc;
}
