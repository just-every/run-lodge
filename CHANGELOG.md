# Changelog

## 0.1.8 — 2026-12-27

Draft interview days show each session’s length, both its start and end, the break it was planned with and the room’s business time when the zones differ. The date and zone appear at both ends when a session crosses midnight or a clock change. Constraint explanations list the proposed starts beside the room’s declared hours and busy times.

The entry fields still cannot tell the two passes of a repeated autumn hour apart, so choose a time outside that hour. The reasons cover the whole search and are not tied to one start. Drafts reserve nothing and send nothing.

Keep rer 0.2.241 and existing installation settings. No new migrations.

To go back, serve v0.1.7 again on the same data and settings. Interviewer pools, room declarations, drafts and reviews stay. The session length, the break, the business time and the room times under the explanations go away until you update again.

## 0.1.7 — 2026-12-27

Show original start times for moved interviews, keep cancellations distinct, and make downloaded calendars agree with saved itinerary revisions.

No new migrations. Keep rer 0.2.241 and existing installation settings.

To go back, serve v0.1.6 again on the same data and settings. Interviews, cancellations and saved itinerary revisions stay. The earlier start times and the separate list of cancelled interviews leave the itinerary until you return. A calendar file someone already downloaded does not change by itself, so download it again after either switch.

## 0.1.6 — 2026-12-12

- Business can verify the active owner and revoke individual agent tokens. Four forward migrations add owner mailbox and local mail authority records, installer grant storage and access denials. Installer issuance stays disabled.
- Pins `@runeditrun/rer` 0.2.241 and refreshes the recruiting coordinator's MCP door from its Base release. The five scoped tools cover hiring reads and unsent drafts for human review.
- Company setup supports a named workspace and optional first vacancy drafts. A workspace can also start with no vacancies.
- Inherits Base's agent instructions for company setup, deployment, verification and taking updates over local changes.

## 0.1.5 — 2026-12-02

Company setup writes the supplied vacancies as installer drafts. The owner reviews the terms and approves and publishes through the existing workflow. The public jobs board shows only published roles.

The RER operator account (operator@rer.invalid) joins a set-up installation with the Compliance read role on its first sign-in. It can read the hiring workspace. Write commands, the referral portal and job alerts stay unavailable to it.

Pins `@runeditrun/rer` 0.2.179.

## 0.1.4 (2 Dec 2026)

- Setup asks the owner for the applicant privacy notice, accommodation contact and applicant data retention period; a hosted deploy needs all three, and the one-line local start fills local placeholders. Publishing a vacancy, a post going live and event attendee capture wait until the owner has saved all three under People → Business; drafts can still be saved.
- A candidate's retention date comes only from the owner's declared period, never a default. A privacy notice can be a public URL, shown as a link.

## 0.1.3 (1 Dec 2026)

- The signed-in workspace, portals, agent door, browser title and staff email subjects use the application name entered during setup, with long names wrapping cleanly on desktop and mobile.
- Updates the pinned RER CLI to 0.2.161 and aligns the agent door's unbound Business admission check.
- Owner sign-in mail goes through the managed Business relay on an unchanged deploy: the 0.2.161 pin asks the Business for the relay sender (0.1.2's rer 0.2.134 refused the deploy instead), and `deploy.json` declares `MAIL_RELAY_URL` beside `MAIL_PROVIDER` and `MAIL_FROM` as public settings.

## 0.1.2 (30 Nov 2026)

- Release carries the site bundle.

## 0.1.1 (27 Nov 2026)

- Owner sign-in, sealed dependency keys, application email activation and enterprise SAML transactions.
- App credentials, Business settings, people and retirement for the business harness.
- The agent door with auth-first MCP negotiation on rer 0.2.134.
- Deployments with outbound mail off.
- Migrations 0017 to 0026 are added (listed in RELEASE.json); no shipped migration changed.

## 0.1.0 (15 Oct 2026)

- First release of Lodge.
