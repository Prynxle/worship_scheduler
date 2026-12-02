# Frontend Mobile Optimization (Issue #122, Phase 4)

Status: IMPLEMENTATION + LOCAL PRODUCTION VERIFICATION COMPLETE. Mobile-lab Lighthouse runs were executed against a local production build. PageSpeed Insights and real mobile-device field capture were not completed in this environment and are recorded as `NOT MEASURED`.

Reference: https://github.com/Prynxle/worship_scheduler/issues/122

## 1. Scope and constraints

This phase implements the approved Phase 4 plan without redoing completed work from #124, #125, #127, #128, and #129.

- **4.1 Image/font polish**: added `sizes` to `ChurchLogo` and preserved explicit dimensions, `next/image`, and the optimized 256x256 source. No starter SVGs were deleted. `next/font` strategy was unchanged.
- **4.2 Mobile JS/animation reduction**: landing WebGL/GSAP hero is gated to desktop (`min-width: 1024px`) with `prefers-reduced-motion: reduce` respected. `TiltCard` motion runtime is split into a lazy, client-only chunk loaded only for fine, hover-capable, motion-friendly devices. Decorative landing CSS animation is gated behind desktop + no-preference motion. Mobile repeated-list cards get defensive `content-visibility`/`contain-intrinsic-size`.
- **4.3 Large lists/data-heavy views**: preserved existing `useDeferredValue`, announcement first-page cache, lazy chart/calendar, and skeleton behavior. Added mobile-only containment on repeated member/schedule cards; no virtualization dependency and no mobile item cap.
- **4.4 Slow-network validation**: local production Lighthouse mobile/desktop runs captured; PageSpeed Insights / real mobile field data not measured.

## 2. Environment

| Item | Value |
|---|---|
| Branch | `fix/issue-122-mobile-optimization` |
| Baseline commit / HEAD before this work | `110de5958fdbef7de680cd0f7fd32cb32ce85bfe` |
| Node | `v26.5.0` |
| npm | `11.17.0` |
| Chrome | `158.0.8127.107` (`C:\Program Files\Google\Chrome\Application\chrome.exe`) |
| Lighthouse | `13.6.0` (`npx --yes lighthouse@13.6.0`) |
| Production server | `npm run build` + `npm start -- --hostname 127.0.0.1 --port 3000` |
| Report date | 2026-12-02 |

## 3. Changes

| Area | File(s) | Change | Safety note |
|---|---|---|---|
| Logo sizing | `src/components/ui/church-logo.tsx` | Added `sizes` prop defaulting to `32px`; kept `next/image`, `width={256}`, `height={256}`, optimized PNG source. | Prevents browser from selecting a viewport-sized candidate for 20–32px icons; no layout/API change. |
| Hero mobile gate | `src/components/ui/horizon-hero-boundary.tsx` | Loads `HeroScene` only when `min-width: 1024px` matches and `prefers-reduced-motion: reduce` does not. | Phones/tablets/reduced-motion keep server-rendered CSS fallback; no Three.js/GSAP chunk requested. |
| Tilt motion split | `src/components/ui/tilt-card.tsx`, `src/components/ui/tilt-card-motion.tsx` | Static shell is default SSR/hydration output; motion impl is lazy `ssr:false` and only loads for `(hover: hover) and (pointer: fine)` + no reduced motion. | Coarse-pointer phones keep identical content/dimensions without `motion/react` runtime. Cards with controls remain `interactive={false}`. |
| Decorative CSS | `src/app/globals.css` | Landing glow/ray/particle animation gated behind `(prefers-reduced-motion: no-preference) and (min-width: 1024px)`. Added mobile-only `.mobile-list-card`/`.mobile-list-card-tall` with `content-visibility:auto` and `contain-intrinsic-size:auto <length>`. | Skeleton geometry unchanged; mobile containment is defensive and limited to <1024px. |
| List containment hooks | `src/components/members/member-card.tsx`, `src/components/schedule/schedule-card.tsx` | Added `mobile-list-card` / `mobile-list-card-tall` classes. | No data/API/query change; desktop rendering path unchanged. |
| Tests | `src/components/client-boundaries.test.ts` | Added issue #122 source assertions for logo sizes, hero desktop gate, tilt motion split, CSS animation gate, and mobile containment. | Guardrails prevent regression to eager mobile heavy chunks. |
| Docs | `docs/image-asset-inventory.md` | Recorded ChurchLogo `sizes` policy and Phase 4 note. | Documentation only. |

## 4. Build/chunk verification

Post-change production build: `npm run build` passed (compiled successfully, TypeScript passed, 42/42 static pages).

Static HTML script inspection (post-build, prerendered HTML):

- **Eager on all inspected routes**: no `WebGLRenderer`, no `gsap`/`ScrollTrigger`, no `MotionConfig`/motion tilt runtime, no `recharts`, no `FullCalendar`.
- **Lazy chunks (not in any route first-load HTML script set)**: `2oipgouqav-3s.js` (690,807 B, WebGLRenderer+gsap), `2-cev1oyhc10t.js` (124,188 B, motion), `40eos-jjnqx1q.js` (370,382 B, recharts), `16jll7vm1w5jj.js` (244,380 B, FullCalendar).

This confirms the acceptance criterion "no mobile route loads Three.js/GSAP hero chunks" at the build/HTML level; the hero chunk is also not eager on desktop routes and is only requested by the client boundary when desktop + no-reduced-motion is true. The motion chunk is no longer in any first-load HTML.

## 5. Lighthouse lab results (local production)

Conditions: `npx --yes lighthouse@13.6.0`, `--only-categories=performance`, `--output=json`, `--chrome-flags="--headless=new --no-sandbox --disable-gpu"`, 3 runs each profile, median reported. Mobile used Lighthouse default mobile throttling/simulation; desktop used `--preset=desktop`.

Observed Lighthouse throttling settings from report: mobile `rttMs=150, throughputKbps=1638.4, cpuSlowdownMultiplier=4`; desktop `rttMs=40, throughputKbps=10240, cpuSlowdownMultiplier=1`.

### Landing `/` comparison

| Profile | Metric | #124 baseline median | Phase 4 median | Phase 4 range | Delta |
|---|---:|---:|---:|---:|---:|
| Mobile | Performance | 93 | 100 | 100–100 | +7 |
| Mobile | LCP | 1059.578ms | 1061ms | 1061–1065ms | +1.4ms (noise) |
| Mobile | TBT | 202ms | 57ms | 53–80ms | -145ms |
| Mobile | CLS | 0 | 0 | 0–0 | 0 |
| Mobile | FCP | 1059.578ms | 1061ms | 1061–1065ms | +1.4ms (noise) |
| Mobile | TTI | 4775.426ms | 4026ms | 4023–4257ms | -749ms |
| Mobile | Long tasks | 4 | 2 | 1–2 | -2 |
| Mobile | Total transfer | — | 547,855 B | 547,855–547,855 | n/a |
| Mobile | JS transfer | — | 337,797 B | same | n/a |
| Mobile | CSS transfer | — | 26,670 B | same | n/a |
| Mobile | Console errors | — | 0 | 0–0 | clean |
| Desktop | Performance | 100 | 97 | 96–98 | -3 (run variance / hero active) |
| Desktop | LCP | 286.008ms | 291ms | 289–292ms | +5ms (noise) |
| Desktop | TBT | 0ms | 127ms | 107–165ms | +127ms (see note) |
| Desktop | CLS | 0 | 0 | 0–0 | 0 |
| Desktop | FCP | 286.008ms | 291ms | 289–292ms | +5ms |
| Desktop | TTI | 286.008ms | 3297ms | 1427–5526ms | higher; desktop hero active |
| Desktop | Long tasks | 0 | 19 | 5–20 | higher; desktop hero active |
| Desktop | Total transfer | — | 735,529 B | same | n/a |
| Desktop | JS transfer | — | 525,471 B | same | n/a |
| Desktop | CSS transfer | — | 26,670 B | same | n/a |
| Desktop | Console errors | — | 0 | 0–0 | clean |

**Desktop note**: Desktop runs intentionally load the hero WebGL/GSAP lazy chunk because the viewport is >=1024px and motion is allowed. The observed long tasks are attributable to `2oipgouqav-3s.js` (WebGL/GSAP) and a shared framework chunk, which is the expected desktop enhancement path. Mobile runs did not load that chunk and show reduced TBT/long tasks versus #124. This is a tradeoff accepted by the plan ("desktop behavior unchanged" means visual/behavioral parity; desktop perf should be monitored but the mobile gate is the primary objective).

## 6. 4.4 checks not fully measured

| Check | Status | Reason |
|---|---|---|
| Chrome DevTools Fast 3G / Slow 4G + 4× CPU throttling manual trace | NOT MEASURED | Automated Lighthouse mobile simulation was run; no interactive DevTools trace capture was automated in this shell session. Lighthouse mobile throttling (150ms RTT, ~1.6Mbps down, 4× CPU) provides comparable lab evidence. |
| Real mobile device run | NOT MEASURED | No physical/mobile device attached in environment. |
| PageSpeed Insights | NOT MEASURED | Not attempted against a public URL from this local environment; per plan, do not invent values. |
| Field INP / CrUX | NOT MEASURED | Lab pass only. |

## 7. Verification gate

| Command | Result |
|---|---:|
| `npm run lint` | Exit 0; 2 pre-existing warnings in `src/lib/scheduling/rules/index.ts` (`config`, `context` unused) — unchanged baseline. |
| `npm test` | Exit 0; 66 files, 810 tests passed. |
| `npm run build` | Exit 0; compiled successfully, TypeScript passed, 42/42 static pages generated. |
| `git diff --check` | Exit 0; only CRLF/LF warnings on touched files. |

## 8. Residual risks / follow-ups

- **Desktop hero cost**: desktop now carries the lazy hero chunk by design. If desktop TBT/LCP regresses in field data, consider deferring hero initialization until idle/interaction while preserving the CSS fallback.
- **`content-visibility` containment sizing**: `contain-intrinsic-size` uses measured fallback lengths (`18rem` member, `26rem` schedule). These are conservative fallbacks; actual rendered heights vary. Because `auto` retains last rendered size, scroll position should remain stable after first paint, but unusual card content could cause brief scrollbar adjustment before first render. Keep under observation.
- **TiltCard on desktop**: desktop hover-capable devices still load `motion/react` on routes rendering TiltCards. This is unchanged by design; mobile no longer pays that cost.
- **Manual throttled DevTools trace**: capture Fast 3G/Slow 4G + 4× CPU screenshots/traces on a real browser profile before closing #122 if the issue owner requires that artifact.
- **PageSpeed Insights / field data**: run PSI against deployed URL when available and append results; do not treat local Lighthouse as field data.
