# Frontend Performance Regression Verification (Issue #130, Phase 7/7)

Status: COMPLETE — evidence-only regression verification against a fresh local production build. No source, schema, dependency, API, test, auth, scheduling, configuration, or deployment change was made.

References:
- #124 / #131: [frontend performance baseline](https://github.com/Prynxle/worship_scheduler/issues/124) and baseline verification
- #125 / #133: [image asset inventory and optimization](https://github.com/Prynxle/worship_scheduler/issues/125)
- #126 / #139: CSS / animation / layout-stability work
- #127 / #142: [JS bundle, hydration, and client boundaries](https://github.com/Prynxle/worship_scheduler/issues/127)
- #128 / #135: [browser caching and asset delivery](https://github.com/Prynxle/worship_scheduler/issues/128)
- #129 / #153: runtime rendering / data fetching work
- #130: [frontend performance regression verification](https://github.com/Prynxle/worship_scheduler/issues/130)

## 1. Scope and decision

| Item | Value |
|---|---|
| Plan | Approved Stage 3 / Phase 7 plan, status `READY` |
| Decision | `MINOR`, evidence-only; documentation artifact only; no mutation, commit, push, PR, merge, or deployment |
| Local branch | `docs/issue-130-verification-benchmarking` |
| Local HEAD / accepted base | `41de39873d0f7d0739cd3bb5fd9277810303ea48` (`Merge pull request #159 from Prynxle/fix/issue-122-mobile-optimization`) |
| Baseline commit | `bb1c03e65c1b983968c1e4711873c2ad58bfca76` |
| Existing verify branch | `verify/issue-130-performance-regression` left untouched |
| Primary target | Local production server: `npm start -- --hostname 127.0.0.1 --port 3000` on `http://127.0.0.1:3000/` |
| Secondary target | `https://johia.vercel.app/` used only for the two anonymous PageSpeed attempts |
| Comparison label | Baseline-matched local-production comparison; same profiles/tooling pattern, different commits. Directional, not a controlled A/B. |
| Report timestamp | `2026-11-30` |
| Node / npm | `v26.7.0` / `11.19.0` |

The approved decision classified this work as `MINOR` with these conditions: keep the fresh branch from `staging` at `41de398`; leave the previous verify branch untouched; use local production as the primary audit target; perform one anonymous PageSpeed attempt per strategy and stop on HTTP `429`; supply runtime staff credentials only through a localhost-only bridge; keep field INP, exact hydration, PageSpeed field data, `/member` baseline comparison, full WCAG, sign-out, and mutating flows explicitly unmeasured or skipped; and report the raw `npm test` failure plus the CI-equivalent clean-environment pass honestly.

## 2. Evidence integrity

- No tracked source, schema, dependency, API, test, auth, scheduling, or configuration file was changed. The only repository change is this report.
- No commit, push, PR, merge, rebase, cherry-pick, reset, force-push, amend, branch deletion, deployment, or migration was performed.
- Temporary harness files, logs, and JSON artifacts were kept outside the repository under `C:\Users\zedri\AppData\Local\Temp\opencode\issue130`; no browser artifact was written into the worktree.
- Staff and member credentials were read at runtime from the approved source into a localhost-only, nonce-gated bridge. No credential value was printed, stored in a report, committed, screenshotted, or passed through a prompt.
- An initial in-memory token extraction attempt used the raw storage envelope and returned HTTP `401`; it was discarded. The final role/church checks parsed the session envelope in memory and returned HTTP `200`. No token, Authorization value, request body, `church_id`, tenant payload, or export payload was recorded.
- Console and pageerror listeners recorded counts only. No raw console text or pageerror text was retained.
- API counters recorded method + normalized endpoint only. Query strings and dynamic IDs were normalized for duplicate-call counts; tenant-safety checks recorded booleans and counts only.
- Read-only smoke used DOM counts and request metadata. No generate, publish, validate, reset, export, save, delete, submit, sign-out, or other mutating control was activated.

## 3. Phase evidence matrix

| Phase | Evidence accepted from prior work | Commit observed in this worktree | Current verification use |
|---|---|---|---|
| #124 baseline | `docs/frontend-performance-baseline.md` | `bb1c03e` | Primary comparator for Lighthouse, Playwright, API duplication, CLS, and JS transfer |
| #131 baseline verification | Baseline follow-up merge | `c6a17e8` | Baseline acceptance reference |
| #125 assets | `docs/image-asset-inventory.md` | `2f4838d`, merge `33491f9` | Asset work accepted; not re-implemented |
| #126 CSS/animation | CSS/token/animation cost work | `0070e4b`, merge `9ff9b3f` | CLS and layout-stability comparator |
| #127 JS/client boundaries | `docs/frontend-js-bundle-baseline-127.md` | `578df66`, merge `62ab33d` | JS transfer and long-task comparator |
| #128 cache/headers | `docs/response-header-matrix.md` | `f827abb`, merge `a6cf03b` | Header and cache smoke comparator |
| #129 runtime rendering | Runtime responsiveness merge | `3839165` | Duplicate API and route-read comparator |
| #130 this pass | This report | `41de398` base; report uncommitted | Fresh local-production verification |

## 4. Lighthouse landing audits

Lighthouse `13.6.0` was run via ephemeral `npx --yes lighthouse@13.6.0`; no dependency was committed. Six runs were captured: three mobile and three desktop. Chrome path: `C:\Users\zedri\AppData\Local\ms-playwright\chromium-1228\chrome-win64\chrome.exe`. Flags: `--headless=new --no-sandbox --disable-gpu`, `--only-categories=performance`, `--output=json`, `--quiet`; desktop used `--preset=desktop`. Lighthouse applies simulated throttling; its numbers are not directly comparable to unthrottled Playwright numbers.

### 4.1 Individual runs

| Profile | Run | Performance | LCP | TBT | CLS | FCP | TTI | Long tasks | Total bytes | Unused JS | Main thread | Bootup |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Mobile | 1 | 100 | `1054ms` | `54ms` | 0 | `1054ms` | `5570ms` | 2 | `734,099B` | `259KiB` | `948ms` | `462ms` |
| Mobile | 2 | 91 | `1059ms` | `344ms` | 0 | `1059ms` | `6129ms` | 3 | `734,099B` | `215KiB` | `3855ms` | `2895ms` |
| Mobile | 3 | 94 | `1057ms` | `252ms` | 0 | `1057ms` | `6004ms` | 4 | `734,099B` | `215KiB` | `3674ms` | `2595ms` |
| Desktop | 1 | 100 | `289ms` | `19ms` | 0 | `289ms` | `1166ms` | 1 | `734,099B` | `215KiB` | `937ms` | `621ms` |
| Desktop | 2 | 100 | `289ms` | `20ms` | 0 | `289ms` | `1171ms` | 1 | `734,099B` | `215KiB` | `963ms` | `624ms` |
| Desktop | 3 | 100 | `288ms` | `21ms` | 0 | `288ms` | `1172ms` | 1 | `734,099B` | `215KiB` | `1038ms` | `672ms` |

### 4.2 Medians and baseline comparison

| Metric | Mobile baseline | Mobile current median | Direction | Desktop baseline | Desktop current median | Direction |
|---|---:|---:|---|---:|---:|---|
| Performance score | 93 | 94 | Slight improvement; one run scored 91 | 100 | 100 | Flat |
| LCP | `1059.578ms` | `1057ms` | Flat / slight improvement | `286.008ms` | `289ms` | Flat / slightly slower |
| TBT | `202ms` | `252ms` | Regression | `0ms` | `20ms` | Regression |
| CLS | 0 | 0 | Flat | 0 | 0 | Flat |
| FCP | `1059.578ms` | `1057ms` | Flat / slight improvement | `286.008ms` | `289ms` | Flat / slightly slower |
| TTI | `4775.426ms` | `6004ms` | Regression | `286.008ms` | `1171ms` | Regression |
| Long tasks | 4 | 3 | Improvement | 0 | 1 | Regression |
| Total byte weight | `641KiB` | `717KiB` (`734,099B`) | Increase | `641KiB` | `717KiB` (`734,099B`) | Increase |
| Unused JS estimate | `169KiB` | `215KiB` | Increase | `169KiB` | `215KiB` | Increase |
| Main-thread work | `1.0s` | `3.674s` | Regression | `0.3s` | `0.963s` | Regression |
| Bootup work | `0.6s` | `2.595s` | Regression | `0.1s` | `0.624s` | Regression |

Mobile TBT, TTI, main-thread, and bootup values are materially worse than the earlier baseline, while score/LCP/FCP are effectively flat. Desktop score, LCP, FCP, and CLS remain at goal level, but TBT, TTI, long-task count, byte weight, and estimated unused JS regressed. These are local production runs at different commits; no deployed URL was used for Lighthouse in this pass.

## 5. PageSpeed Insights

`NOT MEASURED — HTTP 429`. One anonymous attempt per strategy was made for `https://johia.vercel.app/`:

| Strategy | Attempts | Result |
|---|---:|---|
| mobile | 1 | HTTP `429`; no retries; no field value invented |
| desktop | 1 | HTTP `429`; no retries; no field value invented |

PageSpeed field data, including field INP and field CLS, remains unavailable. PageSpeed was not used for localhost or authenticated routes.

## 6. Baseline-matched Playwright route audits

### 6.1 Conditions

- Local production server only; `next dev` was not used.
- Fresh isolated browser context per route/profile/run; service workers blocked; empty HTTP cache before the audited navigation.
- Three attempted runs per route/profile. Mobile: `390x844`, DPR `3`, recorded Pixel 7 Android UA. Desktop: `1440x900`, DPR `1`, recorded Windows Chrome UA. Both used `light` color scheme and `no-preference` reduced motion.
- For authenticated routes, a fresh login context was used per run and the in-memory storage state was applied to a separate fresh audited context. Login requests were excluded from route API counts. Up to three fresh login attempts were allowed per run.
- Harmless post-load interactions: `Tab`, `Tab`, `Escape`; landing also received a `520px` wheel scroll. No mutation control was activated.
- Instrumentation: `PerformanceObserver` for LCP, layout shift, long task, and `event` with `durationThreshold: 16`; Navigation Timing for TTFB; Resource Timing for JS/CSS bytes; request and console/pageerror counters.
- Event timing values are a **lab proxy only**, not field INP. Exact hydration time is `NOT MEASURED`.
- Console and pageerror listeners counted events only; no raw text was retained. API counters used method + normalized endpoint only.

Login retries were retained, not hidden by clean reruns. Mobile `/availability` used 4 attempts with 1 failure; mobile `/member` used 6 attempts with 3 failures. Desktop `/schedule` used 5/2, `/members` 7/5, `/events` 7/5, `/availability` 5/2, `/analytics` 5/2, and `/member` 5/2. Desktop `/members` and `/events` had 2 successful runs each; every other row had 3 successful runs. No authenticated route ended with zero successful runs.

### 6.2 Mobile results

Values are medians; ranges are min–max across successful runs.

| Route | Runs | Nav | LCP | CLS | TTFB | JS B / req | CSS B / req | Long count / max | Event proxy count / max | Console / page errors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `/` | 3/3 | 200 | `72ms` (`64–96`) | 0 | `5ms` (`5–6`) | `522,197` / 20 | `26,142` / 2 | 1 / `76ms` | 3 / `16ms` | 0 / 0 |
| `/login` | 3/3 | 200 | `124ms` (`116–128`) | 0 | `7ms` (`4–8`) | `243,346` / 12 | `26,142` / 2 | 0 / 0 | 0 / 0 | 0 / 0 |
| `/dashboard` | 3/3 | 200 | `1356ms` (`820–5476`) | 0 | `5ms` (`4–5`) | `405,410` / 20 | `26,142` / 2 | 0 / 0 | 0 / 0 | 0 / 0 |
| `/schedule` | 3/3 | 200 | `2608ms` (`996–4120`) | 0 (max `0.0708`) | `4ms` (`3–5`) | `403,113` / 19 | `26,142` / 2 | 1 / `84ms` | 0 / 0 | 0 / 0 |
| `/members` | 3/3 | 200 | `1252ms` (`1236–1572`) | 0 | `4ms` (`3–18`) | `383,512` / 18 | `26,142` / 2 | 0 / 0 | 0 / 0 | 0 / 0 |
| `/events` | 3/3 | 200 | `1008ms` (`724–1348`) | `0.0233` | `5ms` (`4–14`) | `405,757` / 19 | `30,188` / 3 | 0 / 0 | 0 / 0 | 0 / 0 |
| `/availability` | 3/3 | 200 | `3080ms` (`964–4336`) | 0 (max `0.0024`) | `5ms` (`5–13`) | `331,610` / 17 | `26,142` / 2 | 0 / 0 | 1 / `16ms` | 0 / 0 |
| `/announcements` | 3/3 | 200 | `1136ms` (`812–3804`) | 0 | `4ms` (`4–14`) | `331,486` / 17 | `26,142` / 2 | 0 / 0 | 0 / 0 | 0 / 0 |
| `/exports` | 3/3 | 200 | `1396ms` (`1060–2448`) | 0 | `5ms` (`4–18`) | `326,576` / 17 | `26,142` / 2 | 0 / 0 | 0 / 0 | 0 / 0 |
| `/analytics` | 3/3 | 200 | `5628ms` (`4624–9256`) | 0 (max `0.0001`) | `5ms` (`5–14`) | `337,823` / 18 | `26,142` / 2 | 0 / 0 | 0 / 0 | 0 / 0 |
| `/member` | 3/3 | 200 | `4124ms` (`3196–4152`) | `0.001` (`0.001–0.0015`) | `4ms` (`4–5`) | `410,440` / 18 | `30,188` / 3 | 0 / 0 | 0 / 0 | 0 / 0 |

### 6.3 Desktop results

| Route | Runs | Nav | LCP | CLS | TTFB | JS B / req | CSS B / req | Long count / max | Event proxy count / max | Console / page errors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `/` | 3/3 | 200 | `100ms` (`64–120`) | 0 | `4ms` (`4–6`) | `522,197` / 20 | `26,142` / 2 | 1 / `74ms` | 4 / `16ms` | 0 / 0 |
| `/login` | 3/3 | 200 | `104ms` (`80–136`) | 0 | `5ms` (`4–5`) | `243,346` / 12 | `26,142` / 2 | 0 / 0 | 0 / 0 | 0 / 0 |
| `/dashboard` | 3/3 | 200 | `1312ms` (`800–3940`) | 0 | `5ms` (`3–5`) | `527,507` / 32 | `26,142` / 2 | 0 / 0 | 0 / 0 | 0 / 0 |
| `/schedule` | 3/3 | 200 | `3976ms` (`3804–5500`) | 0 (max `0.0918`) | `4ms` (`4–5`) | `527,507` / 32 | `26,142` / 2 | 1 / `102ms` | 1 / `16ms` | 0 / 0 |
| `/members` | 2/3 | 200 | `1674ms` (`1628–1720`) | 0 | `4ms` (`4–4`) | `527,507` / 32 | `26,142` / 2 | 1 / `55ms` | 1 / `8ms` | 0 / 0 |
| `/events` | 2/3 | 200 | `1248ms` (`1128–1368`) | `0.063` | `4ms` (`4–5`) | `597,853` / 33 | `30,188` / 3 | 0 / 0 | 1 / `8ms` | 0 / 0 |
| `/availability` | 3/3 | 200 | `2260ms` (`2132–4340`) | `0.0827` (max `0.0827`) | `4ms` (`4–4`) | `527,507` / 32 | `26,142` / 2 | 0 / 0 | 0 / 0 | 0 / 0 |
| `/announcements` | 3/3 | 200 | `2992ms` (`1968–5780`) | 0 | `6ms` (`4–6`) | `527,507` / 32 | `26,142` / 2 | 0 / 0 | 0 / 0 | 0 / 0 |
| `/exports` | 3/3 | 200 | `1212ms` (`820–1604`) | 0 | `4ms` (`4–5`) | `531,435` / 33 | `26,142` / 2 | 0 / 0 | 0 / 0 | 0 / 0 |
| `/analytics` | 3/3 | 200 | `8256ms` (`8256–8256`) | 0 (max `0.0001`) | `4ms` (`3–4`) | `337,823` / 18 | `26,142` / 2 | 0 / 0 | 0 / 0 | 0 / 0 |
| `/member` | 3/3 | 200 | `2496ms` (`1324–3700`) | `0.0035` (max `0.0036`) | `4ms` (`3–4`) | `410,440` / 18 | `30,188` / 3 | 0 / 0 | 0 / 0 | 0 / 0 |

No generic HTTP `4xx/5xx` console status buckets were observed in this formal pass. This differs from the baseline's generic `500` observations on `/availability` in both profiles and mobile `/exports`.

### 6.4 Duplicate API reads

Counts are summed across successful runs; `max/run` is the highest count in one successful run. Login requests were excluded.

| Route | Profile | Repeated or notable reads |
|---|---|---|
| `/` | Both | none |
| `/login` | Both | none |
| `/dashboard` | Mobile / desktop | `auth/me` 3/3 total, max 1/run; `announcements` 3/3, max 1/run |
| `/schedule` | Mobile / desktop | `auth/me`, `schedule/readiness`, `schedule`, `export/list`, `announcements`: 3 each, max 1/run |
| `/members` | Mobile | `auth/me`, `announcements`, `members`, `members/options`: 3 each, max 1/run |
| `/members` | Desktop | same endpoints: 2 each across 2 successful runs, max 1/run |
| `/events` | Mobile | `auth/me`, `events`, `announcements`: 3 each, max 1/run |
| `/events` | Desktop | same endpoints: 2 each across 2 successful runs, max 1/run |
| `/availability` | Mobile | `auth/me` 3/max 1; `schedule/readiness` 5/max 2; `members`, `announcements`, `availability/submission` 3/max 1 |
| `/availability` | Desktop | `auth/me` 3/max 1; `schedule/readiness` 6/max 2; `members`, `announcements`, `availability/submission` 3/max 1 |
| `/announcements` | Mobile / desktop | `auth/me`, `announcements`, `ministries`, `members`: 3 each, max 1/run |
| `/exports` | Mobile | `auth/me`, `export/periods`, `announcements`: 3 each, max 1/run |
| `/exports` | Desktop | `auth/me` 3/max 1; `export/periods` 2/max 1; `announcements` 2/max 1 |
| `/analytics` | Mobile | `auth/me`, `analytics`, `announcements`: 3 each, max 1/run |
| `/analytics` | Desktop | `auth/me` 3/max 1; `analytics` 1/max 1; `announcements` 1/max 1 |
| `/member` | Mobile | `auth/me` 6/max 2 and `events` 6/max 2, duplicated in 3/3 runs; `announcements`, `availability/submission`, `song-lineups` 3/max 1 |
| `/member` | Desktop | `auth/me` 6/max 2; `events` 5/max 2; `announcements` 3/max 1; `availability/submission` 2/max 1; `song-lineups` 2/max 1 |

Duplicate `auth/me` on every authenticated route and `/availability` readiness reads were not eliminated. `/member` still duplicates `auth/me` and `events`. No tenant IDs, tokens, Authorization values, or request bodies were recorded.

## 7. Exploratory throttled profile

One separate exploratory mobile landing run used CDP network emulation (`150ms` latency, `200,000B/s` down, `93,750B/s` up) and CPU throttling (`4x`). It is not baseline-comparable and is not included in the formal medians.

| Metric | Result |
|---|---:|
| Navigation | 200 |
| TTFB | `151.3ms` |
| LCP | `1140ms` |
| CLS | 0 |
| JS | `522,197B` / 20 requests |
| CSS | `26,142B` / 2 requests |
| Long tasks | 4 / max `305ms` |
| Event timing lab proxy | 5 / max `24ms` |
| Console / page errors | 0 / 0 |

## 8. Regression comparison against baseline

Baseline is local production at `bb1c03e…`; current is local production at `41de398…`. Profiles, instrumentation pattern, and server mode were matched, but the commits differ. Treat all deltas as directional.

| Route | Profile | LCP baseline → current | JS baseline → current |
|---|---|---:|---:|
| `/` | Mobile | `76ms → 72ms` | `564,962B → 522,197B` |
| `/login` | Mobile | `NOT MEASURED → 124ms` | `NOT MEASURED → 243,346B` |
| `/dashboard` | Mobile | `568ms → 1356ms` | `405,961B → 405,410B` |
| `/schedule` | Mobile | `584ms → 2608ms` | `397,582B → 403,113B` |
| `/members` | Mobile | `580ms → 1252ms` | `377,722B → 383,512B` |
| `/events` | Mobile | `1072ms → 1008ms` | `437,939B → 405,757B` |
| `/availability` | Mobile | `524ms → 3080ms` | `365,664B → 331,610B` |
| `/announcements` | Mobile | `1084ms → 1136ms` | `365,399B → 331,486B` |
| `/exports` | Mobile | `1552ms → 1396ms` | `360,715B → 326,576B` |
| `/analytics` | Mobile | `1048ms → 5628ms` | `452,885B → 337,823B` |
| `/member` | Mobile | `NOT MEASURED → 4124ms` | `NOT MEASURED → 410,440B` |
| `/` | Desktop | `116ms → 100ms` | `564,962B → 522,197B` |
| `/login` | Desktop | `NOT MEASURED → 104ms` | `NOT MEASURED → 243,346B` |
| `/dashboard` | Desktop | `532ms → 1312ms` | `405,961B → 527,507B` |
| `/schedule` | Desktop | `592ms → 3976ms` | `405,961B → 527,507B` |
| `/members` | Desktop | `1020ms → 1674ms` | `632,392B → 527,507B` |
| `/events` | Desktop | `1108ms → 1248ms` | `632,392B → 597,853B` |
| `/availability` | Desktop | `824ms → 2260ms` | `632,392B → 527,507B` |
| `/announcements` | Desktop | `496ms → 2992ms` | `632,392B → 527,507B` |
| `/exports` | Desktop | `484ms → 1212ms` | `637,500B → 531,435B` |
| `/analytics` | Desktop | `684ms → 8256ms` | `632,392B → 337,823B` |
| `/member` | Desktop | `NOT MEASURED → 2496ms` | `NOT MEASURED → 410,440B` |

CLS comparison: mobile `/events` improved (`0.0411 → 0.0233`) and mobile `/availability` improved (`0.0316 → 0` median, max `0.0024`). Mobile `/schedule` median improved (`0.0017 → 0`) but one run reached `0.0708`. Desktop `/events` is similar (`0.0685 → 0.063`) and desktop `/availability` remains material (`0.0029` median / `0.0857` max → `0.0827`). Desktop `/schedule` median improved (`0.0949 → 0`) but one run reached `0.0918`, so the old layout-stability risk is not proven eliminated.

JS transfer decreased on the landing route and most desktop dashboard routes, but increased on desktop `/dashboard`, `/schedule`, and mobile `/schedule` and `/members`. Duplicate `auth/me`, `/availability` readiness, and `/member` reads persist. Field INP, exact hydration, PageSpeed field data, and a baseline `/member` comparator remain `NOT MEASURED`.

## 9. Cache, header, and tenant-safety smoke

### 9.1 Local response headers

| Resource | Status | `Cache-Control` | `Pragma` | `Expires` | `Vary` |
|---|---:|---|---|---|---|
| `/` HTML | 200 | `no-cache` | not set | not set | `rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch, Accept-Encoding` |
| `/_next/static/<hashed>.css` | 200 | `public, max-age=31536000, immutable` | not set | not set | `Accept-Encoding` |
| `/_next/static/<hashed>.js` | 200 | `public, max-age=31536000, immutable` | not set | not set | `Accept-Encoding` |
| `/api/auth/me` authenticated | 200 | `private, no-store, no-cache, max-age=0, must-revalidate` | `no-cache` | `0` | `Authorization, rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch` |
| `/api/auth/me` anonymous | 401 | not sampled for policy | not sampled | not sampled | not sampled |

These local samples are consistent with the #128 policy for HTML, hashed static assets, and tenant-scoped APIs.

### 9.2 Tenant safety

| Check | Result |
|---|---|
| Staff role validity | `TRUE` |
| Member role validity | `TRUE` |
| Staff church-scope presence | `TRUE` |
| Member church-scope presence | `TRUE` |
| Cross-role church-scope match | `TRUE` |
| Unauthenticated `/api/auth/me` | HTTP `401` |
| Authenticated API requests carrying Authorization | Every observed authenticated-context API request; see exact counts in section 10 |
| Church-key query parameters in API URLs | 0 |
| UUID query values in API URLs | 2 on `/availability` only; query keys were `member_id` and `schedule/readiness` `ministry_id` only. Values were not recorded. |
| Request bodies / tenant payloads | Not recorded |

Role, scope presence, and scope match were returned as booleans only. No church identifier or token value appears in this report.

## 10. Read-only functional and accessibility smoke

This is a count/boolean smoke check, not a full WCAG audit. Navigation was observed for every row.

| Route | Kind | Nav | Main / H1 | Focusables | Unnamed buttons / links / inputs | Missing img alt | Duplicate IDs | API requests with Authorization | Church-key query params | UUID query values |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `/` | anonymous | 200 | 0 / 3 | 4 | 0 / 0 / 0 | 0 | 0 | 0 / 0 API | 0 | 0 |
| `/login` | anonymous | 200 | 1 / 1 | 4 | 0 / 0 / 0 | 0 | 0 | 0 / 0 API | 0 | 0 |
| `/dashboard` | staff | 200 | 1 / 1 | 17 | 0 / 0 / 0 | 0 | 0 | 2 / 2 | 0 | 0 |
| `/schedule` | staff | 200 | 1 / 2 | 59 | 0 / 0 / 2 | 0 | 0 | 5 / 5 | 0 | 0 |
| `/members` | staff | 200 | 1 / 1 | 42 | 0 / 0 / 0 | 0 | 0 | 4 / 4 | 0 | 0 |
| `/events` | staff | 200 | 1 / 1 | 61 | 0 / 0 / 0 | 0 | 0 | 3 / 3 | 0 | 0 |
| `/availability` | staff | 200 | 1 / 1 | 21 | 2 / 0 / 2 | 0 | 0 | 6 / 6 | 0 | 2 |
| `/announcements` | staff | 200 | 1 / 1 | 20 | 0 / 0 / 1 | 0 | 0 | 4 / 4 | 0 | 0 |
| `/exports` | staff | 200 | 1 / 1 | 15 | 0 / 0 / 0 | 0 | 0 | 3 / 3 | 0 | 0 |
| `/analytics` | staff | 200 | 1 / 1 | 15 | 0 / 0 / 1 | 0 | 0 | 3 / 3 | 0 | 0 |
| `/member` | member | 200 | 1 / 2 | 51 | 0 / 0 / 1 | 0 | 0 | 7 / 7 | 0 | 0 |

Findings: all reported routes returned `200`. No images were missing `alt` and no duplicate IDs were observed. Landing has no `main` landmark and three `h1` elements. Several authenticated routes have input-name candidates; `/availability` has two button-name candidates and two input-name candidates. These are observations for future accessibility work, not blockers created by this evidence-only phase.

Coverage is limited strictly to what was observed:

| Category | Label | Evidence boundary |
|---|---|---|
| Route navigation | VERIFIED | Navigation status observed for all rows. |
| DOM structure and control counts | VERIFIED (counts only) | Landmarks, headings, focusable counts, naming candidates, image `alt` presence, and duplicate IDs counted; no full accessibility tree captured. |
| Request metadata and headers | VERIFIED | API counts, Authorization-header presence booleans, church-key absence, UUID-query counts, and cached/static/API header samples observed. |
| Role/church booleans | VERIFIED | Role validity, church-scope presence, and cross-role scope match returned as booleans only. |
| Keyboard focus | PARTIAL | `Tab` and `Escape` presses were sent and focusable elements counted; full focus order, focus visibility, and keyboard operation were not verified. |
| Labels / visibility | PARTIAL | Name candidates counted from labels, `aria-label`, `aria-labelledby`, `title`, and text content; computed visibility and rendered accessibility names were not verified. |
| Forms | PARTIAL | Coordinator and member login fields were used during runtime validation; route-level forms were not interacted with or submitted. |
| Dialogs | NOT VERIFIED | No dialog open/close, focus-trap, or dismissal behavior exercised. |
| Filters | NOT VERIFIED | No filter control operated or state change observed. |
| Calendar interactions | NOT VERIFIED | No calendar day, event, or navigation interaction exercised. |
| Sign-out | NOT VERIFIED | No sign-out control activated and no post-sign-out session state observed. |
| Reduced motion | NOT VERIFIED | All recorded contexts used `reducedMotion: 'no-preference'`; no reduced-motion variant was run. |
| Screen-reader / status text | NOT VERIFIED | No screen reader, ARIA live region, toast, alert text, or status-message assertion performed. |
| Mutating schedule, availability, announcement, export, and member flows | SKIPPED / NOT VERIFIED | No disposable church was proven; no mutating control or API was exercised. |

## 11. Not measured / limitations

- Field INP: `NOT MEASURED`. Event timing is a lab proxy only.
- Exact hydration time: `NOT MEASURED`; no stable framework hydration marker was instrumented and no proxy value was substituted.
- PageSpeed field data: `NOT MEASURED`; both strategies returned HTTP `429` on the first anonymous attempt and were not retried.
- `/member` improvement: unavailable because the baseline had no member-role account. Current `/member` was measured, but there is no baseline comparator.
- Field CLS, field LCP, and real-user data: `NOT VERIFIED`; local production lab evidence only.
- No deployed Lighthouse or deployed Playwright audit was performed in this pass; the deployed URL was used only for the two PageSpeed attempts.
- Lighthouse mobile timings varied materially across runs; the median is retained with all six runs shown.
- Playwright route runs were unthrottled; their LCP/TTFB values are not directly comparable to Lighthouse's simulated throttling or the separate CDP-throttled exploratory run.
- Login retries and one desktop `/members` and `/events` shortfall from three successful runs are retained in the evidence.
- Desktop `/analytics` and `/exports` API counts were incomplete in some successful runs; counts are reported as observed and were not rerun until clean.
- `/analytics` and `/dashboard` still use mock data, so their route cost is not representative of a validated production data volume.
- No full WCAG audit, no field RUM, no sign-out, no mutation smoke, and no production change was performed.
- Raw `npm test` failed in this environment because local `.env.local` overrides conflicted with test-fixture environment stubs. The CI-equivalent clean-environment command passed. Both results are recorded in section 12.

## 12. Verification gate

Run in the required order from the repository root after temporary harness files were removed.

| Check | Result | Evidence |
|---|---|---|
| `npm run lint` | PASS (exit `0`) | `2` pre-existing warnings in `src/lib/scheduling/rules/index.ts` (`config`, `context` unused); `0` errors. No changed file warned. |
| `npm test` | FAIL (exit `1`) | `1` failed test file, `63` passed (`64` total); `3` failed tests, `779` passed (`782` total). Failures are in `src/lib/auth/staff-login.test.ts` and are caused by local `.env.local` environment overrides, not by this documentation-only change. No credential value is reproduced here. |
| `$env:ADMIN_LOGIN_USERNAME=''; $env:ADMIN_LOGIN_PASSWORD=''; $env:COORDINATOR_LOGIN_PASSWORD=''; npm test` | PASS (exit `0`) | `64` test files and `782` tests passed. This is the CI-equivalent clean-environment gate result. |
| `npm run build` | PASS (exit `0`) | Next.js compiled successfully, TypeScript checking completed, and `42/42` static pages were generated. The pre-existing Custom Cache-Control warning for `/_next/static/:path*` remains. |
| `git diff --check` | PASS (exit `0`) | No whitespace errors in the final diff. |

## 13. Conclusion

The approved evidence-only regression pass is complete. Against the local baseline, landing LCP and FCP are effectively flat, but Lighthouse TBT/TTI/main-thread/bootup and total/unused bytes regressed. Route-level JS transfer decreased on several routes but increased on desktop `/dashboard` and `/schedule`; duplicate API reads persist; layout stability improved on some routes but still produced near-threshold desktop `/schedule` and material desktop `/availability` runs. No hard performance gate was asserted, no source behavior was changed, and all unavailable measurements remain explicitly `NOT MEASURED`, `SKIPPED`, or `NOT VERIFIED`.
