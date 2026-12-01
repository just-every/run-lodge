# Upgrade an adapted Lodge

Use Git to bring in the new Lodge source and the installer to bring the local
database forward. Keep a copy of the exact old source and a stopped-state
[installation backup](backup-and-restore.md) together until you have verified
the upgrade. Start with a rehearsal using a restored copy of that backup.

## Before merging

1. Stop the server. Record `git rev-parse HEAD`, then back up the data and
   retain your setup answers privately. The Git revision identifies the source
   that knows how to read the archive.
2. Run `git status --short`. Business settings, careers copy and colours saved
   in Lodge, typed fields and memberships live in the database. Your own
   example directory can travel in Git. Setup also writes **tracked**
   `src/branding.json`. If that file is dirty from setup, record your name and
   colour in your private answers and save any other local source edits before
   starting the merge. You can then restore the setup-generated file to your
   branch with `git restore -- src/branding.json` and reapply the answers later.
3. Read the target revision's `CHANGELOG.md` and `RELEASE.json`. Check the
   supported previous version, migration list and any breaking changes. If
   your installation is older than the supported starting point, check the
   intervening release instructions before proceeding.

## Merge and verify

In the checkout of your business branch, fetch the chosen release from the
Lodge Git remote and merge its tag. For example, with Lodge as `origin`:

```sh
git fetch origin tag v0.1.2
git merge --no-ff --no-commit v0.1.2
```

Review what was merged before committing. Separate example files normally
merge without conflicts. When both sides touch the same source, compare both
versions and keep the intended business behaviour with the new seed changes.
If both sides change a dependency, reconcile the manifests, regenerate the
pnpm lockfile with the pinned pnpm, then check the frozen install. For a
conflicted `sources.lock.json`, take the incoming version as a starting point
and regenerate it from the resolved tree. Stage your intentional source edits,
then run:

```sh
node scripts/edition-authoring/cli.mjs lock
node scripts/edition-authoring/cli.mjs check
git add sources.lock.json
git diff --cached --check
git commit
```

Keep every applied migration's filename and bytes. If a new upstream migration
uses the same number as an unapplied local migration, give the local migration
a new number after the incoming ones and check its dependencies. If both sides
already applied a conflicting migration, stop before setup and plan a forward
reconciliation against copies of the databases. Use `git merge --abort` if you
cannot safely complete a merge in progress.

Put the saved owner and branding in a private setup answers file inside the
checkout, then run:

```sh
rer install
rer setup --answers .rer/local/setup-answers.json --non-interactive
rer dev
```

Setup applies newly shipped migrations to the existing data. Check the careers
page, a known custom value in the workspace and a vacancy export, a candidate
file download, and a teammate's access. Stop the server before `rer verify`.

For rollback after setup has changed the database, check out the exact old
revision in an empty directory and restore its pre-upgrade backup there. Keep
the upgraded copy for inspection. Switching Git revisions alone leaves the
upgraded database on disk.
