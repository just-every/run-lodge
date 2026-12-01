# Lodge verification

`pnpm test:lodge` runs all HTTP/D1 suites. The four `hiring-*.test.mjs`
entrypoints cover candidates, offers, security and reports; the agents,
move-in, Lever import, security and portability suites retain their own entrypoints.
`tests/run-lodge.mjs` maps these files to CI's five `LODGE_TEST_AREA` values.
The `portability` area runs the archive and CLI restore checks independently of reports and importers.
An unknown value fails; no value runs the complete set.

Each domain's `*-driver.mjs` keeps its HTTP and browser journeys together.
`harness.mjs` shares only the compiled Worker bundle. Every fixture still owns
its own Worker, migrated D1, native sessions and cleanup. `businessHarness`
applies the common business settings through the real command route.

`pnpm test:browser` drives every browser journey at 1440 and 390 pixels.
CI uses `LODGE_BROWSER_WIDTH` to select one width per job, with separate proof
artifacts. Omitting it preserves both widths for local and narrow journeys
(`node tests/clause-browser.mjs CAND-001`, for example).

The unpacked Chrome/Edge extension runs in a separate headed Chromium journey.
On a local Lodge test checkout that has run `rer setup`, run
`node tests/prospect-capture-browser.mjs` with an X11 display and `xdotool`.
The browser must allow unpacked extensions. Set `LODGE_CHROMIUM_EXECUTABLE`
for Chrome for Testing or Edge, or use Playwright's installed Chromium. The
journey activates the extension via its browser shortcut on a loopback profile
and clicks through review and revocation.

The core Verify job runs `rer verify` with `LODGE_VERIFY_CORE=1` to check the
build, site navigation, types, emitted runtime, hosted output and hydration
once. Five matrix jobs run every HTTP/D1 area in parallel. The
workflow succeeds only when the core, all five areas and both browser widths
succeed. An ordinary local `rer verify` retains the complete suite.
Evidence paths in CONTRACT.md and ACCEPTANCE.md name the entrypoint and driver
that own each public-door assertion.

Run `node scripts/check-test-budget.mjs` to count `test` and `t.test`
registrations in the Node suites under `tests/`, including the site suite.
Verify checks that the total matches `test-budget.json` and stays within the
200-registration cap. Browser journeys run through their own drivers.

Hosted browser jobs first check disk headroom and launch the pinned Chromium.
They reclaim SDK space or install missing system libraries only when needed;
no hydration or browser assertions are skipped.
