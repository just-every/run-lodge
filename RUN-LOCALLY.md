# Run Lodge locally

Use `npx -y @runeditrun/rer dev just-every/run-lodge` to clone and start Lodge
with Node already installed. To install rer and start Lodge in one step, run
`curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-lodge`.
If the installer reports that rer is missing from PATH, follow the line it
prints or invoke `~/.local/bin/rer` directly. Lodge delegates checkout commands
to the published `@runeditrun/rer` package pinned in `package.json`.

## In an existing checkout

Run these commands from the checkout. Use any valid placeholder email address
for a local trial.

```sh
rer install
rer setup --owner-email you@example.com
rer dev
```

Open the private `RER_OPEN` URL on the computer running Lodge. Finish owner
setup at `/setup`, then open the hiring workspace at `/app`. The Base Lobby
is at `/`, the sign-in page is at `/signin`, and the public application pages
are at `/jobs`. For an ordinary one-use link, request it at `/signin` and read
it with `rer outbox`. No mail or provider account is needed locally.
`rer dev --stop` stops the server.

`rer setup` builds the app, migrates D1 and starts a temporary server to
claim the owner. On a headless host, if it reports `First owner claimed` and
then fails at `Your application is running locally`, try `rer dev` and check
for `RER_SIGNED_IN` and `RER_OPEN` before doing any recovery. The owner and
migrations may already be saved. On a host with a proxy, ensure loopback
traffic to `localhost` and `127.0.0.1` bypasses it.

## If automatic tool downloads fail

Lodge needs exactly Node 22.20.0 and pnpm 10.12.4. Having a newer Node is
enough to launch rer, which normally acquires the exact project runtime.
If rer cannot fetch the tools but npm can reach its registry, install pnpm
under your user directory and run the checkout commands in the pinned Node's
shell.

```sh
npm install --prefix "$HOME/.rer/pnpm/manual-10.12.4" --no-save pnpm@10.12.4
export PATH="$HOME/.local/bin:$HOME/.rer/pnpm/manual-10.12.4/node_modules/.bin:$PATH"
npm exec --yes --package=node@22.20.0 -- bash
node --version
pnpm --version
rer install
rer setup --owner-email you@example.com
rer dev
```

## Local state and checks

Local D1 data persists under `.wrangler/state`. Private settings, native
sessions, the dev key and installer state stay out of Git. A setup rerun keeps
the saved owner and data. Missing non-interactive answers are reported by
manifest field name. Pass a private mode-0600 JSON answers file with
`rer setup --answers PATH --non-interactive`. Setup answers for `APP_NAME`
and `PRIMARY_COLOR` write to the tracked `src/branding.json` and brand the
installation. The employer's public careers pages use the business name
and careers branding saved in the workspace.

`rer describe`, `rer doctor` and `rer check` report command effects, environment problems and structure. `rer build` emits the production Worker; `rer verify` runs the full local wall. Stop dev or preview before export, import or reset. `rer export --output exports/lodge.rer` captures the whole installation; `rer import --input exports/lodge.rer --yes` restores it into an empty checkout running the same Lodge release; run `rer setup` after the import, as Base's restore order requires, and the restored owner is the same person. To restore over local data, `rer reset --yes` first. `rer reset --yes` removes the declared local data and settings; export first. `rer deploy --dry-run` validates a deployment without contacting Cloudflare.
