#!/usr/bin/env node
/**
 * Phase 0 backend baseline harness (issue #121).
 *
 * GET-only. Measures representative app API routes against a local prod server.
 * Never prints or persists tokens/credentials. Emits JSON + Markdown to an
 * output directory outside the repo by default.
 *
 * Token source (Decision 1, priority order):
 *   1. BASELINE_ACCESS_TOKEN env (existing operator-exported browser token)
 *   2. Direct Supabase Auth password-grant sign-in (local, outside the app)
 *      using NEXT_PUBLIC_SUPABASE_URL + NEXT_PUBLIC_SUPABASE_ANON_KEY and
 *      BASELINE_STAFF_EMAIL/BASELINE_STAFF_PASSWORD (or ADMIN_LOGIN_* derived).
 *
 * The sign-in uses the existing @supabase/supabase-js dependency only. It does
 * NOT call /api/auth/name. Credentials/tokens are never logged.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { createClient } from '@supabase/supabase-js';

const HEAVY_MAX = 20;
const MEDIUM_MAX = 30;
const LIGHT_MAX = 50;
const TOTAL_MAX = 500;
const WARMUP = 2;

const ALLOWLIST = [
  // light
  { path: '/api/auth/me', tier: 'light', note: 'auth context; includes +1 PostgREST when memberId present' },
  { path: '/api/events', tier: 'light', note: 'single-query GET' },
  { path: '/api/export/list', tier: 'light', note: 'single-query GET' },
  { path: '/api/export/periods', tier: 'light', note: 'single-query GET' },
  { path: '/api/availability', tier: 'light', note: 'single-query GET (role-dependent)' },
  { path: '/api/members/options', tier: 'light', note: '6 round trips (static audit)' },
  // medium
  { path: '/api/schedule/readiness', tier: 'medium', note: 'readiness; ~9 round trips (static audit)' },
  { path: '/api/analytics', tier: 'medium', note: '~8 round trips (static audit)' },
  { path: '/api/ministries', tier: 'medium', note: '~8 round trips (static audit)' },
  { path: '/api/members', tier: 'medium', note: '4 round trips (embeds same statement)' },
  { path: '/api/availability/submission', tier: 'medium', note: '3-7 round trips (static audit)' },
  // heavy
  { path: '/api/schedule', tier: 'heavy', note: 'heaviest; ~20 round trips (static audit)' },
  { path: '/api/devotion', tier: 'heavy', note: '~15 round trips (static audit)' },
  { path: '/api/announcements', tier: 'light', note: '~5 round trips (static audit)' },
];

const ALLOWED_PATHS = new Set(ALLOWLIST.map((e) => e.path));

function usage() {
  return [
    'Usage: node scripts/backend-baseline.mjs --base-url http://127.0.0.1:3000 [--month 0] [--year 2026] [--out-dir <dir>]',
    '',
    'Env (token, priority order):',
    '  BASELINE_ACCESS_TOKEN          Existing operator-exported browser token (preferred)',
    '  NEXT_PUBLIC_SUPABASE_URL       Supabase URL (for Decision 1 path 2)',
    '  NEXT_PUBLIC_SUPABASE_ANON_KEY  Supabase anon key (for Decision 1 path 2)',
    '  BASELINE_STAFF_EMAIL           Staff email for direct sign-in (optional)',
    '  BASELINE_STAFF_PASSWORD        Staff password for direct sign-in (optional)',
    '  ADMIN_LOGIN_USERNAME           Fallback username; email derived as <username>@johiabankers.com',
    '  ADMIN_LOGIN_PASSWORD           Fallback password',
    '  BASELINE_ALLOW_REMOTE=1        Required to target non-localhost base URL',
    '',
    'Safety: GET-only allowlist. No tokens/credentials are printed or written.',
  ].join('\n');
}

async function loadDotEnvLocal() {
  // Safe local convenience: load .env.local only when present and only for missing keys.
  // Values are never printed.
  const envPath = path.resolve(process.cwd(), '.env.local');
  let content;
  try {
    content = await readFile(envPath, 'utf8');
  } catch {
    return;
  }
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!key || process.env[key] != null) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

function parseArgs(argv) {
  const args = {
    baseUrl: 'http://127.0.0.1:3000',
    month: new Date().getMonth(),
    year: new Date().getFullYear(),
    outDir: path.join(tmpdir(), `johia-backend-baseline-${Date.now()}`),
    heavy: 20,
    medium: 20,
    light: 20,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      console.log(usage());
      process.exit(0);
    } else if (arg === '--base-url') {
      args.baseUrl = argv[++i] ?? '';
    } else if (arg === '--month') {
      args.month = Number(argv[++i]);
    } else if (arg === '--year') {
      args.year = Number(argv[++i]);
    } else if (arg === '--out-dir') {
      args.outDir = argv[++i] ?? args.outDir;
    } else if (arg === '--heavy') {
      args.heavy = Number(argv[++i]);
    } else if (arg === '--medium') {
      args.medium = Number(argv[++i]);
    } else if (arg === '--light') {
      args.light = Number(argv[++i]);
    } else {
      console.error(`Unknown argument: ${arg}`);
      console.error(usage());
      process.exit(2);
    }
  }
  return args;
}

function assertSafeBaseUrl(baseUrl) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    console.error('Invalid --base-url.');
    process.exit(2);
  }
  const isLocal = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (!isLocal && process.env.BASELINE_ALLOW_REMOTE !== '1') {
    console.error('Refusing non-localhost base URL without BASELINE_ALLOW_REMOTE=1.');
    process.exit(2);
  }
  if (url.username || url.password) {
    console.error('Refusing base URL containing credentials.');
    process.exit(2);
  }
  return url;
}

function capForTier(tier, args) {
  if (tier === 'heavy') return Math.min(args.heavy, HEAVY_MAX);
  if (tier === 'medium') return Math.min(args.medium, MEDIUM_MAX);
  return Math.min(args.light, LIGHT_MAX);
}

function withParams(endpoint, month, year) {
  const needsMonthYear = new Set(['/api/schedule/readiness', '/api/schedule', '/api/devotion', '/api/availability/submission']);
  if (!needsMonthYear.has(endpoint)) return endpoint;
  const q = new URLSearchParams({ month: String(month), year: String(year) });
  return `${endpoint}?${q.toString()}`;
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

function round(value) {
  return Number(value.toFixed(2));
}

function summarize(samples) {
  const ok = samples.filter((s) => s.ok);
  const durations = ok.map((s) => s.durationMs);
  const bytes = ok.map((s) => s.responseBytes);
  return {
    samples: samples.length,
    ok: ok.length,
    errors: samples.length - ok.length,
    errorStatuses: samples.filter((s) => !s.ok).map((s) => s.status),
    p50Ms: durations.length ? round(percentile(durations, 50)) : null,
    p95Ms: durations.length ? round(percentile(durations, 95)) : null,
    minMs: durations.length ? round(Math.min(...durations)) : null,
    maxMs: durations.length ? round(Math.max(...durations)) : null,
    p50Bytes: bytes.length ? round(percentile(bytes, 50)) : null,
    p95Bytes: bytes.length ? round(percentile(bytes, 95)) : null,
    maxBytes: bytes.length ? Math.max(...bytes) : null,
  };
}

async function obtainToken() {
  const direct = process.env.BASELINE_ACCESS_TOKEN?.trim();
  if (direct) return { token: direct, source: 'BASELINE_ACCESS_TOKEN env (operator-exported browser token; not created by harness)' };

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anon) return { token: null, source: 'No token available (missing BASELINE_ACCESS_TOKEN and Supabase env for direct sign-in).' };

  const email = process.env.BASELINE_STAFF_EMAIL?.trim() || (() => {
    const username = process.env.ADMIN_LOGIN_USERNAME?.trim();
    if (!username) return null;
    return `${username.toLowerCase()}@johiabankers.com`;
  })();
  const password = process.env.BASELINE_STAFF_PASSWORD ?? process.env.ADMIN_LOGIN_PASSWORD ?? null;
  if (!email || !password) {
    return { token: null, source: 'No token available (missing staff credentials for permitted direct sign-in path).' };
  }

  // Direct Supabase Auth password-grant sign-in (local, outside the app). No /api/auth/name call.
  // Uses the existing dependency only and holds the token in memory; never printed/persisted.
  try {
    const supabase = createClient(url, anon, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || typeof data.session?.access_token !== 'string') {
      return { token: null, source: 'Direct Supabase sign-in failed (credentials invalid or auth unavailable). No token obtained.' };
    }
    return {
      token: data.session.access_token,
      source: 'Direct Supabase Auth password-grant sign-in (local, outside app; one auth session may have been created; no application-domain table written by baseline process).',
    };
  } catch {
    return { token: null, source: 'Direct Supabase sign-in failed (network/error). No token obtained.' };
  }
}

async function measureEndpoint(baseUrl, endpointPath, token) {
  const url = new URL(endpointPath, baseUrl);
  // Safety: allowlist only (path without query must be allowlisted).
  const pathOnly = url.pathname;
  if (!ALLOWED_PATHS.has(pathOnly)) {
    console.error(`Refusing non-allowlisted path: ${pathOnly}`);
    process.exit(2);
  }
  const started = performance.now();
  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      redirect: 'manual',
    });
  } catch (error) {
    return {
      ok: false,
      status: 0,
      durationMs: round(performance.now() - started),
      responseBytes: 0,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  const durationMs = round(performance.now() - started);
  const body = await response.arrayBuffer();
  return {
    ok: response.status >= 200 && response.status < 300,
    status: response.status,
    durationMs,
    responseBytes: body.byteLength,
  };
}

function toMarkdown(report) {
  const lines = [];
  lines.push('# Backend Baseline Harness Output (issue #121)');
  lines.push('');
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push(`Base URL: ${report.baseUrl}`);
  lines.push(`Token source: ${report.tokenSource}`);
  lines.push(`Warm-up per endpoint: ${report.warmup}`);
  lines.push(`Total measured requests: ${report.totalMeasuredRequests} (cap ${TOTAL_MAX})`);
  lines.push('');
  lines.push('## Measured endpoints');
  lines.push('');
  lines.push('| Endpoint | Tier | Samples | OK | Errors | p50 ms | p95 ms | min ms | max ms | p50 bytes | p95 bytes | max bytes | Statuses |');
  lines.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|');
  for (const row of report.results) {
    const s = row.summary;
    lines.push(`| \`${row.endpoint}\` | ${row.tier} | ${s.samples} | ${s.ok} | ${s.errors} | ${s.p50Ms ?? ''} | ${s.p95Ms ?? ''} | ${s.minMs ?? ''} | ${s.maxMs ?? ''} | ${s.p50Bytes ?? ''} | ${s.p95Bytes ?? ''} | ${s.maxBytes ?? ''} | ${s.errorStatuses.join(',') || '-'} |`);
  }
  lines.push('');
  lines.push('## Not measured (harness scope)');
  lines.push('');
  for (const item of report.notMeasured) {
    lines.push(`- ${item}`);
  }
  lines.push('');
  lines.push('## Notes');
  lines.push('');
  lines.push('- GET-only allowlist. No mutating app API calls were made.');
  lines.push('- No Authorization token, cookie, apikey, or credential value is included in this output.');
  lines.push('- Response bodies were measured for size only and not persisted.');
  lines.push('- Latency numbers are from this local run only; not production SLOs.');
  return `${lines.join('\n')}\n`;
}

async function writeReport(outDir, report) {
  await mkdir(outDir, { recursive: true });
  const jsonPath = path.join(outDir, 'backend-baseline.json');
  const mdPath = path.join(outDir, 'backend-baseline.md');
  const json = `${JSON.stringify(report, null, 2)}\n`;
  const md = toMarkdown(report);
  await writeFile(jsonPath, json, 'utf8');
  await writeFile(mdPath, md, 'utf8');
  // Print only safe metadata and output paths.
  console.log('Baseline output written:');
  console.log(`- ${jsonPath}`);
  console.log(`- ${mdPath}`);
  console.log(`Total measured requests: ${report.totalMeasuredRequests}`);
  console.log(`Token source: ${report.tokenSource}`);
}

async function main() {
  await loadDotEnvLocal();
  const args = parseArgs(process.argv);
  const baseUrl = assertSafeBaseUrl(args.baseUrl);
  if (!Number.isInteger(args.month) || args.month < 0 || args.month > 11) {
    console.error('Invalid --month (expected 0-11).');
    process.exit(2);
  }
  if (!Number.isInteger(args.year) || args.year < 2000 || args.year > 2100) {
    console.error('Invalid --year.');
    process.exit(2);
  }
  for (const [name, value] of [['heavy', args.heavy], ['medium', args.medium], ['light', args.light]]) {
    if (!Number.isInteger(value) || value < 1) {
      console.error(`Invalid --${name} iteration count.`);
      process.exit(2);
    }
  }

  const plannedTotal = ALLOWLIST.reduce((sum, entry) => sum + capForTier(entry.tier, args), 0);
  if (plannedTotal > TOTAL_MAX) {
    console.error(`Planned measured requests ${plannedTotal} exceed cap ${TOTAL_MAX}.`);
    process.exit(2);
  }

  const { token, source: tokenSource } = await obtainToken();
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: baseUrl.origin,
    tokenSource,
    warmup: WARMUP,
    month: args.month,
    year: args.year,
    plannedMeasuredRequests: plannedTotal,
    totalMeasuredRequests: 0,
    results: [],
    notMeasured: [
      'GET /api/export/download/[id] - NOT MEASURED (no stable non-secret export id may be embedded; runtime discovery would require response chaining and risks tenant-identifier handling).',
      'GET /api/song-lineups - NOT MEASURED with staff token (requires member-role token; staff memberId is null).',
      'All POST/PUT/PATCH/DELETE app API handlers - NOT MEASURED (mutating; out of Phase 0 scope).',
      'POST /api/auth/name - NOT MEASURED / FORBIDDEN for baseline (mutating auth provisioning path).',
    ],
  };

  if (!token) {
    // Do not attempt requests without token.
    for (const entry of ALLOWLIST) {
      report.results.push({
        endpoint: withParams(entry.path, args.month, args.year),
        tier: entry.tier,
        note: entry.note,
        summary: summarize([]),
        status: 'NOT MEASURED - no permitted token available',
      });
    }
  } else {
    for (const entry of ALLOWLIST) {
      const endpoint = withParams(entry.path, args.month, args.year);
      // Warm-up (discarded)
      for (let i = 0; i < WARMUP; i += 1) {
        const warm = await measureEndpoint(baseUrl, endpoint, token);
        if (warm.status === 401 || warm.status === 403) {
          console.error(`Aborting: received ${warm.status} during warm-up. Token/credentials not printed.`);
          process.exit(1);
        }
      }

      const iterations = capForTier(entry.tier, args);
      const samples = [];
      for (let i = 0; i < iterations; i += 1) {
        const sample = await measureEndpoint(baseUrl, endpoint, token);
        samples.push(sample);
        report.totalMeasuredRequests += 1;
        if (sample.status === 401 || sample.status === 403) {
          console.error(`Aborting: received ${sample.status} during measurement. Token/credentials not printed.`);
          // Still write partial report below.
          report.results.push({
            endpoint,
            tier: entry.tier,
            note: entry.note,
            summary: summarize(samples),
            status: `ABORTED - HTTP ${sample.status}`,
          });
          await writeReport(args.outDir, report);
          process.exit(1);
        }
      }

      report.results.push({
        endpoint,
        tier: entry.tier,
        note: entry.note,
        summary: summarize(samples),
        status: 'MEASURED',
      });
    }
  }

  await writeReport(args.outDir, report);
}

main().catch((error) => {
  // Do not print error objects that might contain request config with auth headers.
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Baseline harness failed: ${message}`);
  process.exit(1);
});
