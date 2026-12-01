# Run Lodge locally

Start Lodge from nothing with one line: `npx -y @runeditrun/rer dev just-every/run-lodge` (set up only: `npx -y @runeditrun/rer setup just-every/run-lodge`; without Node: `curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-lodge`). Lodge uses the exact published package pinned in package.json, with no checkout-local CLI copy.

## Run an existing checkout

Run these commands in the checkout you intend to edit. If `rer` is missing,
install it with `curl -fsSL https://runeditrun.com/install.sh | sh`, then put it
on the current shell's PATH if the installer requests it
(`export PATH="$HOME/.local/bin:$PATH"` for the default install location).
The `npx` shortcuts run the CLI for one command.

```sh
rer install
rer setup --owner-email you@example.com
rer dev
```

The bootstrap resolves the checkout's pinned CLI. It can fetch pnpm 10.12.4 and
Node 22.20.0 even when newer versions are already installed. If either
automatic fetch fails but your npm registry is reachable, run this fallback
with an existing Node and npm:

```sh
npm install --prefix "$HOME/.rer/lodge-toolchain" --no-save node@22.20.0 pnpm@10.12.4
export PATH="$HOME/.rer/lodge-toolchain/node_modules/.bin:$HOME/.local/bin:$PATH"
node --version
pnpm --version
rer install
```

Keep those PATH entries in each new shell that runs Lodge. The npm install
above writes outside the checkout and leaves the project lockfile alone.

Open the private `RER_OPEN` URL from `rer dev` in a browser that can reach the
server. On the first visit, enter or confirm your display name and check the
confirmation box at `/setup`. The hiring workspace opens at `/app`, `/` is the
Base Lobby, and `/jobs` is public. For local owner sign-in, use the link from
`rer dev` again. It works without mail or a provider account. Keep the full link
private. `rer dev --stop` stops the server.

If first startup ends with **Your application is running locally failed
(Error)** after setup began, run `rer dev` again in the same checkout. Setup
may already have applied the migrations and claimed the owner. Check that the
owner workspace opens before retrying setup, and keep the local database.
If the launcher keeps retrying setup, use the installed project CLI from the
checkout with Node 22.20.0 on PATH:

```sh
node node_modules/@runeditrun/rer/bin/rer.mjs dev --foreground
```

The foreground server stays attached to the terminal. Press Ctrl-C to stop it.
If `rer dev --stop` reports a `SyntaxError` during managed shutdown, check
the local address to confirm the server stopped. Use the foreground command
for subsequent runs when you want to stop it with Ctrl-C.

Node 22.20.0 and pnpm 10.12.4 are pinned. Local D1 data persists under `.wrangler/state`. Private settings, native sessions, the dev key and installer state stay out of Git. A setup rerun keeps the saved owner and data. Missing non-interactive answers are reported by manifest field name; pass a private mode-0600 JSON answers file with `rer setup --answers PATH --non-interactive`.

`rer describe`, `rer doctor` and `rer check` report command effects, environment problems and structure. `rer build` emits the production Worker; `rer verify` runs the full local wall. Stop dev or preview before export, import or reset. `rer export --output exports/lodge.rer` captures the whole installation; `rer import --input exports/lodge.rer --yes` restores it into an empty checkout running the same Lodge release; run `rer setup` after the import, as Base's restore order requires, and the restored owner is the same person. To restore over local data, `rer reset --yes` first. `rer reset --yes` removes the declared local data and settings; export first. `rer deploy --dry-run` validates a deployment without contacting Cloudflare.
