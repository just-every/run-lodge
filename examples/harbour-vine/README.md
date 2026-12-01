# Harbour & Vine

Harbour & Vine is an invented, 18-person Melbourne wine bar and bottle shop.
The Fitzroy team runs tastings and by-the-glass service. Carlton has a larger
take-home bottle selection. The owner runs hiring and Fitzroy shift lead Mia
Tran interviews only the candidates assigned to her.

The adaptation uses Lodge's setup answers for the installation name and burgundy
accent, **Business settings** for Melbourne time and applicant wording, and
**Careers branding** for the public introduction and colours. A managed **Floor
and bottle shop** department groups vacancies. The hiring pipeline is **Phone
chat → Service interview → Reference check**, with a 30-minute conversation
about helping a guest choose a wine. This is all configured through Lodge's
existing setup, records and APIs.

## Run the local rehearsal

Use a fresh checkout. Run `rer install`, then stage the example answers as a
private file. The sample uses reserved test addresses and suppresses mail.

```sh
install -d -m 700 .rer/local
install -m 600 examples/harbour-vine/setup-answers.example.json .rer/local/harbour-vine-answers.json
rer setup --answers .rer/local/harbour-vine-answers.json --non-interactive
rer dev
```

With Chromium available through Playwright (`pnpm exec playwright install chromium`),
run the rehearsal in a second terminal against the loopback port printed by
`rer dev`. Set `CHROMIUM_PATH` when using a system Chromium.

```sh
node examples/harbour-vine/rehearse.mjs seed http://127.0.0.1:8787
```

The script applies the adaptation, submits a synthetic application with a file,
creates an unassigned comparison candidate and checks that Mia can submit a
scorecard for the assigned application. It also checks the vacancy list, search
and history export, and verifies refusals for restricted files, vacancy export
and owner settings. The real vacancy stays an AUD draft. The current seed's
ordinary publication requires USD, so the script uses a separately labelled
USD fixture for local applicant and reviewer proof.

To try the reviewer as a person, use `rer dev --as mia@harbour-vine.example` and
open its private link in a separate browser profile.

Follow the seed's [backup and restore guide](../../docs/backup-and-restore.md)
with the exact source revision and the same setup answers. Run the rehearsal
with `check` in place of `seed` to verify the restored records, file bytes and
reviewer access. Repeat `check` after following
[the upgrade guide](../../docs/upgrading.md) in a rehearsal checkout.

The `v0.1.1` → `v0.1.2` rehearsal used the published tags. The example
directory merged cleanly. A deliberate local entry in `CHANGELOG.md` collided
with the release entry, and both sides regenerated `sources.lock.json`. Keep
both changelog entries, then regenerate the lock after resolving the source.
This release pair uses the same 26 database migrations.
