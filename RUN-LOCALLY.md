# Run Lodge locally

Start Lodge from nothing with one line: `npx -y @runeditrun/rer dev just-every/run-lodge` (set up only: `npx -y @runeditrun/rer setup just-every/run-lodge`; without Node: `curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-lodge`). Lodge uses the exact published package pinned in package.json, with no checkout-local CLI copy. The one-line start supplies local placeholders for the applicant settings.

For your own owner mailbox, run `npx -y @runeditrun/rer install just-every/run-lodge`, then run `rer setup --owner-email you@example.com` followed by `rer dev` from the checkout. Open the printed private sign-in URL on this computer, finish owner setup at `/setup`, and the hiring workspace opens at `/app`. `/` is the Base Lobby, `/signin` the sign-in page and `/jobs` the public application pages. To sign in again later, run `rer outbox`: ordinary one-use links from `/signin` arrive there. No mail or provider account is needed locally. `rer dev --stop` stops the server.

Node 22.20.0 and pnpm 10.12.4 are pinned. Local D1 data persists under `.wrangler/state`. Private settings, native sessions, the dev key and installer state stay out of Git. A setup rerun keeps the saved owner and data.

## Set up from company answers

Put the JSON answers in a private file inside the checkout, with mode 0600, and run `rer setup --answers PATH --non-interactive`. Set `OWNER_EMAIL` to the owner's sign-in address. The optional `company` object can contain the employer's `name`, `timeZone`, `currency`, public `about` text and public `website`. Setup writes company content to the tracked branding and first-run files, so use information suitable for the company's checkout.

Set `company.vacancies` to a list of up to 20 known roles to prepare as private drafts. Each needs a `name`. Optional fields are `description`, `location`, `headcount`, `workMode`, `employmentType` and `compensation`. A compensation range uses `currency`, `min` and `max` in minor units, and `period` of `year`, `month` or `hour`. The owner is the initial hiring manager. People, offers and hours in the shared company object are unrelated to Lodge roles or vacancy terms.

You can also supply the top-level `APPLICANT_PRIVACY_NOTICE` (text on a single line or a public URL), `ACCOMMODATION_CONTACT` (email or phone), and `APPLICANT_RETENTION_DAYS` (30 to 3650 days as a string). The owner can complete or revise these under People → Business. Lodge requires all three and approval of the exact vacancy terms before accepting applications. For hosted setup, supply the three inputs in the environment or the private file passed to `rer deploy --env-file PATH`.

On a fresh installation the signed-in owner goes straight to `/app`, and signed-out visitors see the employer's careers page at `/jobs`. Any supplied drafts are under Vacancies for review. The careers page lists roles as the hiring team approves and publishes them. Setup records its writes in Audit, and existing hiring settings and records take precedence on a rerun.

`rer describe`, `rer doctor` and `rer check` report command effects, environment problems and structure. `rer build` emits the production Worker; `rer verify` runs the full local wall. Stop dev or preview before export, import or reset. `rer export --output exports/lodge.rer` captures the whole installation; `rer import --input exports/lodge.rer --yes` restores it into an empty checkout running the same Lodge release; run `rer setup` after the import, as Base's restore order requires, and the restored owner is the same person. To restore over local data, `rer reset --yes` first. `rer reset --yes` removes the declared local data and settings; export first. `rer deploy --dry-run` validates a deployment without contacting Cloudflare.

After a restore, other saved accounts need a fresh invitation before they can sign in. The owner can re-invite active Lodge members in People and send fresh native candidate invitations through `/auth/invite` with `returnTo: "/candidate"`. Accepting the invitation restores access under the same identity and existing Lodge permissions.
