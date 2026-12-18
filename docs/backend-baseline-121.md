# Backend Performance Baseline (Issue #121, Phase 0)

Status: COMPLETE (Phase 0 baseline captured) - static/query-shape baseline and live endpoint latency sampling are in place. 13 allowlisted GET endpoints were measured against a local production server (280 measured request samples, cap 500, warm-up 2/endpoint). `/api/availability/submission` is NOT MEASURED because it requires a tenant `member_id` parameter not embedded by the harness. No production code, schema, auth, or scheduling behavior was changed.

Reference: https://github.com/Prynxle/worship_scheduler/issues/121

## 1. Purpose

This document records the pre-optimization backend baseline for the worship scheduler before any Phase 1-3 optimization work. Phase 0 only: establish a measured baseline (p50/p95 latency, Supabase round trips, slow queries, response sizes, error rates) for representative tenant workloads and confirm which endpoints are actually user-facing bottlenecks. No route behavior, schema, RLS, auth, or scheduling rule was changed.

All values below are labeled as `Static (source-audited)`, `Test-verified (mocked)`, `Observed (read-only SQL evidence)`, or `NOT MEASURED`.

## 2. Scope and hard constraints

- Phase 0 only. Phases 1-3 (implementation/optimization) are out of scope.
- No mutating app API call was executed against the shared Supabase project. This includes all POST/PUT/PATCH/DELETE handlers and `POST /api/auth/name`.
- No schedule was claimed valid or invalid; the validator was not run.
- No tenant identifiers are recorded (no church/user/member/export/submission IDs, no names/emails/phones, no Supabase project ref/URL, no production URL, no tokens/secrets).
- Aggregate counts only where data context is mentioned.

## 3. Commit, environment, and tooling

| Item | Value |
|---|---|
| Branch | `feature/issue-121-phase0-backend-baseline` (existing) |
| Baseline HEAD (before Phase 0 artifacts) | `555a51e` (`Merge pull request #192 from Prynxle/fix/issue-122-phase5-validation`) |
| Node | `v26.7.0` (local) |
| npm | `11.19.0` (local) |
| Next.js | `16.2.12` (repo dependency) |
| Supabase JS | `@supabase/supabase-js` `^2.102.1` (repo dependency) |
| Measurement harness | `scripts/backend-baseline.mjs` (dependency-free Node `.mjs`, GET-only allowlist) |
| Harness output location | Temp directory outside the repo (default); path not recorded here |
| Production server target | `http://127.0.0.1:3000` (localhost prod server only; default) |

### Token / auth handling (Decision 1, binding)

- Priority 1 (`BASELINE_ACCESS_TOKEN` env): not present.
- Priority 2 (permitted, used): direct Supabase Auth password-grant sign-in was performed locally outside the app using already-configured environment credentials (no `/api/auth/name` call). The access token was held in process memory only; never printed, logged, or persisted.
- Record: one auth session may have been created by the direct password-grant path. No application-domain table was written by the baseline process. No mutating app API endpoint was called.

## 4. Method

### Static source audit (source-audited)

- Counted Supabase round trips by reading route handlers and the shared loaders:
  - `getAuthContext()` (`src/lib/auth/server.ts`): 3 sequential round trips when a token is present: `admin.auth.getUser` (auth HTTP) + `users` lookup by `auth_id` + `members` lookup by `user_id` + `church_id`. Returns `null` early when no bearer token.
  - `requireStaff()` adds no I/O (role check on the resolved context).
  - `GET /api/auth/me` adds +1 PostgREST round trip when `context.memberId` is set (reads `member_instruments`).
  - `loadAvailabilityReadiness()` (`src/lib/scheduling/availability-readiness.ts`): 6 round trips in the full participant+submission path (ministries, roles, member_roles, members, availability_submissions, availability pending rows). Fewer when there are no role IDs / no participants / no submitted rows.
  - `loadScheduleData()` (`src/lib/scheduling/schedule-data.ts`): 11 round trips in the representative path (3 sequential barriers): barrier 1 = ministries + churches + members (3, parallel); barrier 2 = services(selected month) + services(month rows) (2, parallel); barrier 3 = member_roles + member_skills + availability + ministry_rules + instruments (5, parallel); then schedule_assignments (1). The assignments query is skipped when there are no month service IDs (would be 10 in that empty case).

### Test-verified round-trip counts (mocked)

- `src/lib/observability/roundtrip-counter.ts` provides an AsyncLocalStorage-scoped counting fetch wrapper (Phase 0 isolated utility only; not imported by production/runtime code).
- `src/lib/observability/schedule-data-roundtrips.test.ts` drives the real `loadScheduleData()` and `loadAvailabilityReadiness()` against a counting fetch + mocked Supabase HTTP responses (placeholder URL/key; no real secrets, no network). It verifies:
  - `loadAvailabilityReadiness()` = 6 round trips with path sequence `/rest/v1/ministries`, `/rest/v1/roles`, `/rest/v1/member_roles`, `/rest/v1/members`, `/rest/v1/availability_submissions`, `/rest/v1/availability`.
  - `loadScheduleData()` = 11 round trips with path sequence `/rest/v1/ministries`, `/rest/v1/churches`, `/rest/v1/members`, `/rest/v1/services`, `/rest/v1/services`, `/rest/v1/member_roles`, `/rest/v1/member_skills`, `/rest/v1/availability`, `/rest/v1/ministry_rules`, `/rest/v1/instruments`, `/rest/v1/schedule_assignments`.
  - Composition: `loadScheduleData + loadAvailabilityReadiness = 17` round trips.
- `src/lib/observability/roundtrip-counter.test.ts` verifies exact counts, interleaved `Promise.all` store attribution isolation, rejection recording (`status 0` + rethrow), byte capture/body preservation, URL normalization, and that serialized records contain no Authorization/apikey/cookie/token-shaped values.
- `src/lib/observability/boundaries.test.ts` verifies the counter module imports only `node:async_hooks` and is not imported by `src/app/**` or any `'use client'` module.

### Live latency harness (MEASURED)

- Harness: `node scripts/backend-baseline.mjs --base-url http://127.0.0.1:3000 --heavy 20 --medium 20 --light 20`.
- Safety controls (binding): localhost-only by default; non-localhost requires `BASELINE_ALLOW_REMOTE=1`; GET-only allowlist; unknown/non-allowlisted method/path exits with code 2; warm-up 2 requests/endpoint discarded; per-tier caps (heavy 20, medium 30, light 50); total measured requests cap 500; abort on 401/403 without echoing token; response bodies measured for size only and not persisted; output JSON+Markdown to temp dir outside repo.
- Actual run (2026-12-15): 280 measured request samples (cap 500), warm-up 2/endpoint, concurrency 1, local production server (`next start`, localhost). Token obtained by Decision 1 path 2. 13 endpoints: 20/20 HTTP 200. `/api/availability/submission`: 20/20 invalid-parameter 400 responses because required `member_id` was not supplied; latency NOT MEASURED for that endpoint.
- Estimated auth/PostgREST round-trip budget (static estimate, not an observed request trace): the 14 allowlisted endpoints sum to approximately 97-102 round trips per full cycle (minimum uses `GET /api/auth/me` = 3 and `GET /api/availability/submission` = 3; maximum uses 4 and 7). At 20 measured iterations plus 2 discarded warm-ups per endpoint, the estimated total is approximately 2,040-2,142 auth/PostgREST round trips, below the 4,000 hard ceiling.

## 5. Representative endpoint inventory (every app API route)

Classification: `MEASURE` = allowlisted for live latency sampling when a permitted token is available; `NOT MEASURED` = excluded by Phase 0 safety/scope rules.

| Route | Methods | Static round trips (source-audited) | Phase 0 measurement | Reason / note |
|---|---|---:|---|---|
| `/api/analytics` | GET | 8 | MEASURE (allowlisted) | `getAuthContext` (3) + requireStaff (0) + 5 analytics queries. MEASURED: 20/20 HTTP 200, 0 errors; see section 6. |
| `/api/announcements` | GET, POST | 5 (GET) | MEASURE (GET allowlisted) | GET: auth (3) + 2 queries. POST is mutating. MEASURED: 20/20 HTTP 200, 0 errors; see section 6. |
| `/api/auth/admin` | POST | n/a | NOT MEASURED | Mutating auth/admin path. |
| `/api/auth/me` | GET | 3-4 | MEASURE (allowlisted) | auth (3) + 1 `member_instruments` query when `memberId` present. MEASURED: 20/20 HTTP 200, 0 errors; see section 6. |
| `/api/auth/name` | POST | n/a | NOT MEASURED / FORBIDDEN | Mutating auth provisioning/session path; explicitly forbidden for baseline. |
| `/api/availability` | GET, POST | 4 (GET, static) | MEASURE (GET allowlisted) | GET: auth (3) + 1 query (role-dependent). POST mutating. MEASURED: 20/20 HTTP 200, 0 errors; see section 6. |
| `/api/availability/reset` | POST | n/a | NOT MEASURED | Mutating; destructive/reset path. |
| `/api/availability/submission` | GET, PUT | 3-7 (GET, static) | NOT MEASURED | GET requires a `member_id` tenant identifier for staff callers (or a member-role token); embedding/discovering tenant identifiers is out of Phase 0 scope. PUT mutating. |
| `/api/devotion` | GET, POST | 15 (GET, static) | MEASURE (GET allowlisted) | GET: auth (3) + 12 queries (month services/assignments/overrides/devotions + lookups). POST mutating. MEASURED: 20/20 HTTP 200, 0 errors; see section 6. |
| `/api/events` | GET, POST | 4 (GET) | MEASURE (GET allowlisted) | GET: auth (3) + 1 query. POST mutating. MEASURED: 20/20 HTTP 200, 0 errors; see section 6. |
| `/api/export` | POST | n/a | NOT MEASURED | Mutating (creates export). |
| `/api/export/[id]` | DELETE | n/a | NOT MEASURED | Mutating. |
| `/api/export/delete` | POST | n/a | NOT MEASURED | Mutating. |
| `/api/export/delete/[id]` | DELETE | n/a | NOT MEASURED | Mutating. |
| `/api/export/download/[id]` | GET | 4 (static) | NOT MEASURED | No stable non-secret export id may be embedded; runtime discovery would require response chaining and risks tenant-identifier handling. |
| `/api/export/list` | GET | 4 (static) | MEASURE (allowlisted) | auth (3) + 1 list query. MEASURED: 20/20 HTTP 200, 0 errors; see section 6. |
| `/api/export/pdf` | POST | n/a | NOT MEASURED | Mutating (generates PDF/export). |
| `/api/export/periods` | GET | 4 (static) | MEASURE (allowlisted) | auth (3) + 1 query. MEASURED: 20/20 HTTP 200, 0 errors; see section 6. |
| `/api/members` | GET, POST | 4 (GET) | MEASURE (GET allowlisted) | GET: auth (3) + 1 embedded select (same PostgREST statement). POST mutating. MEASURED: 20/20 HTTP 200, 0 errors; see section 6. |
| `/api/members/[id]` | GET, PATCH, DELETE | 4 (GET, static) | NOT MEASURED | Dynamic id; mutating methods present. Not in allowlist. |
| `/api/members/options` | GET | 6 (static) | MEASURE (allowlisted) | auth (3) + 3 option queries. MEASURED: 20/20 HTTP 200, 0 errors; see section 6. |
| `/api/ministries` | GET, POST | 8 (GET, static) | MEASURE (GET allowlisted) | GET: auth (3) + 5 queries. POST mutating. MEASURED: 20/20 HTTP 200, 0 errors; see section 6. |
| `/api/schedule` | GET, POST | 20 (GET, static) | MEASURE (GET allowlisted) | Heaviest read: auth (3) + `loadAvailabilityReadiness` (6) + `loadScheduleData` (11) = 20. POST mutating. MEASURED: 20/20 HTTP 200, 0 errors; see section 6. |
| `/api/schedule/[serviceId]/assignments` | PUT | n/a | NOT MEASURED | Mutating. |
| `/api/schedule/[serviceId]/publish` | POST | n/a | NOT MEASURED | Mutating. |
| `/api/schedule/[serviceId]/revision` | POST | n/a | NOT MEASURED | Mutating. |
| `/api/schedule/month/publish` | POST | n/a | NOT MEASURED | Mutating. |
| `/api/schedule/month/validate` | POST | n/a | NOT MEASURED | Mutating. |
| `/api/schedule/readiness` | GET | 9 (static) | MEASURE (GET allowlisted) | auth (3) + `loadAvailabilityReadiness` (6). MEASURED: 20/20 HTTP 200, 0 errors; see section 6. |
| `/api/song-lineups` | GET, POST | 4+ (GET, static) | NOT MEASURED | GET requires member-role token (`memberId && role==='member'`); staff token has `memberId: null` so not measurable with staff credential. POST mutating. |
| `/api/song-lineups/[serviceId]` | PATCH | n/a | NOT MEASURED | Mutating. |
| `/api/validation` | POST | n/a | NOT MEASURED | Mutating/validation action path. |

Inventory covers every `src/app/api/**/route.ts` file present at HEAD (32 route files, 32 rows).

## 6. Latency / response size / error rates (live, localhost production server)

Measured 2026-12-15 against `npm run start -- --hostname 127.0.0.1 --port 3000` (local production build). 20 samples/endpoint, 2 warm-up discarded, concurrency 1. Month/year params used: month=11, year=2026. Latency values are nearest-rank percentiles from the harness; response bytes are response body byte lengths; error rate counts non-2xx responses.

| Endpoint | Tier | Samples | OK | Errors | p50 ms | p95 ms | min ms | max ms | p50 bytes | p95 bytes | Error rate | Status |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `/api/auth/me` | light | 20 | 20 | 0 | 472.55 | 633.87 | 367.01 | 675.77 | 208 | 208 | 0% | MEASURED |
| `/api/events` | light | 20 | 20 | 0 | 593.00 | 813.87 | 498.52 | 1465.90 | 3366 | 3366 | 0% | MEASURED |
| `/api/export/list` | light | 20 | 20 | 0 | 594.18 | 981.31 | 533.58 | 1078.43 | 271 | 271 | 0% | MEASURED |
| `/api/export/periods` | light | 20 | 20 | 0 | 604.18 | 1080.00 | 510.49 | 1200.78 | 56 | 56 | 0% | MEASURED |
| `/api/availability` | light | 20 | 20 | 0 | 463.98 | 697.28 | 368.43 | 724.77 | 21 | 21 | 0% | MEASURED |
| `/api/members/options` | light | 20 | 20 | 0 | 869.78 | 1043.14 | 766.25 | 1123.72 | 1363 | 1363 | 0% | MEASURED |
| `/api/schedule/readiness?month={m}&year={y}` | medium | 20 | 20 | 0 | 1167.40 | 1536.76 | 1048.45 | 1537.51 | 3847 | 3847 | 0% | MEASURED |
| `/api/analytics` | medium | 20 | 20 | 0 | 1037.94 | 1430.24 | 817.52 | 1463.38 | 7518 | 7518 | 0% | MEASURED |
| `/api/ministries` | medium | 20 | 20 | 0 | 822.60 | 1027.77 | 720.30 | 1162.02 | 6042 | 6042 | 0% | MEASURED |
| `/api/members` | medium | 20 | 20 | 0 | 712.72 | 890.91 | 602.61 | 1033.72 | 33650 | 33650 | 0% | MEASURED |
| `/api/availability/submission?month={m}&year={y}` | medium | 20 | 0 | 20 | n/a | n/a | n/a | n/a | n/a | n/a | 100% (400) | NOT MEASURED (requires member_id tenant identifier; invalid-parameter responses excluded from latency statistics) |
| `/api/schedule?month={m}&year={y}` | heavy | 20 | 20 | 0 | 2204.21 | 2705.15 | 1856.58 | 3110.47 | 36233 | 36233 | 0% | MEASURED |
| `/api/devotion?month={m}&year={y}` | heavy | 20 | 20 | 0 | 1282.40 | 1467.72 | 1102.14 | 1767.66 | 15 | 15 | 0% | MEASURED |
| `/api/announcements` | light | 20 | 20 | 0 | 832.12 | 1102.33 | 687.30 | 1360.17 | 54 | 54 | 0% | MEASURED |

The harness recorded 280 measured request samples (cap 500), plus 2 discarded warm-up requests per endpoint. No 401/403 was observed. All latency values are local wall-clock values against a local prod server; they include localhost network and Supabase round-trip time but are not production/Vercel edge SLOs.

## 7. Supabase round-trip baseline (static + test-verified)

| Flow / endpoint | Auth round trips | Domain round trips | Total | Evidence |
|---|---:|---:|---:|---|
| `getAuthContext()` | 3 | 0 | 3 | Static (source-audited): `auth.getUser` + `users` + `members` |
| `GET /api/auth/me` (member context) | 3 | 1 | 4 | Static: auth (3) + `member_instruments` (1) |
| `loadAvailabilityReadiness()` full path | 0 | 6 | 6 | Test-verified (mocked counting fetch) + static audit |
| `loadScheduleData()` representative path | 0 | 11 | 11 | Test-verified (mocked counting fetch) + static audit |
| `GET /api/schedule/readiness` | 3 | 6 | 9 | Static composition: auth + readiness |
| `GET /api/schedule` | 3 | 17 | 20 | Static composition: auth + readiness + schedule data |
| `GET /api/devotion` | 3 | 12 | 15 | Static audit |
| `GET /api/analytics` | 3 | 5 | 8 | Static audit |
| `GET /api/ministries` | 3 | 5 | 8 | Static audit |
| `GET /api/members` | 3 | 1 | 4 | Static audit (embedded select = one PostgREST statement) |
| `GET /api/members/options` | 3 | 3 | 6 | Static audit |
| `GET /api/announcements` | 3 | 2 | 5 | Static audit |
| `GET /api/events` | 3 | 1 | 4 | Static audit |
| `GET /api/export/list` | 3 | 1 | 4 | Static audit |
| `/api/export/periods` | 3 | 1 | 4 | Static audit |
| `GET /api/availability` | 3 | 1 | 4 | Static audit (role-dependent) |
| `GET /api/availability/submission` | 3 | 0-4 | 3-7 | Static audit (role/param dependent) |

Notes:
- Counts are PostgREST/auth HTTP round trips, not SQL statement count inside Postgres.
- `loadScheduleData()` issues two `services` queries in parallel (selected-month services + month service rows for monthly assignment context) - both counted.
- Real-world counts can be lower when optional branches are empty (no participants, no submitted IDs, no month service IDs) or higher when additional role-specific queries apply.
- `/api/availability/submission` round-trip counts remain static-only because its latency was not captured; its captured responses were invalid-parameter 400 responses after auth only.

## 8. Slow-query / DB evidence (read-only, observed)

Source: read-only SQL executed by the Builder through Supabase MCP on `2026-12-15`, plus planner-provided evidence where noted (shared project, not isolated to a single endpoint run). Aggregate only; no tenant identifiers. Diagnostic SQL itself may have added entries to `pg_stat_statements`.

### pg_stat_statements (observed)

- `pg_stat_statements` installed (`extversion = 1.11`); `pg_stat_statements_info.dealloc = 0`; `stats_reset = 2026-11-03T16:25:55Z` (stats window not clean/isolated).
- Total distinct statements at Builder re-check: 756 (planner context previously observed 740).
- Top statement by `total_exec_time` is WAL decoding / replication noise: `calls = 284317`, `total = 1948619 ms`, `mean = 6.854 ms`, `rows = 284335` (not app traffic).
- PostgREST app reads appear wrapped as `WITH pgrst_source AS (...)`.

Representative RPC/function statements observed (historical means, shared project; not a per-request trace):

| Statement (redacted) | Calls | Mean ms | Total ms | Rows | Notes |
|---|---:|---:|---:|---:|---|
| publish-related gate path (`assert_service_meets_publication_rules` path) | 6 | 194.975 | 1170 | 6 | Historical mean; shared project noise window |
| `persist_month_schedule` | 6 | 41.352 | 248 | 6 | Historical mean |
| `submit_month_availability` | 55 | 23.098 | 1270 | 55 | Historical mean |
| `review_month_availability` | 57 | 25.425 | 1449 | 57 | Historical mean |
| `validate_month_schedule` | 6 | 37.469 | 225 | 6 | Historical mean |
| `validate_service_schedule` | 1 | 92.101 | 92 | 1 | Single observed call |

These are not isolated Phase 0 measurements and must not be treated as SLOs.

### pg_stat_user_tables (observed, aggregate)

| Table | seq_scan | idx_scan | n_live_tup (approx) | Interpretation |
|---|---:|---:|---:|---|
| application `users` | 15368 | 0 | 1 | High seq_scan on tiny table; low risk now but indicates missing/unused index path for current access pattern |
| `member_skills` | 11570 | 0 | 15 | Seq scans dominate; review access path in later phase |
| `member_roles` | 13475 | 88 | 26 | Mostly seq scans |
| `members` | 12965 | 13190 | 21 | Mixed; moderate |
| `availability` | 1517 | 1417 | 67 | Mixed |
| `availability_submissions` | 2410 | 1149 | 36 | Mixed |
| `schedule_assignments` | 960 | 784 | 32 | Mixed |
| `services` | 466 | 2976 | 4 | Index-dominant |

### Data-shape context (aggregate only)

- 1 church, 21 members (20 active), 4 services, 32 assignments, 36 availability submissions, 0 export artifacts usable for download, 1 song lineup, 3 staff identities linked.
- This is a small-tenant dataset; latency/scan behavior may not represent larger tenants.

### Not available

- Supabase log datasets: NOT MEASURED / unavailable in this environment.
- Vercel observability: NOT MEASURED / unavailable.
- Per-endpoint Postgres EXPLAIN with real tenant-bound params: NOT MEASURED (would require executed app flows or tenant-scoped parameters; not run in Phase 0).

## 9. Confirmed / suspected bottlenecks (Phase 0)

1. **`GET /api/schedule` is the heaviest read (confirmed by static+test audit).** 20 round trips per request (auth 3 + readiness 6 + schedule data 11), with sequential barriers inside loaders. This is the primary Phase 1 candidate.
2. **`GET /api/devotion` is heavy (static audit).** ~15 round trips. Candidate for batching/aggregation.
3. **`loadAvailabilityReadiness()` is duplicated on schedule page flows (static audit).** Readiness is loaded separately (9 RT total) and also inside `/api/schedule` (included in 20 RT). A page that calls both pays ~29 auth+domain round trips before any mutation.
4. **Auth context does 3 sequential round trips per API request (confirmed).** `auth.getUser` + `users` + `members` run on every authenticated request; this multiplies across all endpoints.
5. **Small-table seq scans (`users`, `member_skills`, `member_roles`) are visible in pg_stat_user_tables (observed).** Not an immediate correctness issue at current data size, but worth Phase 1/2 index/access-path review.
6. **Publish/validate RPC historical means are elevated (observed, noisy window).** publish-gate path ~195ms mean (6 calls) and validate_service_schedule ~92ms (1 call) in shared stats window; requires isolated measurement before treating as a regression.
7. Runtime baseline (localhost prod) confirms the static ranking: GET /api/schedule is the slowest measured endpoint (p50 2204.21 ms, p95 2705.15 ms, 36233 bytes), followed by GET /api/devotion (p50 1282.40 ms) and GET /api/schedule/readiness (p50 1167.40 ms). Auth-only GET /api/auth/me is 472.55 ms p50, indicating substantial auth+network baseline overhead before domain queries.

## 10. What remains NOT MEASURED / blockers

- Live endpoint p50/p95 latency, response sizes, and error rates: MEASURED for 13 allowlisted GET endpoints against a local production server; NOT MEASURED for GET /api/availability/submission (requires member_id tenant identifier).
- `GET /api/export/download/[id]`: NOT MEASURED (no stable non-secret export id may be embedded; runtime discovery would require response chaining and risks tenant-identifier handling).
- `GET /api/song-lineups` with member-role token: NOT MEASURED (staff token has null memberId; requires member-role token).
- All mutating routes (`POST/PUT/PATCH/DELETE`): NOT MEASURED (out of scope; forbidden for Phase 0 baseline).
- `POST /api/auth/name`: NOT MEASURED / FORBIDDEN.
- Per-endpoint DB query plans/EXPLAIN with real params: NOT MEASURED.
- Supabase request logs / Vercel observability: NOT MEASURED / unavailable.
- Production/CDN/edge latency: NOT MEASURED (localhost-only harness by design).

## 11. Reproduction

```powershell
# Static/test baseline (no secrets, no network)
npm run lint
npx vitest run src/lib/observability/roundtrip-counter.test.ts src/lib/observability/schedule-data-roundtrips.test.ts src/lib/observability/boundaries.test.ts
npm test
npm run build
git diff --check

# Live harness (GET-only, localhost prod server). Token comes from BASELINE_ACCESS_TOKEN (preferred) or permitted direct Supabase password-grant sign-in outside the app.
npm run build
npm run start -- --hostname 127.0.0.1 --port 3000
# Option A (preferred): set BASELINE_ACCESS_TOKEN to an existing operator-exported browser token in the shell environment.
# Option B (permitted): set NEXT_PUBLIC_SUPABASE_URL/NEXT_PUBLIC_SUPABASE_ANON_KEY and staff credentials in env; harness attempts direct Supabase password-grant sign-in locally outside the app.
node scripts/backend-baseline.mjs --base-url http://127.0.0.1:3000 --heavy 20 --medium 20 --light 20
```

Harness safety defaults: localhost-only base URL; `BASELINE_ALLOW_REMOTE=1` required for non-localhost; GET-only allowlist; warm-up 2; heavy<=20, medium<=30, light<=50; total measured requests <=500; no token/credential values printed or written; output outside repo by default.

## 12. Phase 1 measurement prerequisites

- Capture latency for GET /api/availability/submission only with an explicitly approved non-identifying strategy or a legitimately supplied member-role token; do not discover/embed tenant member IDs.
- Record per-endpoint round-trip counts at runtime by wiring the Phase 0 counter only in a local measurement harness (never in production route/runtime code).
- Re-run with an isolated pg_stat_statements snapshot/reset window (operator action) before/after representative flows to attribute SQL cost to endpoints.
- Add member-role measurement path for `GET /api/song-lineups` only with an explicitly provided member token (do not provision or mutate roles).

## 13. Phase 2 configuration cache (implemented, not production-measured)

Status: Phase 2 config cache implemented on branch `perf/issue-121-phase2-config-cache`. This section is a static source-audit note. No new live latency run was performed for Phase 2, and no production latency or hit-rate claim is made here.

### Cache model and profile

- `next.config.ts` enables top-level `cacheComponents: true`; the existing `/api/:path*` `private, no-store` response headers are unchanged.
- Cached helpers live only in `src/lib/cache/config-cache.ts` and use Next 16 `'use cache'`, `cacheLife('minutes')`, and `cacheTag(...)` inside the cached function bodies. Route handlers call the helpers after `requireStaff` and never call cache APIs themselves.
- `minutes` was chosen from the installed Next 16.2.12 cache types: 5-minute stale window, 60-second server revalidation, 1-hour hard expiry. This bounds config staleness to a short, documented interval because no in-app mutation route currently writes these config tables.
- Every key/tag seed includes the authenticated `auth.churchId`; ministry-scoped helpers also include a church-owned `ministryId` and verify that ministry belongs to that church before reading leaf tables. No client-provided tenant id enters a cache key.
- Only these config tables are cached: `ministries`, `churches.settings`, `roles`, `instruments`, `ministry_rules`. Members, member roles/skills, availability, submissions, services, assignments, monthly ledger, drafts, validation results, and notifications remain live per request.
- Invalidation is exported as `invalidateChurchConfigCache(churchId, ministryId?)`, using `revalidateTag(tag, 'max')`. There is no in-app config mutation path today, so no fake mutation hook was added and `updateTag` (Server-Action-only) is not used.

### Static round-trip evidence (domain reads only, auth excluded)

| Flow | Before Phase 2 | Phase 2 cold path | Phase 2 warm cache hit | Evidence |
|---|---:|---:|---:|---|
| `loadScheduleData()` representative path | 10 (after Phase 1) | 10 | 6 | Source audit; warm hits remove four config reads. The unmemoized Vitest path is 12 because it repeats active-ministry verification that Next reuses from the same cache entry. |
| `loadAvailabilityReadiness()` full path | 6 | 6 | 4 | Source audit; active ministries and active role ids are cached. The unmemoized Vitest path is 7 for the same reason. |
| `loadScheduleData()` + readiness | 16 | 16 | 10 | Composition of the two source-audited loaders; unmemoized Vitest total is 19. |
| `GET /api/ministries` config reads | 5 | 5 | 0 | Source audit of `getCachedChurchConfiguration`. |
| `GET /api/members/options` config reads | 3 | 3 | 0 | Source audit of `getCachedMinistryOptions`. |

Warm columns are static source-audited consequences of a Next cache hit, not observed latency measurements. Auth (`getAuthContext`) still costs three round trips per authenticated API request and was not cached.

### Measurement limits and diagnostics

- `getConfigCacheDiagnostics()` exposes process-local attempt/load/invalidation counters; `hits = attempts - loads`. It records no tenant identifiers, contains no HTTP surface, and is not a production metric endpoint.
- Vitest does not transform `'use cache'`, so cache API calls are inert in unit tests. The round-trip tests deliberately measure the unmemoized path (12 for schedule data, 7 for readiness, 19 combined) and continue asserting that all mutable-data queries happen per call. These numbers are higher than the Next cold path because the mocked runtime re-runs the same active-ministry verification, which Next serves from the shared cache entry.
- Warm hit/miss verification requires a running Next server with `cacheComponents: true` and an observation window around config table requests; that was not run in this phase. Do not interpret the warm column as a measured production improvement.

## 14. Phase 3 non-blocking work (implemented, static/source-audited)

Status: Phase 3 implemented on branch `perf/issue-121-phase3-nonblocking` (2026-12-17). Static source-audit only. No live latency run was performed for Phase 3 and no production latency improvement is claimed.

### Evaluation (candidates)

| Candidate | Classification | Decision | Reason / evidence |
|---|---|---|---|
| `POST /api/export/pdf` export-record dedup/delete + insert (`church_exports`) | Non-critical bookkeeping after successful PDF response | **Implemented with `after()`** | `src/app/api/export/pdf/route.ts` keeps auth, validation, data load, logo fetch, PDF generation, and response creation synchronous. Only the existing non-fatal dedup+insert try/catch blocks run inside one `after(async () => { ... })` scheduled before `return response`. Same tenant-scoped filters/payload/log messages; download still succeeds when bookkeeping fails. `after()` is best-effort (not durable). |
| PDF generation / response bytes (`generateSchedulePDF`, `NextResponse`) | Required request work | **Rejected (keep synchronous)** | Client contract depends on synchronous `200` PDF bytes / existing 4xx-5xx errors. Moving generation would change API contract/latency semantics and risk missing exports. |
| `POST /api/announcements` recipient resolution + `notifications` insert | Required request work | **Rejected (keep synchronous)** | Response depends on publish success; insert is required write, not post-response bookkeeping. No non-durable deferral. |
| `POST /api/export` (stub) | Mock endpoint | **Rejected (no change)** | Stub/mock only; not a real background-work candidate. |
| Bulk notification fan-out / durable queue / job status API | Future product/API contract | **Deferred (no contract)** | No durable queue, worker, Redis, job table, or status endpoint exists/approved. No queue/job API contract added. |
| Schedule generation, replacement, validation, publication, availability submission/review/reset | Critical transactional/domain state | **Rejected (keep transactional)** | Existing SQL RPCs/route validation boundaries remain authoritative; no schedule route, validator, RPC, or schema change. |

### Constraints preserved

- Runtime model remains Node.js + Vercel/Next.js only. No Celery, Python worker, Redis, or external queue introduced.
- `after()` is used only for non-critical, non-durable PDF export bookkeeping. It is not used for auth, validation, PDF generation, required DB writes, transactions, schedule/availability state transitions, or publication decisions.
- `POST /api/export/pdf` response contract unchanged: `403` for non-staff (`requireStaff` first), `400` for invalid month/year, `200` PDF bytes on success, `500` on generation failure.
- Tenant isolation unchanged: dedup/delete and insert remain scoped to `auth.churchId`; no client-provided tenant id added.
- No schedule/assignment/validation/publication/availability route behavior changed.

### Phase 3 verification evidence (static)

- Code: `src/app/api/export/pdf/route.ts` imports `after` from `next/server` and defers only dedup+insert bookkeeping.
- Tests: `src/app/api/export/pdf/route.test.ts` mocks `after` via `vi.importActual` (preserving real `next/server` exports), captures callbacks, proves `after()` is scheduled on success, proves tenant-scoped dedup+insert bookkeeping runs, and proves download still succeeds when insert fails inside the deferred callback.
- No changes to `src/lib/scheduling/*`, SQL migrations/RPCs, schedule routes, announcements route, or config cache.

## 15. Phase 0-3 recheck / closeout evidence (issue #121)

This recheck is source-audited against repository code/docs/tests and merged PR records available locally. It does not claim production latency improvement.

| Phase / DoD item | Evidence | Status |
|---|---|---|
| Phase 0 - baseline inventory exists | `docs/backend-baseline-121.md` sections 5-10 (endpoint inventory, measured latency for 13 allowlisted GET endpoints, round-trip audit, SQL evidence, bottlenecks). | Done (static + local measured baseline) |
| Phase 0 - harness/tests for round trips | `scripts/backend-baseline.mjs`; `src/lib/observability/roundtrip-counter.ts`; `src/lib/observability/roundtrip-counter.test.ts`; `src/lib/observability/schedule-data-roundtrips.test.ts`; `src/lib/observability/boundaries.test.ts`. | Done |
| Phase 1 - query efficiency / no duplicate schedule-data loads | Merged PR #196 (`feat/issue-121-phase1-query-efficiency`, merged 2026-05-15T12:59:19Z into `staging`); commit `53163c4` present locally; `docs/backend-baseline-121.md` Phase 1 prerequisites/context and schedule-data loader tests remain in tree. | Done (merged) |
| Phase 2 - tenant-scoped config cache | Merged PR #198 (`perf/issue-121-phase2-config-cache`, merged 2026-05-15T14:25:19Z into `staging`); `src/lib/cache/config-cache.ts`; `src/lib/cache/config-cache.test.ts`; `next.config.ts` `cacheComponents: true`; section 13 documents cold/warm source-audited round-trip impact. | Done (merged; warm numbers static) |
| Phase 2 - no stale tenant leakage | Cache keys/tags seeded by `auth.churchId` and church-owned ministry verification in `src/lib/cache/config-cache.ts`; route handlers pass server auth context; tests cover tenant-scoped keys/tags. | Done (code/test evidence) |
| Phase 3 - `after()` only for non-critical work | `src/app/api/export/pdf/route.ts` defers only export-record dedup+insert; PDF generation/response remain synchronous. | Done |
| Phase 3 - no queue/Celery/Redis/job API | No new deps/files/endpoints; announcements/schedule/availability unchanged; no status API added. | Done |
| Phase 3 - no required workflow moved out of request | Auth/validation/generation/response + all schedule/validation/publication/availability transactional paths remain synchronous. | Done |
| Safety - no scheduling rule / validator / RPC contract change | No files changed under `src/lib/scheduling/*` or `supabase/migrations/*` in Phase 3; no schedule route changes. | Done |
| Safety - tenant isolation preserved | `requireStaff` first; all touched reads/writes scoped by `auth.churchId`; no client tenant id in deferred work. | Done |

### Remaining gaps / follow-ups (not Phase 3 blockers)

- Production/Vercel latency, hit-rate, and Supabase request-log evidence remains NOT MEASURED (localhost/static only). This does not block closing the implementation phases but means no production SLO claim.
- `GET /api/availability/submission` latency and some member-role/download-id paths remain intentionally unmeasured per Phase 0 safety constraints.
- Config cache warm-hit confirmation needs a running Next server observation window; Vitest reports unmemoized path counts by design.
- `after()` bookkeeping is best-effort/non-durable by platform design; if durable export-record guarantees become required, that needs an explicit product/API contract and a separate approved design (out of scope).

Closeout recommendation: Phase 3 code/docs/tests are complete for the approved scope. Use `Refs #121` on the PR and close #121 after merge/review confirmation by Software Engineer Zedrick.
