import { after, NextRequest, NextResponse } from 'next/server';
import { requireStaff, getAdminClient } from '@/lib/auth/server';
import { generateSchedulePDF } from '@/lib/export/pdf';
import { activeMonthServices } from '@/lib/scheduling/month-workflow';
import { loadScheduleData } from '@/lib/scheduling/schedule-data';
import { transformServiceAssignments } from '@/lib/scheduling/service-transform';

export async function POST(request: NextRequest) {
  const auth = await requireStaff(request);
  if (auth instanceof Response) return auth;

  const body = await request.json().catch(() => null);
  const { month, year } = body || {};

  if (
    typeof month !== 'number' || !Number.isInteger(month) || month < 0 || month > 11 ||
    typeof year !== 'number' || !Number.isInteger(year)
  ) {
    return NextResponse.json({ error: 'month (0-11) and year are required.' }, { status: 400 });
  }

  try {
    const admin = getAdminClient();
    const { data: church } = await admin
      .from('churches')
      .select('name, logo_url')
      .eq('id', auth.churchId)
      .maybeSingle();

    const data = await loadScheduleData(auth.churchId, month, year);

    // Export every active week in the selected month, including drafts. Reuse the
    // month-workflow active set (drop archived rows, prefer amendments over their
    // originals) so a report never duplicates a logical week. Legacy
    // week_numbers/schedule_id fields are ignored: a stale client cannot narrow
    // a month export to one week (issue #162).
    const transformed = activeMonthServices(data.services)
      .map((service) => transformServiceAssignments(service, data.assignments));

    let logoDataUrl: string | undefined;
    if (church?.logo_url) {
      let url: URL | null = null;
      try {
        url = new URL(church.logo_url);
      } catch {
        url = null;
      }
      if (url && (url.protocol === 'http:' || url.protocol === 'https:')) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          const res = await fetch(url.toString(), { signal: controller.signal });
          if (res.ok) {
            const buf = await res.arrayBuffer();
            const b64 = Buffer.from(buf).toString('base64');
            const contentType = res.headers.get('content-type') || '';
            const mime = contentType.toLowerCase().includes('image/jpeg')
              ? 'image/jpeg'
              : contentType.toLowerCase().includes('image/png')
                ? 'image/png'
                : 'image/png';
            logoDataUrl = 'data:' + mime + ';base64,' + b64;
          }
        } catch {
          logoDataUrl = undefined;
        } finally {
          clearTimeout(timeout);
        }
      }
    }
    if (!logoDataUrl) {
      try {
        const fs = await import('node:fs/promises');
        const path = await import('node:path');
        const p = path.join(process.cwd(), 'public', 'icon-removebg-preview.png');
        const buf = await fs.readFile(p);
        logoDataUrl = 'data:image/png;base64,' + buf.toString('base64');
      } catch {
        // ignore missing/unreadable fallback
      }
    }

    const doc = generateSchedulePDF({
      month,
      year,
      churchName: church?.name || 'Worship Schedule',
      churchLogoUrl: logoDataUrl,
      services: transformed,
    });

    const pdfBuffer = doc.output('arraybuffer');
    const fileBuffer = Buffer.from(pdfBuffer as ArrayBuffer);
    const filename = 'schedule-' + (month + 1) + '-' + year + '.pdf';

    // Persist the generated file so the Exports page can list and re-download
    // it. Non-fatal: if recording fails the direct download still works; the
    // error is logged so the gap stays observable. The file is stored as an
    // explicit base64 string (PostgREST does not decode JSON base64 into
    // bytea), mirroring the base64 logo handling above.
    //
    // Dedup: remove any previously recorded all-month export for the same
    // church/month/year before inserting, so a repeated generation does not
    // create duplicate PDF records. week_numbers is always null because exports
    // intentionally include every week for the selected month (issue #162).
    //
    // Bookkeeping is deferred with after() so the PDF response is not blocked by
    // non-critical record maintenance. This is best-effort (not durable): if the
    // runtime ends before the callback completes, the export record may be
    // missing. The download contract and payload are unchanged.
    after(async () => {
      try {
        await admin
          .from('church_exports')
          .delete()
          .eq('church_id', auth.churchId)
          .eq('month', month)
          .eq('year', year)
          .eq('format', 'pdf')
          .is('week_numbers', null);
      } catch (dedupError) {
        console.error('Failed to deduplicate schedule export:', dedupError);
      }
      try {
        await admin.from('church_exports').insert({
          church_id: auth.churchId,
          created_by: auth.userId,
          month,
          year,
          week_numbers: null,
          format: 'pdf',
          filename,
          file_size: fileBuffer.byteLength,
          file_data_base64: fileBuffer.toString('base64'),
        });
      } catch (recordError) {
        console.error('Failed to record schedule export:', recordError);
      }
    });

    return new NextResponse(fileBuffer, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="' + filename + '"',
      },
    });
  } catch (error) {
    console.error('PDF export failed:', error);
    return NextResponse.json({ error: 'Could not generate the schedule PDF.' }, { status: 500 });
  }
}
