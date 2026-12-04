# Lodge: agent instructions

Lodge is a Run Edit Run seed at just-every/run-lodge with the run site run-lodge.com.
Run commands from the seed root. Use the exact `@runeditrun/rer` version in
`package.json` for package-mode seeds. For example, run
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN dev` with the recorded pin.

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address and keep `RER_OPEN`, a sign-in credential, private to
the owner. Stop with `rer dev --stop` before building or verifying.

## Set up for a company

Run `rer install`, then `rer setup --answers PATH --non-interactive` with
a private mode-0600 JSON file keyed by `rer-setup.json`. Use the company's
approved details and owner mailbox. Keep answers, credentials and sign-in
links out of Git and logs. Use `rer dev` to check setup and sign-in locally.
Follow [bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md)
for handover and owner approvals.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. Run typecheck, the affected
journeys and `rer build`. Use the owner-approved account and settings for
`rer deploy`. After an authorized deployment, run `rer smoke` against that
environment and check the declared job and its cleanup. Use synthetic records
and local mail sinks during development. The owner handles provider sign-in
and payments.

## Take an update

Follow [take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md)
to merge the release tag and rehearse schema changes on restored data.
For a rer pin move, run `node /path/to/base/foundation/pin-move.mjs --to VERSION`
from the seed root. Review the reported migrations and run the door tests.
Regenerate the edition source lock after the last source or documentation change.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
and its declared conformance journey current with the rer pin. Enforce live
authority, scoped grants and consent at the server. Require native human
approval when the door declares it. Preserve audit and erasure guarantees.

Keep applied migrations byte-for-byte and put schema changes in new numbered
files. Back up before destructive work and rehearse restore in an empty
destination. Use the product’s signed-in move-in flow to review and reconcile
incoming records. Keep exports private and follow
[backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).
List new Markdown in `docs/site.json` as a page or GitHub-only file.

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## About Lodge

## Work on Lodge

Lodge handles hiring for one company. The workspace is at `/app`, the
public board is at `/jobs`, and the owner reviews Workable imports at
`/app/import`. Read [CONTRACT.md](CONTRACT.md), [API.md](API.md) and
[OPERATIONS.md](OPERATIONS.md) before changing these flows.

- Set `company.name` and optionally supply `company.vacancies` in the setup
  answers. Each vacancy takes a title and can carry a location, description
  and headcount. Setup writes draft vacancies for the owner to review.
- Hosted settings require `APPLICANT_PRIVACY_NOTICE`, `ACCOMMODATION_CONTACT`
  and `APPLICANT_RETENTION_DAYS`. Publication depends on the saved Business
  settings. See [RUN-LOCALLY.md](RUN-LOCALLY.md).
- Rer generates `SETUP_TOKEN` for the first owner claim. Leave it out of setup
  answers, the environment and deploy `--env-file` files. The offline
  `rer deploy --dry-run` plan lists it under inputs supplied by rer.
- Use the native operator session and saved membership to resolve capabilities.
  Add scoped reads through `src/lodge/views/workspace.ts` so the workspace,
  search, exports and agent reads use the same grants.
- Fence records a write depends on with `State.get` or `State.find`.
  `save` checks those revisions and the actor's live session in one D1 batch.
- Restrict right-to-work, accommodation and voluntary monitoring material to
  owners and hiring admins. Treat imports as inert history.
- Approvals bind to the exact revision of the terms. Agents prepare drafts.
  People approve and apply them. Messages and invitations can be downloaded as
  `.eml` and `.ics`.
- [agent-surface.json](agent-surface.json) declares the recruiting coordinator
  and its native conformance journey. See [Agent access](docs/agent-access.md)
  for grants, sponsorship, policy and human decisions.
- Run `pnpm test:lodge`, `pnpm typecheck` and the affected browser journeys.
  `rer verify` includes conformance against the built Worker.
  [tests/README.md](tests/README.md) lists the suite entrypoints and budget.

Lander-Regenerate: node scripts/contract-docs.mjs write BASE-AGENT-001 BASE-AGENT-002 BASE-AGENT-003 BASE-AGENT-004 BASE-AGENT-005 BASE-AGENT-006 BASE-AGENT-007 BASE-AGENT-008 BASE-AGENT-009 BASE-AGENT-010 BASE-AGENT-011 BASE-AGENT-012 BASE-AGENT-013
